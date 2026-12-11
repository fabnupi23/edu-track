import { ConflictError, NotFoundError, ValidationError } from "../../lib/errors.js";
import { type Db, type PrismaClient, isUniqueViolation } from "../../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";
import type { EnrollmentStatus, TermStatus } from "../../generated/prisma/enums.js";
import { assertTermWritable, courseFor, lockTerm } from "../access.js";
import type { AuthUser } from "../auth/auth.service.js";
import type { CreateCourseInput, UpdateCourseInput } from "./courses.schemas.js";

export interface CourseDto {
  id: string;
  section: string;
  capacity: number;
  enrolledCount: number;
  subject: { id: string; code: string; name: string; credits: number };
  term: { id: string; name: string; status: TermStatus };
  teacher: { id: string; name: string };
  /** The caller's own enrollment status (students only). */
  enrollmentStatus?: EnrollmentStatus;
}

export interface EnrollmentDto {
  id: string;
  status: EnrollmentStatus;
  enrolledAt: Date;
  withdrawnAt: Date | null;
  student: { id: string; name: string; email: string; studentCode: string | null };
}

const SELECT = {
  id: true,
  section: true,
  capacity: true,
  subject: { select: { id: true, code: true, name: true, credits: true } },
  term: { select: { id: true, name: true, status: true } },
  teacher: { select: { id: true, name: true } },
  _count: { select: { enrollments: { where: { status: "ACTIVE" } } } },
} as const satisfies Prisma.CourseSelect;

type CourseRow = Prisma.CourseGetPayload<{ select: typeof SELECT }>;

const toDto = ({ _count, ...row }: CourseRow): CourseDto => ({
  ...row,
  enrolledCount: _count.enrollments,
});

const ENROLLMENT_SELECT = {
  id: true,
  status: true,
  enrolledAt: true,
  withdrawnAt: true,
  student: { select: { id: true, name: true, email: true, studentCode: true } },
} as const;

export class CoursesService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(user: AuthUser, filter: { termId?: string; id?: string } = {}): Promise<CourseDto[]> {
    const scope: Prisma.CourseWhereInput =
      user.role === "TEACHER"
        ? { teacherId: user.id }
        : user.role === "STUDENT"
          ? { enrollments: { some: { studentId: user.id } } }
          : {};
    const rows = await this.prisma.course.findMany({
      where: {
        ...scope,
        ...(filter.termId ? { termId: filter.termId } : {}),
        ...(filter.id ? { id: filter.id } : {}),
      },
      select: {
        ...SELECT,
        enrollments:
          user.role === "STUDENT"
            ? { where: { studentId: user.id }, select: { status: true } }
            : false,
      },
      orderBy: [{ term: { startsOn: "desc" } }, { subject: { code: "asc" } }, { section: "asc" }],
    });
    return rows.map(({ enrollments, ...row }) => ({
      ...toDto(row),
      ...(enrollments?.[0] ? { enrollmentStatus: enrollments[0].status } : {}),
    }));
  }

  async get(user: AuthUser, id: string): Promise<CourseDto> {
    // The list query applies the same scope as courseFor, so an empty result means 404.
    const [course] = await this.list(user, { id });
    if (!course) throw new NotFoundError("Course not found");
    return course;
  }

  async create(input: CreateCourseInput): Promise<CourseDto> {
    const [term, subject] = await Promise.all([
      this.prisma.term.findUnique({ where: { id: input.termId }, select: { status: true } }),
      this.prisma.subject.findUnique({ where: { id: input.subjectId }, select: { id: true } }),
    ]);
    const problems = [
      ...(term ? [] : [{ path: "termId", message: "unknown term" }]),
      ...(subject ? [] : [{ path: "subjectId", message: "unknown subject" }]),
    ];
    if (problems.length > 0) throw new ValidationError("Request validation failed", problems);
    assertTermWritable((term as { status: TermStatus }).status);
    await this.assertTeacher(this.prisma, input.teacherId);
    try {
      return toDto(await this.prisma.course.create({ data: input, select: SELECT }));
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError("This subject already has that section in the term");
      }
      throw error;
    }
  }

  async update(user: AuthUser, id: string, input: UpdateCourseInput): Promise<CourseDto> {
    await this.prisma.$transaction(async (tx) => {
      const course = await courseFor(tx, user, id, "manage");
      assertTermWritable(await lockTerm(tx, course.termId, "share"));
      if (input.teacherId) await this.assertTeacher(tx, input.teacherId);
      if (input.capacity !== undefined) {
        await tx.$queryRaw`SELECT id FROM courses WHERE id = ${id}::uuid FOR UPDATE`;
        const enrolled = await tx.enrollment.count({ where: { courseId: id, status: "ACTIVE" } });
        if (input.capacity < enrolled) {
          throw new ConflictError(
            `Capacity cannot be lower than the ${enrolled} students already enrolled`,
          );
        }
      }
      try {
        await tx.course.update({ where: { id }, data: input });
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictError("This subject already has that section in the term");
        }
        throw error;
      }
    });
    return this.get(user, id);
  }

  async remove(user: AuthUser, id: string): Promise<void> {
    const course = await courseFor(this.prisma, user, id, "manage");
    const enrollments = await this.prisma.enrollment.count({ where: { courseId: id } });
    if (course.termStatus !== "DRAFT" || enrollments > 0) {
      throw new ConflictError("Only a course of a draft term without students can be deleted");
    }
    await this.prisma.course.delete({ where: { id } });
  }

  async enrollments(user: AuthUser, id: string): Promise<EnrollmentDto[]> {
    await courseFor(this.prisma, user, id, "manage");
    return this.prisma.enrollment.findMany({
      where: { courseId: id },
      select: ENROLLMENT_SELECT,
      orderBy: [{ student: { name: "asc" } }, { id: "asc" }],
    });
  }

  /**
   * Enrolls a student (or re-activates a withdrawn enrollment). The course row is locked while
   * seats are counted, so concurrent enrollments can never exceed the capacity.
   */
  async enroll(user: AuthUser, id: string, studentId: string): Promise<EnrollmentDto> {
    return this.prisma.$transaction(async (tx) => {
      const course = await courseFor(tx, user, id, "manage");
      assertTermWritable(await lockTerm(tx, course.termId, "share"));
      const [locked] = await tx.$queryRaw<{ capacity: number }[]>`
        SELECT capacity FROM courses WHERE id = ${id}::uuid FOR UPDATE`;
      const student = await tx.user.findUnique({
        where: { id: studentId },
        select: { role: true, active: true },
      });
      if (student?.role !== "STUDENT" || !student.active) {
        throw new ValidationError("Request validation failed", [
          { path: "studentId", message: "must be an active student" },
        ]);
      }
      const existing = await tx.enrollment.findUnique({
        where: { courseId_studentId: { courseId: id, studentId } },
        select: { id: true, status: true },
      });
      if (existing?.status === "ACTIVE") {
        throw new ConflictError("The student is already enrolled", "already_enrolled");
      }
      const enrolled = await tx.enrollment.count({ where: { courseId: id, status: "ACTIVE" } });
      if (enrolled >= (locked?.capacity ?? 0)) {
        throw new ConflictError("The course is full", "course_full");
      }
      return existing
        ? tx.enrollment.update({
            where: { id: existing.id },
            data: { status: "ACTIVE", withdrawnAt: null },
            select: ENROLLMENT_SELECT,
          })
        : tx.enrollment.create({ data: { courseId: id, studentId }, select: ENROLLMENT_SELECT });
    });
  }

  async withdraw(user: AuthUser, id: string, enrollmentId: string): Promise<EnrollmentDto> {
    return this.prisma.$transaction(async (tx) => {
      const course = await courseFor(tx, user, id, "manage");
      assertTermWritable(await lockTerm(tx, course.termId, "share"));
      const enrollment = await tx.enrollment.findFirst({
        where: { id: enrollmentId, courseId: id },
        select: { status: true },
      });
      if (!enrollment) throw new NotFoundError("Enrollment not found");
      if (enrollment.status === "WITHDRAWN") {
        throw new ConflictError("The student has already withdrawn");
      }
      return tx.enrollment.update({
        where: { id: enrollmentId },
        data: { status: "WITHDRAWN", withdrawnAt: new Date() },
        select: ENROLLMENT_SELECT,
      });
    });
  }

  private async assertTeacher(db: Db, teacherId: string): Promise<void> {
    const teacher = await db.user.findUnique({
      where: { id: teacherId },
      select: { role: true, active: true },
    });
    if (teacher?.role !== "TEACHER" || !teacher.active) {
      throw new ValidationError("Request validation failed", [
        { path: "teacherId", message: "must be an active teacher" },
      ]);
    }
  }
}
