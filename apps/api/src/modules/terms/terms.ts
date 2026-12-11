import { isPassing, toScale, totalWeight, FULL_WEIGHT } from "@edutrack/grading";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { fromDateString, toDateString } from "../../lib/dates.js";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  type ErrorDetail,
} from "../../lib/errors.js";
import { type PrismaClient, isUniqueViolation } from "../../lib/prisma.js";
import { dateSchema, idParamsSchema } from "../../lib/schemas.js";
import { parse } from "../../lib/validation.js";
import type { TermStatus } from "../../generated/prisma/enums.js";
import { assertTermWritable, lockTerm } from "../access.js";
import { gradeEnrollment, loadCourseGrading } from "../grading/course-data.js";
import type { SettingsService } from "../settings/settings.js";

export interface TermDto {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  status: TermStatus;
  closedAt: Date | null;
  courseCount: number;
}

const termFields = {
  name: z.string().trim().min(1).max(60),
  startsOn: dateSchema,
  endsOn: dateSchema,
};

export const createTermSchema = z.object(termFields);
export const updateTermSchema = z
  .object(termFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "nothing to update" });

interface TermRow {
  id: string;
  name: string;
  startsOn: Date;
  endsOn: Date;
  status: TermStatus;
  closedAt: Date | null;
  _count: { courses: number };
}

const SELECT = {
  id: true,
  name: true,
  startsOn: true,
  endsOn: true,
  status: true,
  closedAt: true,
  _count: { select: { courses: true } },
} as const;

const toDto = (row: TermRow): TermDto => ({
  id: row.id,
  name: row.name,
  startsOn: toDateString(row.startsOn),
  endsOn: toDateString(row.endsOn),
  status: row.status,
  closedAt: row.closedAt,
  courseCount: row._count.courses,
});

function assertOrdered(startsOn: string, endsOn: string): void {
  if (endsOn <= startsOn) {
    throw new ValidationError("Request validation failed", [
      { path: "endsOn", message: "must be after startsOn" },
    ]);
  }
}

export class TermsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly settings: SettingsService,
  ) {}

  async list(): Promise<TermDto[]> {
    const rows = await this.prisma.term.findMany({
      select: SELECT,
      orderBy: [{ startsOn: "desc" }, { name: "asc" }],
    });
    return rows.map(toDto);
  }

  async get(id: string): Promise<TermDto> {
    const row = await this.prisma.term.findUnique({ where: { id }, select: SELECT });
    if (!row) throw new NotFoundError("Term not found");
    return toDto(row);
  }

  async create(input: z.infer<typeof createTermSchema>): Promise<TermDto> {
    assertOrdered(input.startsOn, input.endsOn);
    try {
      const row = await this.prisma.term.create({
        data: {
          name: input.name,
          startsOn: fromDateString(input.startsOn),
          endsOn: fromDateString(input.endsOn),
        },
        select: SELECT,
      });
      return toDto(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError("A term with this name already exists");
      throw error;
    }
  }

  async update(id: string, input: z.infer<typeof updateTermSchema>): Promise<TermDto> {
    const current = await this.get(id);
    assertTermWritable(current.status);
    assertOrdered(input.startsOn ?? current.startsOn, input.endsOn ?? current.endsOn);
    try {
      const row = await this.prisma.term.update({
        where: { id },
        data: {
          ...(input.name ? { name: input.name } : {}),
          ...(input.startsOn ? { startsOn: fromDateString(input.startsOn) } : {}),
          ...(input.endsOn ? { endsOn: fromDateString(input.endsOn) } : {}),
        },
        select: SELECT,
      });
      return toDto(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError("A term with this name already exists");
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    const term = await this.get(id);
    if (term.status !== "DRAFT" || term.courseCount > 0) {
      throw new ConflictError("Only a draft term without courses can be deleted");
    }
    await this.prisma.term.delete({ where: { id } });
  }

  async open(id: string): Promise<TermDto> {
    await this.prisma.$transaction(async (tx) => {
      const status = await lockTerm(tx, id, "update");
      if (status !== "DRAFT") throw new ConflictError("Only a draft term can be opened");
      await tx.term.update({ where: { id }, data: { status: "OPEN" } });
    });
    return this.get(id);
  }

  /**
   * Closes a term: checks every course is ready, snapshots each active enrollment's final grade
   * and makes the term read-only, all in one transaction. The UPDATE lock on the term waits for
   * grade writes in flight (they hold SHARE locks) and makes every later write see CLOSED.
   */
  async close(id: string): Promise<{ term: TermDto; finalGrades: number }> {
    const finalGrades = await this.prisma.$transaction(
      async (tx) => {
        const status = await lockTerm(tx, id, "update");
        assertTermWritable(status);
        if (status !== "OPEN") throw new ConflictError("Only an open term can be closed");

        const courses = await tx.course.findMany({
          where: { termId: id },
          select: {
            id: true,
            section: true,
            subject: { select: { code: true } },
            enrollments: { where: { status: "ACTIVE" }, select: { id: true } },
          },
        });
        const grading = await loadCourseGrading(
          tx,
          courses.map((c) => c.id),
        );

        const problems: ErrorDetail[] = [];
        for (const course of courses) {
          if (course.enrollments.length === 0) continue;
          const label = `${course.subject.code}-${course.section}`;
          const data = grading.get(course.id);
          if (!data || totalWeight(data.categories) !== FULL_WEIGHT) {
            problems.push({ path: label, message: "grading scheme does not add up to 100 %" });
          }
          const unreleased = (data?.activities ?? []).filter(
            (a) => a.status === "PUBLISHED" && a.gradesReleasedAt === null,
          ).length;
          if (unreleased > 0) {
            problems.push({
              path: label,
              message: `${unreleased} published ${unreleased === 1 ? "activity is" : "activities are"} not released to students yet`,
            });
          }
        }
        if (problems.length > 0) {
          throw new ConflictError("The term is not ready to close", "term_not_ready", problems);
        }

        const scale = await this.settings.scale(tx);
        const rows = courses.flatMap((course) => {
          const data = grading.get(course.id);
          return course.enrollments.map((enrollment) => {
            const grade = data
              ? gradeEnrollment(data, enrollment.id, "final", "teacher")
              : { percent: null };
            const percent = grade.percent;
            return {
              enrollmentId: enrollment.id,
              centiPercent: percent === null ? null : Math.round(percent * 100),
              scaleTenths: percent === null ? null : Math.round(toScale(percent, scale) * 10),
              passed: percent === null ? null : isPassing(percent, scale),
            };
          });
        });
        await tx.finalGrade.createMany({ data: rows });
        await tx.term.update({ where: { id }, data: { status: "CLOSED", closedAt: new Date() } });
        return rows.length;
      },
      { timeout: 30_000 },
    );
    return { term: await this.get(id), finalGrades };
  }
}

export function termsRouter(terms: TermsService, adminOnly: RequestHandler): Router {
  const router = Router();
  router.get("/", async (_req, res) => {
    res.json(await terms.list());
  });
  router.post("/", adminOnly, async (req, res) => {
    res.status(201).json(await terms.create(parse(createTermSchema, req.body)));
  });
  router.get("/:id", async (req, res) => {
    res.json(await terms.get(parse(idParamsSchema, req.params).id));
  });
  router.patch("/:id", adminOnly, async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await terms.update(id, parse(updateTermSchema, req.body)));
  });
  router.delete("/:id", adminOnly, async (req, res) => {
    await terms.remove(parse(idParamsSchema, req.params).id);
    res.status(204).end();
  });
  router.post("/:id/open", adminOnly, async (req, res) => {
    res.json(await terms.open(parse(idParamsSchema, req.params).id));
  });
  router.post("/:id/close", adminOnly, async (req, res) => {
    res.json(await terms.close(parse(idParamsSchema, req.params).id));
  });
  return router;
}
