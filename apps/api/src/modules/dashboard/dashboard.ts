import { fromCentiPoints, summarize } from "@edutrack/grading";
import { Router } from "express";
import { currentUser } from "../../http/middleware/authenticate.js";
import type { PrismaClient } from "../../lib/prisma.js";
import type { TermStatus } from "../../generated/prisma/enums.js";
import type { AuthUser } from "../auth/auth.service.js";
import { countedActivities, gradeEnrollment, loadCourseGrading } from "../grading/course-data.js";
import { finalValue, toGradeValue, type GradeValue } from "../progress/progress.service.js";
import { AT_RISK_MIN_WEIGHT } from "../reports/reports.js";
import type { SettingsService } from "../settings/settings.js";
import { isPassing } from "@edutrack/grading";

const UPCOMING_DAYS = 14;

export interface AdminDashboard {
  role: "ADMIN";
  counts: { students: number; teachers: number; pendingAccounts: number; openCourses: number };
  terms: { id: string; name: string; status: TermStatus; courses: number; enrollments: number }[];
  /** Courses of draft and open terms, fullest first. */
  fill: { courseId: string; label: string; term: string; enrolled: number; capacity: number }[];
  /** Pass rates per subject in the most recently closed term. */
  passRates: {
    term: string;
    subjects: { code: string; name: string; passed: number; total: number }[];
  } | null;
}

export interface TeacherDashboard {
  role: "TEACHER";
  courses: {
    courseId: string;
    label: string;
    term: string;
    termStatus: TermStatus;
    students: number;
    /** Past-due published activities x active students still without a grade. */
    ungraded: number;
    average: number | null;
  }[];
  atRisk: {
    courseId: string;
    label: string;
    enrollmentId: string;
    name: string;
    current: number;
  }[];
  upcoming: { courseId: string; label: string; activityId: string; title: string; dueAt: Date }[];
}

export interface StudentDashboard {
  role: "STUDENT";
  courses: {
    courseId: string;
    label: string;
    term: string;
    termStatus: TermStatus;
    current: GradeValue | null;
    final: GradeValue | null;
    completion: { graded: number; total: number };
  }[];
  upcoming: { courseId: string; label: string; activityId: string; title: string; dueAt: Date }[];
  recent: {
    courseId: string;
    label: string;
    activityId: string;
    title: string;
    points: number | null;
    excused: boolean;
    maxPoints: number;
    releasedAt: Date;
  }[];
}

export type Dashboard = AdminDashboard | TeacherDashboard | StudentDashboard;

const label = (c: { section: string; subject: { code: string; name: string } }) =>
  `${c.subject.code}-${c.section} ${c.subject.name}`;

const COURSE_SELECT = {
  id: true,
  section: true,
  capacity: true,
  subject: { select: { code: true, name: true } },
  term: { select: { name: true, status: true } },
} as const;

export class DashboardService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly settings: SettingsService,
    private readonly clock: () => Date,
  ) {}

  async forUser(user: AuthUser): Promise<Dashboard> {
    switch (user.role) {
      case "ADMIN":
        return this.admin();
      case "TEACHER":
        return this.teacher(user.id);
      case "STUDENT":
        return this.student(user.id);
    }
  }

  private async admin(): Promise<AdminDashboard> {
    const [students, teachers, pendingAccounts, terms, liveCourses, lastClosed] = await Promise.all(
      [
        this.prisma.user.count({ where: { role: "STUDENT", active: true } }),
        this.prisma.user.count({ where: { role: "TEACHER", active: true } }),
        this.prisma.user.count({ where: { active: true, activatedAt: null } }),
        this.prisma.term.findMany({
          orderBy: { startsOn: "desc" },
          take: 6,
          select: {
            id: true,
            name: true,
            status: true,
            courses: {
              select: { _count: { select: { enrollments: { where: { status: "ACTIVE" } } } } },
            },
          },
        }),
        this.prisma.course.findMany({
          where: { term: { status: { in: ["DRAFT", "OPEN"] } } },
          select: {
            ...COURSE_SELECT,
            _count: { select: { enrollments: { where: { status: "ACTIVE" } } } },
          },
        }),
        this.prisma.term.findFirst({
          where: { status: "CLOSED" },
          orderBy: { closedAt: "desc" },
          select: { id: true, name: true },
        }),
      ],
    );

    let passRates: AdminDashboard["passRates"] = null;
    if (lastClosed) {
      const finals = await this.prisma.finalGrade.findMany({
        where: { enrollment: { course: { termId: lastClosed.id } } },
        select: {
          passed: true,
          enrollment: {
            select: { course: { select: { subject: { select: { code: true, name: true } } } } },
          },
        },
      });
      const bySubject = new Map<
        string,
        { code: string; name: string; passed: number; total: number }
      >();
      for (const f of finals) {
        if (f.passed === null) continue;
        const { code, name } = f.enrollment.course.subject;
        const entry = bySubject.get(code) ?? { code, name, passed: 0, total: 0 };
        entry.total += 1;
        if (f.passed) entry.passed += 1;
        bySubject.set(code, entry);
      }
      passRates = {
        term: lastClosed.name,
        subjects: [...bySubject.values()].sort((a, b) => a.code.localeCompare(b.code)),
      };
    }

    return {
      role: "ADMIN",
      counts: {
        students,
        teachers,
        pendingAccounts,
        openCourses: liveCourses.filter((c) => c.term.status === "OPEN").length,
      },
      terms: terms.map((t) => ({
        id: t.id,
        name: t.name,
        status: t.status,
        courses: t.courses.length,
        enrollments: t.courses.reduce((sum, c) => sum + c._count.enrollments, 0),
      })),
      fill: liveCourses
        .map((c) => ({
          courseId: c.id,
          label: label(c),
          term: c.term.name,
          enrolled: c._count.enrollments,
          capacity: c.capacity,
        }))
        .sort(
          (a, b) =>
            b.enrolled / b.capacity - a.enrolled / a.capacity || a.label.localeCompare(b.label),
        )
        .slice(0, 8),
      passRates,
    };
  }

  private async teacher(teacherId: string): Promise<TeacherDashboard> {
    const now = this.clock();
    const horizon = new Date(now.getTime() + UPCOMING_DAYS * 86_400_000);
    const courses = await this.prisma.course.findMany({
      where: { teacherId, term: { status: { in: ["DRAFT", "OPEN"] } } },
      select: {
        ...COURSE_SELECT,
        enrollments: {
          where: { status: "ACTIVE" },
          select: { id: true, student: { select: { name: true } } },
        },
      },
      orderBy: [{ subject: { code: "asc" } }, { section: "asc" }],
    });
    const [grading, scale] = await Promise.all([
      loadCourseGrading(
        this.prisma,
        courses.map((c) => c.id),
      ),
      this.settings.scale(),
    ]);

    const result: TeacherDashboard = { role: "TEACHER", courses: [], atRisk: [], upcoming: [] };
    for (const course of courses) {
      const data = grading.get(course.id);
      /* c8 ignore next */
      if (!data) continue;
      const published = countedActivities(data, "teacher");
      let ungraded = 0;
      const currents: number[] = [];
      for (const e of course.enrollments) {
        const scores = data.scores.get(e.id);
        for (const a of published) {
          if (a.dueAt && a.dueAt < now) {
            const score = scores?.get(a.id);
            if (!score || (score.points === null && !score.excused)) ungraded += 1;
          }
        }
        const grade = gradeEnrollment(data, e.id, "current", "teacher");
        if (grade.percent === null) continue;
        currents.push(grade.percent);
        if (!isPassing(grade.percent, scale) && grade.countedWeight >= AT_RISK_MIN_WEIGHT) {
          result.atRisk.push({
            courseId: course.id,
            label: label(course),
            enrollmentId: e.id,
            name: e.student.name,
            current: grade.percent,
          });
        }
      }
      result.courses.push({
        courseId: course.id,
        label: label(course),
        term: course.term.name,
        termStatus: course.term.status,
        students: course.enrollments.length,
        ungraded,
        average: summarize(currents).mean,
      });
      for (const a of published) {
        if (a.dueAt && a.dueAt >= now && a.dueAt <= horizon) {
          result.upcoming.push({
            courseId: course.id,
            label: label(course),
            activityId: a.id,
            title: a.title,
            dueAt: a.dueAt,
          });
        }
      }
    }
    result.atRisk.sort((a, b) => a.current - b.current);
    result.upcoming.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
    return result;
  }

  private async student(studentId: string): Promise<StudentDashboard> {
    const now = this.clock();
    const horizon = new Date(now.getTime() + UPCOMING_DAYS * 86_400_000);
    const enrollments = await this.prisma.enrollment.findMany({
      where: { studentId, status: "ACTIVE" },
      select: { id: true, finalGrade: true, course: { select: COURSE_SELECT } },
      orderBy: [
        { course: { term: { startsOn: "desc" } } },
        { course: { subject: { code: "asc" } } },
      ],
    });
    const [grading, scale] = await Promise.all([
      loadCourseGrading(
        this.prisma,
        enrollments.map((e) => e.course.id),
      ),
      this.settings.scale(),
    ]);

    const result: StudentDashboard = { role: "STUDENT", courses: [], upcoming: [], recent: [] };
    for (const e of enrollments) {
      const data = grading.get(e.course.id);
      /* c8 ignore next */
      if (!data) continue;
      const courseLabel = label(e.course);
      const grade = gradeEnrollment(data, e.id, "current", "student");
      result.courses.push({
        courseId: e.course.id,
        label: courseLabel,
        term: e.course.term.name,
        termStatus: e.course.term.status,
        current: toGradeValue(grade.percent, scale),
        final: e.finalGrade ? finalValue(e.finalGrade) : null,
        completion: { graded: grade.graded, total: countedActivities(data, "student").length },
      });
      if (e.course.term.status === "CLOSED") continue;
      const scores = data.scores.get(e.id);
      for (const a of data.activities) {
        if (a.status !== "PUBLISHED") continue;
        const score = scores?.get(a.id);
        if (a.dueAt && a.dueAt >= now && a.dueAt <= horizon && !score) {
          result.upcoming.push({
            courseId: e.course.id,
            label: courseLabel,
            activityId: a.id,
            title: a.title,
            dueAt: a.dueAt,
          });
        }
        if (a.gradesReleasedAt && score && (score.points !== null || score.excused)) {
          result.recent.push({
            courseId: e.course.id,
            label: courseLabel,
            activityId: a.id,
            title: a.title,
            points: score.points === null ? null : fromCentiPoints(score.points),
            excused: score.excused ?? false,
            maxPoints: fromCentiPoints(a.maxPoints),
            releasedAt: a.gradesReleasedAt,
          });
        }
      }
    }
    result.upcoming.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
    result.recent.sort((a, b) => b.releasedAt.getTime() - a.releasedAt.getTime());
    result.recent = result.recent.slice(0, 6);
    return result;
  }
}

export function dashboardRouter(dashboard: DashboardService): Router {
  const router = Router();
  router.get("/", async (req, res) => {
    res.json(await dashboard.forUser(currentUser(req)));
  });
  return router;
}
