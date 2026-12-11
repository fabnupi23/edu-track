import {
  basisPointsToPercent,
  fromCentiPoints,
  isPassing,
  toScale,
  type GradeScale,
} from "@edutrack/grading";
import { ForbiddenError, NotFoundError, ValidationError } from "../../lib/errors.js";
import type { PrismaClient } from "../../lib/prisma.js";
import { toDateString } from "../../lib/dates.js";
import type { EnrollmentStatus, TermStatus } from "../../generated/prisma/enums.js";
import { courseFor } from "../access.js";
import type { AuthUser } from "../auth/auth.service.js";
import {
  countedActivities,
  gradeEnrollment,
  loadCourseGrading,
  loadOneCourseGrading,
} from "../grading/course-data.js";
import type { SettingsService } from "../settings/settings.js";

export interface GradeValue {
  percent: number;
  scale: number;
  passed: boolean;
}

export interface ProgressDto {
  enrollment: { id: string; status: EnrollmentStatus };
  student: { id: string; name: string; studentCode: string | null };
  categories: { id: string; name: string; weight: number; percent: number | null }[];
  activities: {
    id: string;
    title: string;
    categoryId: string;
    dueAt: Date | null;
    maxPoints: number;
    released: boolean;
    /** Present only once the teacher has released the activity's grades. */
    points: number | null;
    excused: boolean;
    feedback: string | null;
  }[];
  /** Based on released grades only. */
  current: GradeValue | null;
  completion: { graded: number; total: number };
  /** Snapshot taken when the term closed. */
  final: GradeValue | null;
}

export interface ReportCardCourse {
  courseId: string;
  subject: { code: string; name: string; credits: number };
  section: string;
  teacher: string;
  status: EnrollmentStatus;
  grade: GradeValue | null;
  /** true when `grade` is the term's final (closed) grade rather than the current one. */
  final: boolean;
}

export interface ReportCardDto {
  institution: string;
  scale: { max: number; passingPercent: number };
  student: { id: string; name: string; email: string; studentCode: string | null };
  terms: {
    term: { id: string; name: string; status: TermStatus; startsOn: string; endsOn: string };
    courses: ReportCardCourse[];
    summary: {
      creditsAttempted: number;
      creditsEarned: number;
      /** Credit-weighted mean on the reporting scale, over courses with a grade. */
      weightedAverage: number | null;
    };
  }[];
}

export const toGradeValue = (percent: number | null, scale: GradeScale): GradeValue | null =>
  percent === null
    ? null
    : { percent, scale: toScale(percent, scale), passed: isPassing(percent, scale) };

export function finalValue(row: {
  centiPercent: number | null;
  scaleTenths: number | null;
  passed: boolean | null;
}): GradeValue | null {
  return row.centiPercent === null || row.scaleTenths === null || row.passed === null
    ? null
    : { percent: row.centiPercent / 100, scale: row.scaleTenths / 10, passed: row.passed };
}

export class ProgressService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly settings: SettingsService,
  ) {}

  /**
   * What a student sees of a course. Teachers and administrators get the same view for any
   * enrollment of the course (`enrollmentId`), which is how they check "what does the student
   * see right now".
   */
  async progress(user: AuthUser, courseId: string, enrollmentId?: string): Promise<ProgressDto> {
    const course = await courseFor(this.prisma, user, courseId, "view");
    const targetId = course.enrollmentId ?? enrollmentId;
    if (!targetId) {
      throw new ValidationError("Request validation failed", [
        { path: "enrollmentId", message: "is required" },
      ]);
    }
    const enrollment = await this.prisma.enrollment.findFirst({
      where: { id: targetId, courseId },
      select: {
        id: true,
        status: true,
        student: { select: { id: true, name: true, studentCode: true } },
        finalGrade: true,
      },
    });
    if (!enrollment) throw new NotFoundError("Enrollment not found");
    const [data, scale, feedback] = await Promise.all([
      loadOneCourseGrading(this.prisma, courseId),
      this.settings.scale(),
      this.prisma.grade.findMany({
        where: { enrollmentId: enrollment.id },
        select: { activityId: true, feedback: true },
      }),
    ]);
    const feedbackByActivity = new Map(feedback.map((f) => [f.activityId, f.feedback]));
    const grade = gradeEnrollment(data, enrollment.id, "current", "student");
    const scores = data.scores.get(enrollment.id);
    const published = data.activities.filter((a) => a.status === "PUBLISHED");
    return {
      enrollment: { id: enrollment.id, status: enrollment.status },
      student: enrollment.student,
      categories: data.categories.map((c) => ({
        id: c.id,
        name: c.name,
        weight: basisPointsToPercent(c.weight),
        percent: grade.categories.find((r) => r.categoryId === c.id)?.percent ?? null,
      })),
      activities: published.map((a) => {
        const released = a.gradesReleasedAt !== null;
        const score = released ? scores?.get(a.id) : undefined;
        return {
          id: a.id,
          title: a.title,
          categoryId: a.categoryId,
          dueAt: a.dueAt,
          maxPoints: fromCentiPoints(a.maxPoints),
          released,
          points:
            score?.points === undefined || score.points === null
              ? null
              : fromCentiPoints(score.points),
          excused: score?.excused ?? false,
          feedback: released ? (feedbackByActivity.get(a.id) ?? null) : null,
        };
      }),
      current: toGradeValue(grade.percent, scale),
      completion: {
        graded: grade.graded,
        total: countedActivities(data, "student").length,
      },
      final: enrollment.finalGrade ? finalValue(enrollment.finalGrade) : null,
    };
  }

  /** All terms of a student. Students may only open their own; teachers never (403). */
  async reportCard(user: AuthUser, studentId: string): Promise<ReportCardDto> {
    if (user.role === "TEACHER") throw new ForbiddenError();
    if (user.role === "STUDENT" && user.id !== studentId) {
      throw new NotFoundError("Student not found");
    }
    const student = await this.prisma.user.findFirst({
      where: { id: studentId, role: "STUDENT" },
      select: { id: true, name: true, email: true, studentCode: true },
    });
    if (!student) throw new NotFoundError("Student not found");
    const [settings, scale, enrollments] = await Promise.all([
      this.settings.get(),
      this.settings.scale(),
      this.prisma.enrollment.findMany({
        where: { studentId },
        select: {
          id: true,
          status: true,
          finalGrade: true,
          course: {
            select: {
              id: true,
              section: true,
              subject: { select: { code: true, name: true, credits: true } },
              teacher: { select: { name: true } },
              term: {
                select: { id: true, name: true, status: true, startsOn: true, endsOn: true },
              },
            },
          },
        },
        orderBy: [
          { course: { term: { startsOn: "desc" } } },
          { course: { subject: { code: "asc" } } },
        ],
      }),
    ]);
    const grading = await loadCourseGrading(
      this.prisma,
      enrollments.map((e) => e.course.id),
    );

    const terms = new Map<string, ReportCardDto["terms"][number]>();
    for (const e of enrollments) {
      const { term } = e.course;
      let entry = terms.get(term.id);
      if (!entry) {
        entry = {
          term: {
            id: term.id,
            name: term.name,
            status: term.status,
            startsOn: toDateString(term.startsOn),
            endsOn: toDateString(term.endsOn),
          },
          courses: [],
          summary: { creditsAttempted: 0, creditsEarned: 0, weightedAverage: null },
        };
        terms.set(term.id, entry);
      }
      const closed = term.status === "CLOSED";
      let grade: GradeValue | null = null;
      if (e.status === "ACTIVE") {
        if (closed) {
          grade = e.finalGrade ? finalValue(e.finalGrade) : null;
        } else {
          const data = grading.get(e.course.id);
          grade = data
            ? toGradeValue(gradeEnrollment(data, e.id, "current", "student").percent, scale)
            : null;
        }
      }
      entry.courses.push({
        courseId: e.course.id,
        subject: e.course.subject,
        section: e.course.section,
        teacher: e.course.teacher.name,
        status: e.status,
        grade,
        final: closed,
      });
    }

    for (const entry of terms.values()) {
      let weighted = 0;
      let credits = 0;
      for (const c of entry.courses) {
        if (c.status !== "ACTIVE") continue;
        entry.summary.creditsAttempted += c.subject.credits;
        if (c.final && c.grade?.passed) entry.summary.creditsEarned += c.subject.credits;
        if (c.grade) {
          weighted += c.grade.scale * c.subject.credits;
          credits += c.subject.credits;
        }
      }
      entry.summary.weightedAverage =
        credits > 0 ? Math.round((weighted / credits) * 100) / 100 : null;
    }

    return {
      institution: settings.institutionName,
      scale: { max: settings.scaleMax, passingPercent: settings.passingPercent },
      student,
      terms: [...terms.values()],
    };
  }
}
