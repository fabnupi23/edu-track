import {
  fromCentiPoints,
  histogram,
  isPassing,
  summarize,
  toScale,
  type Bin,
  type Summary,
} from "@edutrack/grading";
import { Router } from "express";
import { currentUser } from "../../http/middleware/authenticate.js";
import { toCsv } from "../../lib/csv.js";
import type { PrismaClient } from "../../lib/prisma.js";
import { idParamsSchema } from "../../lib/schemas.js";
import { parse } from "../../lib/validation.js";
import { courseFor } from "../access.js";
import type { AuthUser } from "../auth/auth.service.js";
import {
  countedActivities,
  gradeEnrollment,
  loadOneCourseGrading,
} from "../grading/course-data.js";
import type { SettingsService } from "../settings/settings.js";

/** Below passing with at least this much of the scheme graded counts as "at risk". */
export const AT_RISK_MIN_WEIGHT = 3000;

export interface CourseReportDto {
  students: number;
  passingPercent: number;
  /** Current grades (teacher's view) of active students. */
  summary: Summary;
  distribution: Bin[];
  passing: number;
  failing: number;
  ungraded: number;
  atRisk: { enrollmentId: string; name: string; current: number; gradedWeight: number }[];
  activities: {
    id: string;
    title: string;
    maxPoints: number;
    released: boolean;
    graded: number;
    /** Statistics of scores as percentages of the maximum. */
    summary: Summary;
  }[];
}

export class ReportsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly settings: SettingsService,
  ) {}

  async courseReport(user: AuthUser, courseId: string): Promise<CourseReportDto> {
    await courseFor(this.prisma, user, courseId, "manage");
    const [data, scale, enrollments] = await Promise.all([
      loadOneCourseGrading(this.prisma, courseId),
      this.settings.scale(),
      this.prisma.enrollment.findMany({
        where: { courseId, status: "ACTIVE" },
        select: { id: true, student: { select: { name: true } } },
        orderBy: { student: { name: "asc" } },
      }),
    ]);
    const currents: number[] = [];
    const atRisk: CourseReportDto["atRisk"] = [];
    let passing = 0;
    let ungraded = 0;
    for (const e of enrollments) {
      const grade = gradeEnrollment(data, e.id, "current", "teacher");
      if (grade.percent === null) {
        ungraded += 1;
        continue;
      }
      currents.push(grade.percent);
      if (isPassing(grade.percent, scale)) passing += 1;
      else if (grade.countedWeight >= AT_RISK_MIN_WEIGHT) {
        atRisk.push({
          enrollmentId: e.id,
          name: e.student.name,
          current: grade.percent,
          gradedWeight: grade.countedWeight / 100,
        });
      }
    }
    const active = new Set(enrollments.map((e) => e.id));
    return {
      students: enrollments.length,
      passingPercent: scale.passingPercent,
      summary: summarize(currents),
      distribution: histogram(currents),
      passing,
      failing: currents.length - passing,
      ungraded,
      atRisk: atRisk.sort((a, b) => a.current - b.current),
      activities: countedActivities(data, "teacher").map((a) => {
        const percents: number[] = [];
        for (const [enrollmentId, scores] of data.scores) {
          const points = scores.get(a.id)?.points;
          if (!active.has(enrollmentId) || points === null || points === undefined) continue;
          percents.push(Math.round((points / a.maxPoints) * 10_000) / 100);
        }
        return {
          id: a.id,
          title: a.title,
          maxPoints: fromCentiPoints(a.maxPoints),
          released: a.gradesReleasedAt !== null,
          graded: percents.length,
          summary: summarize(percents),
        };
      }),
    };
  }

  /** Gradebook as CSV: one row per student, one column per published activity. */
  async gradebookCsv(
    user: AuthUser,
    courseId: string,
  ): Promise<{ filename: string; body: string }> {
    await courseFor(this.prisma, user, courseId, "manage");
    const [course, data, scale, enrollments] = await Promise.all([
      this.prisma.course.findUniqueOrThrow({
        where: { id: courseId },
        select: {
          section: true,
          subject: { select: { code: true } },
          term: { select: { name: true } },
        },
      }),
      loadOneCourseGrading(this.prisma, courseId),
      this.settings.scale(),
      this.prisma.enrollment.findMany({
        where: { courseId },
        select: { id: true, status: true, student: { select: { name: true, studentCode: true } } },
        orderBy: { student: { name: "asc" } },
      }),
    ]);
    const activities = countedActivities(data, "teacher");
    const header = [
      "Student code",
      "Student",
      "Status",
      ...activities.map((a) => `${a.title} (/${fromCentiPoints(a.maxPoints)})`),
      "Current %",
      "Projected %",
      `Scale (0-${scale.maxTenths / 10})`,
    ];
    const rows = enrollments.map((e) => {
      const scores = data.scores.get(e.id);
      const current = gradeEnrollment(data, e.id, "current", "teacher").percent;
      const projected = gradeEnrollment(data, e.id, "final", "teacher").percent;
      return [
        e.student.studentCode,
        e.student.name,
        e.status,
        ...activities.map((a) => {
          const score = scores?.get(a.id);
          if (score?.excused) return "EX";
          return score?.points === null || score?.points === undefined
            ? null
            : fromCentiPoints(score.points);
        }),
        current,
        projected,
        current === null ? null : toScale(current, scale),
      ];
    });
    const slug = `${course.subject.code}-${course.section}-${course.term.name}`
      .replace(/[^A-Za-z0-9-]+/g, "-")
      .replace(/-+/g, "-");
    return { filename: `gradebook-${slug}.csv`, body: toCsv([header, ...rows]) };
  }
}

export function reportsRouter(reports: ReportsService): Router {
  const router = Router();
  router.get("/:id/report", async (req, res) => {
    res.json(await reports.courseReport(currentUser(req), parse(idParamsSchema, req.params).id));
  });
  router.get("/:id/gradebook.csv", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const { filename, body } = await reports.gradebookCsv(currentUser(req), id);
    res
      .type("text/csv; charset=utf-8")
      .set("Content-Disposition", `attachment; filename="${filename}"`)
      .set("Cache-Control", "no-store")
      .send(body);
  });
  return router;
}
