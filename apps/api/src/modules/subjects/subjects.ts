import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { ConflictError, NotFoundError } from "../../lib/errors.js";
import { type PrismaClient, isForeignKeyViolation, isUniqueViolation } from "../../lib/prisma.js";
import { idParamsSchema, optionalText } from "../../lib/schemas.js";
import { parse } from "../../lib/validation.js";

export interface SubjectDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  credits: number;
  courseCount: number;
}

const fields = {
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{2,16}$/, "must be 2-16 letters, digits or hyphens")
    .transform((value) => value.toUpperCase()),
  name: z.string().trim().min(1).max(120),
  description: optionalText(1000),
  credits: z.number().int().min(1).max(30),
};

export const createSubjectSchema = z.object(fields);
export const updateSubjectSchema = z
  .object(fields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "nothing to update" });

const SELECT = {
  id: true,
  code: true,
  name: true,
  description: true,
  credits: true,
  _count: { select: { courses: true } },
} as const;

const toDto = ({
  _count,
  ...row
}: { _count: { courses: number } } & Omit<SubjectDto, "courseCount">) => ({
  ...row,
  courseCount: _count.courses,
});

const conflict = (error: unknown) =>
  isUniqueViolation(error) ? new ConflictError("A subject with this code already exists") : error;

export class SubjectsService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(): Promise<SubjectDto[]> {
    return (await this.prisma.subject.findMany({ select: SELECT, orderBy: { code: "asc" } })).map(
      toDto,
    );
  }

  async create(input: z.infer<typeof createSubjectSchema>): Promise<SubjectDto> {
    try {
      return toDto(await this.prisma.subject.create({ data: input, select: SELECT }));
    } catch (error) {
      throw conflict(error);
    }
  }

  async update(id: string, input: z.infer<typeof updateSubjectSchema>): Promise<SubjectDto> {
    await this.ensure(id);
    try {
      return toDto(
        await this.prisma.subject.update({ where: { id }, data: input, select: SELECT }),
      );
    } catch (error) {
      throw conflict(error);
    }
  }

  async remove(id: string): Promise<void> {
    await this.ensure(id);
    try {
      await this.prisma.subject.delete({ where: { id } });
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new ConflictError("A subject with courses cannot be deleted");
      }
      throw error;
    }
  }

  private async ensure(id: string): Promise<void> {
    if (!(await this.prisma.subject.findUnique({ where: { id }, select: { id: true } }))) {
      throw new NotFoundError("Subject not found");
    }
  }
}

export function subjectsRouter(subjects: SubjectsService, adminOnly: RequestHandler): Router {
  const router = Router();
  router.get("/", async (_req, res) => {
    res.json(await subjects.list());
  });
  router.post("/", adminOnly, async (req, res) => {
    res.status(201).json(await subjects.create(parse(createSubjectSchema, req.body)));
  });
  router.patch("/:id", adminOnly, async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await subjects.update(id, parse(updateSubjectSchema, req.body)));
  });
  router.delete("/:id", adminOnly, async (req, res) => {
    await subjects.remove(parse(idParamsSchema, req.params).id);
    res.status(204).end();
  });
  return router;
}
