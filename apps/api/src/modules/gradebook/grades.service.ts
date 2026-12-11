import {
  basisPointsToPercent,
  fromCentiPoints,
  isPassing,
  toCentiPoints,
  toScale,
} from "@edutrack/grading";
import { ConflictError, ValidationError, type ErrorDetail } from "../../lib/errors.js";
import type { PrismaClient } from "../../lib/prisma.js";
import type { EnrollmentStatus } from "../../generated/prisma/enums.js";
import { assertTermOpen, courseFor, lockTerm } from "../access.js";
import type { AuthUser } from "../auth/auth.service.js";
import { gradeEnrollment, loadOneCourseGrading } from "../grading/course-data.js";
import type { SettingsService } from "../settings/settings.js";
import { toActivityDto, type ActivityDto } from "./activities.service.js";
import type { GradeChangesInput } from "./gradebook.schemas.js";

export interface CellDto {
  activityId: string;
  enrollmentId: string;
  points: number | null;
  excused: boolean;
  feedback: string | null;
  version: number;
  updatedAt: Date;
}

export interface GradebookStudent {
  enrollmentId: string;
  status: EnrollmentStatus;
  student: { id: string; name: string; studentCode: string | null };
  /** Teacher's view: every grade entered so far, whether released or not. */
  current: number | null;
  /** What the course grade would be if missing work scored zero. */
  projected: number | null;
  currentScale: number | null;
  passing: boolean | null;
}

export interface GradebookDto {
  termStatus: string;
  categories: { id: string; name: string; weight: number }[];
  /** Published activities only: drafts cannot be graded yet. */
  activities: ActivityDto[];
  students: GradebookStudent[];
  cells: CellDto[];
}

export interface HistoryEntry {
  id: string;
  activityId: string;
  activityTitle: string;
  enrollmentId: string;
  studentName: string;
  oldPoints: number | null;
  newPoints: number | null;
  oldExcused: boolean | null;
  newExcused: boolean;
  reason: string | null;
  changedBy: { id: string; name: string };
  changedAt: Date;
}

interface GradeRow {
  activityId: string;
  enrollmentId: string;
  points: number | null;
  excused: boolean;
  feedback: string | null;
  version: number;
  updatedAt: Date;
}

const toCell = (row: GradeRow): CellDto => ({
  activityId: row.activityId,
  enrollmentId: row.enrollmentId,
  points: row.points === null ? null : fromCentiPoints(row.points),
  excused: row.excused,
  feedback: row.feedback,
  version: row.version,
  updatedAt: row.updatedAt,
});

const key = (activityId: string, enrollmentId: string) => `${activityId}:${enrollmentId}`;

/** Raised inside the transaction to roll the whole batch back; turned into a 409 outside. */
class VersionConflict extends Error {
  constructor(readonly cells: { activityId: string; enrollmentId: string }[]) {
    super("version conflict");
  }
}

export class GradesService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly settings: SettingsService,
  ) {}

  async gradebook(user: AuthUser, courseId: string): Promise<GradebookDto> {
    const course = await courseFor(this.prisma, user, courseId, "manage");
    const [data, enrollments, grades, activities, scale] = await Promise.all([
      loadOneCourseGrading(this.prisma, courseId),
      this.prisma.enrollment.findMany({
        where: { courseId },
        select: {
          id: true,
          status: true,
          student: { select: { id: true, name: true, studentCode: true } },
        },
        orderBy: [{ student: { name: "asc" } }, { id: "asc" }],
      }),
      this.prisma.grade.findMany({ where: { courseId } }),
      this.prisma.activity.findMany({
        where: { courseId, status: "PUBLISHED" },
        orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      }),
      this.settings.scale(),
    ]);
    return {
      termStatus: course.termStatus,
      categories: data.categories.map((c) => ({
        id: c.id,
        name: c.name,
        weight: basisPointsToPercent(c.weight),
      })),
      activities: activities.map(toActivityDto),
      students: enrollments.map((e) => {
        const current = gradeEnrollment(data, e.id, "current", "teacher").percent;
        const projected = gradeEnrollment(data, e.id, "final", "teacher").percent;
        return {
          enrollmentId: e.id,
          status: e.status,
          student: e.student,
          current,
          projected,
          currentScale: current === null ? null : toScale(current, scale),
          passing: current === null ? null : isPassing(current, scale),
        };
      }),
      cells: grades.map(toCell),
    };
  }

  /**
   * Applies a batch of cell changes atomically with optimistic concurrency: every change carries
   * the version the client last saw, and the write only happens if it still matches. One stale
   * cell rejects the whole batch with 409 and the current values, so a teacher never silently
   * overwrites a colleague's (or another tab's) edit. Every effective change is audited in the
   * same transaction.
   */
  async save(user: AuthUser, courseId: string, input: GradeChangesInput): Promise<CellDto[]> {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const course = await courseFor(tx, user, courseId, "manage");
          assertTermOpen(await lockTerm(tx, course.termId, "share"));

          const activityIds = [...new Set(input.changes.map((c) => c.activityId))];
          const enrollmentIds = [...new Set(input.changes.map((c) => c.enrollmentId))];
          const [activities, enrollments, existing] = await Promise.all([
            tx.activity.findMany({ where: { courseId, id: { in: activityIds } } }),
            tx.enrollment.findMany({
              where: { courseId, id: { in: enrollmentIds } },
              select: { id: true, status: true },
            }),
            tx.grade.findMany({
              where: {
                courseId,
                activityId: { in: activityIds },
                enrollmentId: { in: enrollmentIds },
              },
            }),
          ]);
          const activityById = new Map(activities.map((a) => [a.id, a]));
          const enrollmentById = new Map(enrollments.map((e) => [e.id, e]));
          const existingByKey = new Map(
            existing.map((g) => [key(g.activityId, g.enrollmentId), g]),
          );

          const problems: ErrorDetail[] = [];
          const planned = input.changes.map((change, index) => {
            const activity = activityById.get(change.activityId);
            const enrollment = enrollmentById.get(change.enrollmentId);
            const at = `changes.${index}`;
            if (!activity)
              problems.push({
                path: `${at}.activityId`,
                message: "is not an activity of this course",
              });
            else if (activity.status !== "PUBLISHED") {
              problems.push({ path: `${at}.activityId`, message: "is not published" });
            }
            if (!enrollment)
              problems.push({
                path: `${at}.enrollmentId`,
                message: "is not an enrollment of this course",
              });
            else if (enrollment.status !== "ACTIVE") {
              problems.push({
                path: `${at}.enrollmentId`,
                message: "belongs to a withdrawn student",
              });
            }
            const points = change.points === null ? null : toCentiPoints(change.points);
            if (activity && points !== null && points > activity.maxPoints) {
              problems.push({
                path: `${at}.points`,
                message: `must be at most ${fromCentiPoints(activity.maxPoints)}`,
              });
            }
            const previous = existingByKey.get(key(change.activityId, change.enrollmentId));
            const changed =
              (previous?.points ?? null) !== points ||
              (previous?.excused ?? false) !== change.excused ||
              (previous?.feedback ?? null) !== (change.feedback ?? null);
            const scoreChanged =
              (previous?.points ?? null) !== points ||
              (previous?.excused ?? false) !== change.excused;
            return {
              change,
              points,
              previous,
              changed,
              scoreChanged,
              released: Boolean(activity?.gradesReleasedAt),
            };
          });
          if (problems.length > 0) throw new ValidationError("Request validation failed", problems);
          if (!input.reason && planned.some((p) => p.scoreChanged && p.released)) {
            throw new ValidationError("Request validation failed", [
              {
                path: "reason",
                message: "is required when changing grades students can already see",
              },
            ]);
          }

          const stale: { activityId: string; enrollmentId: string }[] = [];
          const written: GradeRow[] = [];
          const now = new Date();
          for (const p of planned) {
            const { change } = p;
            const expected = p.previous?.version ?? 0;
            if (change.version !== expected) {
              stale.push(change);
              continue;
            }
            if (!p.changed) continue;
            if (p.previous) {
              // Conditional write: a concurrent transaction that got here first bumps the version
              // and this update then matches no row.
              const updated = await tx.grade.updateMany({
                where: { id: p.previous.id, version: change.version },
                data: {
                  points: p.points,
                  excused: change.excused,
                  feedback: change.feedback ?? null,
                  version: { increment: 1 },
                  gradedById: user.id,
                  updatedAt: now,
                },
              });
              if (updated.count === 0) {
                stale.push(change);
                continue;
              }
            } else {
              // ON CONFLICT DO NOTHING: a concurrent first grade for the same cell is a conflict,
              // not an error that would abort the transaction.
              const inserted = await tx.grade.createMany({
                data: [
                  {
                    courseId,
                    activityId: change.activityId,
                    enrollmentId: change.enrollmentId,
                    points: p.points,
                    excused: change.excused,
                    feedback: change.feedback ?? null,
                    gradedById: user.id,
                    updatedAt: now,
                  },
                ],
                skipDuplicates: true,
              });
              if (inserted.count === 0) {
                stale.push(change);
                continue;
              }
            }
            if (p.scoreChanged) {
              await tx.gradeAudit.create({
                data: {
                  courseId,
                  activityId: change.activityId,
                  enrollmentId: change.enrollmentId,
                  oldPoints: p.previous?.points ?? null,
                  newPoints: p.points,
                  oldExcused: p.previous ? p.previous.excused : null,
                  newExcused: change.excused,
                  reason: input.reason ?? null,
                  changedById: user.id,
                  changedAt: now,
                },
              });
            }
            written.push({
              activityId: change.activityId,
              enrollmentId: change.enrollmentId,
              points: p.points,
              excused: change.excused,
              feedback: change.feedback ?? null,
              version: (p.previous?.version ?? 0) + 1,
              updatedAt: now,
            });
          }
          if (stale.length > 0) throw new VersionConflict(stale);
          return written.map(toCell);
        },
        { timeout: 20_000 },
      );
    } catch (error) {
      if (!(error instanceof VersionConflict)) throw error;
      const current = await this.prisma.grade.findMany({
        where: {
          courseId,
          OR: error.cells.map((c) => ({ activityId: c.activityId, enrollmentId: c.enrollmentId })),
        },
      });
      const byKey = new Map(current.map((g) => [key(g.activityId, g.enrollmentId), toCell(g)]));
      throw new ConflictError(
        "Some grades were changed by someone else; nothing was saved",
        "version_conflict",
        undefined,
        {
          conflicts: error.cells.map((c) => ({
            activityId: c.activityId,
            enrollmentId: c.enrollmentId,
            current: byKey.get(key(c.activityId, c.enrollmentId)) ?? null,
          })),
        },
      );
    }
  }

  async history(
    user: AuthUser,
    courseId: string,
    filter: { activityId?: string; enrollmentId?: string },
  ): Promise<HistoryEntry[]> {
    await courseFor(this.prisma, user, courseId, "manage");
    const rows = await this.prisma.gradeAudit.findMany({
      where: { courseId, ...filter },
      include: { changedBy: { select: { id: true, name: true } } },
      orderBy: [{ changedAt: "desc" }, { id: "desc" }],
      take: 200,
    });
    const [activities, enrollments] = await Promise.all([
      this.prisma.activity.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.activityId))] } },
        select: { id: true, title: true },
      }),
      this.prisma.enrollment.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.enrollmentId))] } },
        select: { id: true, student: { select: { name: true } } },
      }),
    ]);
    const titles = new Map(activities.map((a) => [a.id, a.title]));
    const names = new Map(enrollments.map((e) => [e.id, e.student.name]));
    const points = (value: number | null) => (value === null ? null : fromCentiPoints(value));
    return rows.map((row) => ({
      id: row.id.toString(),
      activityId: row.activityId,
      activityTitle: titles.get(row.activityId) ?? "(deleted activity)",
      enrollmentId: row.enrollmentId,
      studentName: names.get(row.enrollmentId) ?? "",
      oldPoints: points(row.oldPoints),
      newPoints: points(row.newPoints),
      oldExcused: row.oldExcused,
      newExcused: row.newExcused,
      reason: row.reason,
      changedBy: row.changedBy,
      changedAt: row.changedAt,
    }));
  }
}
