import { ConflictError, ForbiddenError, NotFoundError } from "../lib/errors.js";
import type { Db } from "../lib/prisma.js";
import type { TermStatus } from "../generated/prisma/enums.js";
import type { AuthUser } from "./auth/auth.service.js";

/**
 * Per-resource authorization. Route guards decide what a role may do at all; this decides which
 * courses a person may touch:
 *
 * | role    | view                      | manage (scheme, activities, grades) |
 * |---------|---------------------------|-------------------------------------|
 * | ADMIN   | every course              | every course                        |
 * | TEACHER | courses they teach        | courses they teach                  |
 * | STUDENT | courses they enrolled in  | never (403)                         |
 *
 * A course the caller may not view answers 404, exactly like one that does not exist.
 */
export type CourseNeed = "view" | "manage";

export interface ScopedCourse {
  id: string;
  termId: string;
  teacherId: string;
  termStatus: TermStatus;
  /** The caller's own enrollment, for students. */
  enrollmentId: string | null;
}

export async function courseFor(
  db: Db,
  user: AuthUser,
  courseId: string,
  need: CourseNeed,
): Promise<ScopedCourse> {
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: { id: true, termId: true, teacherId: true, term: { select: { status: true } } },
  });
  const notFound = new NotFoundError("Course not found");
  if (!course) throw notFound;
  const scoped = {
    id: course.id,
    termId: course.termId,
    teacherId: course.teacherId,
    termStatus: course.term.status,
    enrollmentId: null,
  };
  switch (user.role) {
    case "ADMIN":
      return scoped;
    case "TEACHER":
      if (course.teacherId !== user.id) throw notFound;
      return scoped;
    case "STUDENT": {
      const enrollment = await db.enrollment.findUnique({
        where: { courseId_studentId: { courseId, studentId: user.id } },
        select: { id: true },
      });
      if (!enrollment) throw notFound;
      if (need === "manage") throw new ForbiddenError();
      return { ...scoped, enrollmentId: enrollment.id };
    }
  }
}

/** Closed terms are read-only. */
export function assertTermWritable(status: TermStatus): void {
  if (status === "CLOSED") {
    throw new ConflictError("The term is closed and can no longer be changed", "term_closed");
  }
}

/** Grades can be entered only while the term is open. */
export function assertTermOpen(status: TermStatus): void {
  assertTermWritable(status);
  if (status !== "OPEN") {
    throw new ConflictError("Grades can be entered once the term is open", "term_not_open");
  }
}

/**
 * Takes a lock on the term row inside a transaction and returns its current status.
 * Writers that depend on the term staying open take a SHARE lock (they do not block each
 * other); closing a term takes an UPDATE lock, so it waits for in-flight writes and every
 * later write sees the closed status.
 */
export async function lockTerm(
  db: Db,
  termId: string,
  mode: "share" | "update",
): Promise<TermStatus> {
  const rows =
    mode === "share"
      ? await db.$queryRaw<{ status: TermStatus }[]>`
          SELECT status FROM terms WHERE id = ${termId}::uuid FOR SHARE`
      : await db.$queryRaw<{ status: TermStatus }[]>`
          SELECT status FROM terms WHERE id = ${termId}::uuid FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundError("Term not found");
  return row.status;
}
