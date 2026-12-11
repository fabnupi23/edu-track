import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  bearer,
  createTestContext,
  createWorld,
  saveGrades,
  type TestContext,
  type World,
} from "../support/context.js";

let ctx: TestContext;
let w: World;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
  w = await createWorld(ctx);
});

const api = () => request(ctx.app);

describe("grading scheme", () => {
  const put = (categories: object[], account = w.teacher) =>
    api().put(`/api/v1/courses/${w.courseId}/categories`).set(bearer(account)).send({ categories });

  it("is readable by enrolled students and replaced as a whole by the teacher", async () => {
    const read = await api()
      .get(`/api/v1/courses/${w.courseId}/categories`)
      .set(bearer(w.ana))
      .expect(200);
    expect(read.body).toEqual([
      { id: w.categories.exams, name: "Exams", weight: 60, position: 0, activityCount: 1 },
      { id: w.categories.homework, name: "Homework", weight: 40, position: 1, activityCount: 2 },
    ]);

    // Swap the names of two categories and add a third: renames never collide.
    const res = await put([
      { id: w.categories.exams, name: "Homework", weight: 33.33 },
      { id: w.categories.homework, name: "Exams", weight: 33.33 },
      { name: "Project", weight: 33.34 },
    ]).expect(200);
    expect(res.body.map((c: { name: string; weight: number }) => [c.name, c.weight])).toEqual([
      ["Homework", 33.33],
      ["Exams", 33.33],
      ["Project", 33.34],
    ]);
  });

  it("must add up to exactly 100 % with unique names", async () => {
    const sum = await put([
      { name: "A", weight: 50 },
      { name: "B", weight: 49.99 },
    ]).expect(400);
    expect(sum.body.error.details[0].message).toBe(
      "weights must add up to 100 % (they add up to 99.99 %)",
    );
    const names = await put([
      { name: "A", weight: 50 },
      { name: "a", weight: 50 },
    ]).expect(400);
    expect(names.body.error.details[0].message).toMatch(/unique/);
    await put([{ name: "A", weight: 100.001 }]).expect(400);
    const foreign = await put([
      { id: "00000000-0000-4000-8000-000000000000", name: "A", weight: 100 },
    ]).expect(400);
    expect(foreign.body.error.details[0].path).toBe("categories.0.id");
  });

  it("keeps categories that still hold activities", async () => {
    const res = await put([{ id: w.categories.exams, name: "Exams", weight: 100 }]).expect(409);
    expect(res.body.error).toMatchObject({ code: "category_in_use" });
    expect(res.body.error.message).toMatch(/"Homework"/);
  });

  it("is managed only by the course's teacher or an administrator", async () => {
    const scheme = [
      { id: w.categories.exams, name: "Exams", weight: 50 },
      { id: w.categories.homework, name: "Homework", weight: 50 },
    ];
    await put(scheme, w.ana).expect(403);
    await put(scheme, w.otherTeacher).expect(404);
    await put(scheme, w.admin).expect(200);
  });
});

describe("activities", () => {
  const base = () => `/api/v1/courses/${w.courseId}/activities`;

  it("are listed with grading counts for staff, and only published ones for students", async () => {
    const staff = await api().get(base()).set(bearer(w.teacher)).expect(200);
    expect(staff.body.map((a: { title: string }) => a.title)).toEqual([
      "Midterm exam",
      "Homework 1",
      "Quiz (draft)",
    ]);
    expect(staff.body[0]).toMatchObject({ maxPoints: 50, status: "PUBLISHED", gradedCount: 0 });
    const student = await api().get(base()).set(bearer(w.ana)).expect(200);
    expect(student.body.map((a: { title: string }) => a.title)).toEqual([
      "Midterm exam",
      "Homework 1",
    ]);
    expect(student.body[0]).not.toHaveProperty("gradedCount");
  });

  it("are created, edited and deleted while they have no grades", async () => {
    const created = await api()
      .post(base())
      .set(bearer(w.teacher))
      .send({
        categoryId: w.categories.exams,
        title: "Final exam",
        description: "Chapters 1-9",
        dueAt: "2026-06-10T14:00:00-05:00",
        maxPoints: 47.5,
      })
      .expect(201);
    expect(created.body).toMatchObject({
      status: "DRAFT",
      maxPoints: 47.5,
      dueAt: "2026-06-10T19:00:00.000Z",
      gradesReleasedAt: null,
    });
    const id = created.body.id as string;
    const edited = await api()
      .patch(`${base()}/${id}`)
      .set(bearer(w.teacher))
      .send({
        title: "Final",
        maxPoints: 60,
        dueAt: null,
        description: null,
        categoryId: w.categories.homework,
      })
      .expect(200);
    expect(edited.body).toMatchObject({
      title: "Final",
      maxPoints: 60,
      dueAt: null,
      categoryId: w.categories.homework,
    });
    await api().delete(`${base()}/${id}`).set(bearer(w.teacher)).expect(204);
    await api().delete(`${base()}/${id}`).set(bearer(w.teacher)).expect(404);
  });

  it("validate their category, points and fields", async () => {
    const otherCourse = await ctx.prisma.course.create({
      data: {
        subjectId: w.subjectId,
        termId: w.termId,
        teacherId: w.teacher.id,
        section: "B",
        capacity: 5,
      },
    });
    const foreignCategory = await ctx.prisma.gradeCategory.create({
      data: { courseId: otherCourse.id, name: "Other", weight: 10_000 },
    });
    const wrongCategory = await api()
      .post(base())
      .set(bearer(w.teacher))
      .send({ categoryId: foreignCategory.id, title: "X", maxPoints: 10 })
      .expect(400);
    expect(wrongCategory.body.error.details[0]).toEqual({
      path: "categoryId",
      message: "is not a category of this course",
    });
    await api()
      .patch(`${base()}/${w.activities.quiz}`)
      .set(bearer(w.teacher))
      .send({ categoryId: foreignCategory.id })
      .expect(400);
    const bad = await api()
      .post(base())
      .set(bearer(w.teacher))
      .send({ categoryId: w.categories.exams, title: "", maxPoints: 0, dueAt: "tomorrow" })
      .expect(400);
    expect(bad.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual([
      "dueAt",
      "maxPoints",
      "title",
    ]);
    await api()
      .post(base())
      .set(bearer(w.teacher))
      .send({ categoryId: w.categories.exams, title: "X", maxPoints: 10.005 })
      .expect(400);
    await api().patch(`${base()}/${w.activities.quiz}`).set(bearer(w.teacher)).send({}).expect(400);
  });

  it("follow draft -> published -> released, and freeze once graded", async () => {
    const quiz = `${base()}/${w.activities.quiz}`;
    await api().post(`${quiz}/release`).set(bearer(w.teacher)).expect(409);
    await api().post(`${quiz}/unpublish`).set(bearer(w.teacher)).expect(409);
    const published = await api().post(`${quiz}/publish`).set(bearer(w.teacher)).expect(200);
    expect(published.body.status).toBe("PUBLISHED");
    await api().post(`${quiz}/publish`).set(bearer(w.teacher)).expect(409);

    await saveGrades(ctx.app, w.teacher, w.courseId, [
      { activityId: w.activities.quiz, enrollmentId: w.enrollments.ana, points: 8, version: 0 },
    ]).expect(200);
    const unpublish = await api().post(`${quiz}/unpublish`).set(bearer(w.teacher)).expect(409);
    expect(unpublish.body.error.code).toBe("activity_graded");
    const resize = await api()
      .patch(quiz)
      .set(bearer(w.teacher))
      .send({ maxPoints: 20 })
      .expect(409);
    expect(resize.body.error.code).toBe("activity_graded");
    // Same maximum, or other fields, are fine.
    await api()
      .patch(quiz)
      .set(bearer(w.teacher))
      .send({ maxPoints: 10, title: "Quiz 1" })
      .expect(200);
    await api().delete(quiz).set(bearer(w.teacher)).expect(409);

    const released = await api().post(`${quiz}/release`).set(bearer(w.teacher)).expect(200);
    expect(released.body.gradesReleasedAt).not.toBeNull();
    await api().post(`${quiz}/release`).set(bearer(w.teacher)).expect(409);

    const listed = await api().get(base()).set(bearer(w.teacher));
    expect(listed.body.find((a: { id: string }) => a.id === w.activities.quiz).gradedCount).toBe(1);
  });

  it("can be unpublished while ungraded", async () => {
    const res = await api()
      .post(`${base()}/${w.activities.homework}/unpublish`)
      .set(bearer(w.teacher))
      .expect(200);
    expect(res.body.status).toBe("DRAFT");
  });

  it("are managed only by the course's teacher or an administrator", async () => {
    const body = { categoryId: w.categories.exams, title: "X", maxPoints: 10 };
    await api().post(base()).set(bearer(w.ana)).send(body).expect(403);
    await api().post(base()).set(bearer(w.otherTeacher)).send(body).expect(404);
    await api().post(base()).set(bearer(w.admin)).send(body).expect(201);
    await api().post(`${base()}/${w.activities.quiz}/publish`).set(bearer(w.ana)).expect(403);
    await api()
      .post(`/api/v1/courses/${w.courseId}/activities/00000000-0000-4000-8000-000000000000/publish`)
      .set(bearer(w.teacher))
      .expect(404);
  });
});

describe("gradebook", () => {
  const midterm = (
    enrollmentId: string,
    points: number | null,
    version: number,
    extra: object = {},
  ) => ({
    activityId: w.activities.midterm,
    enrollmentId,
    points,
    version,
    ...extra,
  });

  it("saves new grades and reports each student's current and projected grade", async () => {
    const saved = await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ana, 40, 0, { feedback: "Good work" }),
      midterm(w.enrollments.ben, 25.5, 0),
      { activityId: w.activities.homework, enrollmentId: w.enrollments.ana, points: 9, version: 0 },
    ]).expect(200);
    expect(saved.body.saved).toHaveLength(3);
    expect(saved.body.saved[0]).toMatchObject({
      points: 40,
      excused: false,
      feedback: "Good work",
      version: 1,
    });

    const book = await api()
      .get(`/api/v1/courses/${w.courseId}/gradebook`)
      .set(bearer(w.teacher))
      .expect(200);
    expect(book.body.termStatus).toBe("OPEN");
    expect(book.body.categories).toEqual([
      { id: w.categories.exams, name: "Exams", weight: 60 },
      { id: w.categories.homework, name: "Homework", weight: 40 },
    ]);
    // Drafts are not part of the gradebook.
    expect(book.body.activities.map((a: { title: string }) => a.title)).toEqual([
      "Midterm exam",
      "Homework 1",
    ]);
    expect(book.body.cells).toHaveLength(3);
    const [ana, ben] = book.body.students;
    // Ana: exams 40/50 = 80 %, homework 9/10 = 90 % -> 0.6*80 + 0.4*90 = 84.
    expect(ana).toMatchObject({
      student: { name: "Ana Student" },
      current: 84,
      projected: 84,
      currentScale: 4.2,
      passing: true,
    });
    // Ben: exams 51 % only (renormalised) -> current 51; projected 0.6*51 + 0.4*0 = 30.6.
    expect(ben).toMatchObject({ current: 51, projected: 30.6, currentScale: 2.6, passing: false });
  });

  it("updates with the expected version, audits score changes and skips no-ops", async () => {
    await saveGrades(ctx.app, w.teacher, w.courseId, [midterm(w.enrollments.ana, 30, 0)]).expect(
      200,
    );
    const updated = await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ana, 35, 1),
    ]).expect(200);
    expect(updated.body.saved[0]).toMatchObject({ points: 35, version: 2 });
    // Same values again: nothing written, nothing audited.
    const noop = await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ana, 35, 2),
    ]).expect(200);
    expect(noop.body.saved).toEqual([]);
    // Feedback-only edits bump the version but are not score changes.
    await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ana, 35, 2, { feedback: "Check question 4" }),
    ]).expect(200);
    // Clearing a grade, then excusing the work.
    await saveGrades(ctx.app, w.teacher, w.courseId, [midterm(w.enrollments.ana, null, 3)]).expect(
      200,
    );
    await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ana, null, 4, { excused: true }),
    ]).expect(200);

    const history = await api()
      .get(`/api/v1/courses/${w.courseId}/grade-history?enrollmentId=${w.enrollments.ana}`)
      .set(bearer(w.teacher))
      .expect(200);
    expect(
      history.body.map(
        (h: { oldPoints: number | null; newPoints: number | null; newExcused: boolean }) => [
          h.oldPoints,
          h.newPoints,
          h.newExcused,
        ],
      ),
    ).toEqual([
      [null, null, true],
      [35, null, false],
      [30, 35, false],
      [null, 30, false],
    ]);
    expect(history.body[0]).toMatchObject({
      activityTitle: "Midterm exam",
      studentName: "Ana Student",
      changedBy: { id: w.teacher.id, name: "Tomás Teacher" },
      oldExcused: false,
    });
    expect(history.body[3].oldExcused).toBeNull();
  });

  it("rejects the whole batch when any cell is stale, returning the current values", async () => {
    await saveGrades(ctx.app, w.teacher, w.courseId, [midterm(w.enrollments.ana, 30, 0)]).expect(
      200,
    );
    // Someone else (an administrator) changes Ana's grade meanwhile.
    await saveGrades(ctx.app, w.admin, w.courseId, [midterm(w.enrollments.ana, 32, 1)]).expect(200);

    const res = await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ben, 45, 0),
      midterm(w.enrollments.ana, 31, 1),
    ]).expect(409);
    expect(res.body.error).toMatchObject({ code: "version_conflict" });
    expect(res.body.error.data.conflicts).toEqual([
      {
        activityId: w.activities.midterm,
        enrollmentId: w.enrollments.ana,
        current: expect.objectContaining({ points: 32, version: 2 }),
      },
    ]);
    // Atomic: Ben's valid change was rolled back too.
    expect(await ctx.prisma.grade.count({ where: { enrollmentId: w.enrollments.ben } })).toBe(0);

    // A client that thinks a cell is new when it is not is also stale.
    const ghost = await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ana, 10, 0),
    ]).expect(409);
    expect(ghost.body.error.data.conflicts[0].current.points).toBe(32);
    // ...and so is one that claims a version for a cell that has no grade.
    const missing = await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ben, 10, 3),
    ]).expect(409);
    expect(missing.body.error.data.conflicts[0].current).toBeNull();
  });

  it("lets exactly one of two concurrent writers of the same cell win", async () => {
    await saveGrades(ctx.app, w.teacher, w.courseId, [midterm(w.enrollments.ana, 20, 0)]).expect(
      200,
    );
    const results = await Promise.all(
      [21, 22, 23, 24].map((points) =>
        saveGrades(ctx.app, w.teacher, w.courseId, [midterm(w.enrollments.ana, points, 1)]),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    const grade = await ctx.prisma.grade.findFirstOrThrow({
      where: { enrollmentId: w.enrollments.ana },
    });
    expect(grade.version).toBe(2);
    expect(await ctx.prisma.gradeAudit.count()).toBe(2);

    // Same for the first grade of an empty cell.
    const firsts = await Promise.all(
      [5, 6, 7].map((points) =>
        saveGrades(ctx.app, w.teacher, w.courseId, [midterm(w.enrollments.ben, points, 0)]),
      ),
    );
    expect(firsts.map((r) => r.status).sort()).toEqual([200, 409, 409]);
  });

  it("validates every cell before writing anything", async () => {
    const otherCourse = await ctx.prisma.course.create({
      data: {
        subjectId: w.subjectId,
        termId: w.termId,
        teacherId: w.teacher.id,
        section: "B",
        capacity: 5,
      },
    });
    const foreignEnrollment = await ctx.prisma.enrollment.create({
      data: { courseId: otherCourse.id, studentId: w.carla.id },
    });
    await ctx.prisma.enrollment.update({
      where: { id: w.enrollments.ben },
      data: { status: "WITHDRAWN", withdrawnAt: new Date() },
    });
    const res = await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ana, 50.01, 0),
      { activityId: w.activities.quiz, enrollmentId: w.enrollments.ana, points: 1, version: 0 },
      midterm(foreignEnrollment.id, 1, 0),
      midterm(w.enrollments.ben, 1, 0),
      {
        activityId: "00000000-0000-4000-8000-000000000000",
        enrollmentId: w.enrollments.ana,
        points: 1,
        version: 0,
      },
    ]).expect(400);
    expect(res.body.error.details).toEqual([
      { path: "changes.0.points", message: "must be at most 50" },
      { path: "changes.1.activityId", message: "is not published" },
      { path: "changes.2.enrollmentId", message: "is not an enrollment of this course" },
      { path: "changes.3.enrollmentId", message: "belongs to a withdrawn student" },
      { path: "changes.4.activityId", message: "is not an activity of this course" },
    ]);
    expect(await ctx.prisma.grade.count()).toBe(0);

    const shape = await api()
      .put(`/api/v1/courses/${w.courseId}/gradebook`)
      .set(bearer(w.teacher))
      .send({
        changes: [
          midterm(w.enrollments.ana, 1, 0, { excused: true }),
          midterm(w.enrollments.ana, 2.555, 0),
          midterm(w.enrollments.ana, -1, 0),
        ],
      })
      .expect(400);
    expect(shape.body.error.details.map((d: { path: string }) => d.path)).toEqual([
      "changes.1.points",
      "changes.2.points",
      "changes.0.points",
      "changes.1",
      "changes.2",
    ]);
    await api()
      .put(`/api/v1/courses/${w.courseId}/gradebook`)
      .set(bearer(w.teacher))
      .send({ changes: [] })
      .expect(400);
  });

  it("requires a reason to change grades students can already see", async () => {
    await saveGrades(ctx.app, w.teacher, w.courseId, [midterm(w.enrollments.ana, 30, 0)]).expect(
      200,
    );
    await api()
      .post(`/api/v1/courses/${w.courseId}/activities/${w.activities.midterm}/release`)
      .set(bearer(w.teacher))
      .expect(200);
    const res = await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ana, 35, 1),
    ]).expect(400);
    expect(res.body.error.details[0].path).toBe("reason");
    // Feedback alone may change without a reason.
    await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ana, 30, 1, { feedback: "See me" }),
    ]).expect(200);
    await saveGrades(
      ctx.app,
      w.teacher,
      w.courseId,
      [midterm(w.enrollments.ana, 35, 2)],
      "Re-marked question 3",
    ).expect(200);
    const [latest] = (
      await api().get(`/api/v1/courses/${w.courseId}/grade-history`).set(bearer(w.teacher))
    ).body;
    expect(latest).toMatchObject({ oldPoints: 30, newPoints: 35, reason: "Re-marked question 3" });
  });

  it("keeps the history append-only at the database level", async () => {
    await saveGrades(ctx.app, w.teacher, w.courseId, [midterm(w.enrollments.ana, 30, 0)]).expect(
      200,
    );
    await expect(
      ctx.prisma.$executeRawUnsafe("UPDATE grade_audit SET new_points = 5000"),
    ).rejects.toThrow(/append-only/);
    await expect(ctx.prisma.$executeRawUnsafe("DELETE FROM grade_audit")).rejects.toThrow(
      /append-only/,
    );
    expect(await ctx.prisma.gradeAudit.count()).toBe(1);
  });

  it("enforces same-course integrity in the database itself", async () => {
    const otherCourse = await ctx.prisma.course.create({
      data: {
        subjectId: w.subjectId,
        termId: w.termId,
        teacherId: w.teacher.id,
        section: "B",
        capacity: 5,
      },
    });
    const foreign = await ctx.prisma.enrollment.create({
      data: { courseId: otherCourse.id, studentId: w.carla.id },
    });
    // A grade joining this course's activity to another course's enrollment cannot exist.
    await expect(
      ctx.prisma.grade.create({
        data: {
          courseId: w.courseId,
          activityId: w.activities.midterm,
          enrollmentId: foreign.id,
          points: 100,
          gradedById: w.teacher.id,
        },
      }),
    ).rejects.toThrow();
    await expect(
      ctx.prisma.grade.create({
        data: {
          courseId: w.courseId,
          activityId: w.activities.midterm,
          enrollmentId: w.enrollments.ana,
          points: 100,
          excused: true,
          gradedById: w.teacher.id,
        },
      }),
    ).rejects.toThrow();
  });

  it("accepts grades only while the term is open", async () => {
    await ctx.prisma.term.update({ where: { id: w.termId }, data: { status: "DRAFT" } });
    const draft = await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ana, 1, 0),
    ]).expect(409);
    expect(draft.body.error.code).toBe("term_not_open");
    await ctx.prisma.term.update({
      where: { id: w.termId },
      data: { status: "CLOSED", closedAt: new Date() },
    });
    const closed = await saveGrades(ctx.app, w.teacher, w.courseId, [
      midterm(w.enrollments.ana, 1, 0),
    ]).expect(409);
    expect(closed.body.error.code).toBe("term_closed");
  });

  it("is only for the course's teacher and administrators", async () => {
    await api().get(`/api/v1/courses/${w.courseId}/gradebook`).set(bearer(w.ana)).expect(403);
    await api()
      .get(`/api/v1/courses/${w.courseId}/gradebook`)
      .set(bearer(w.otherTeacher))
      .expect(404);
    await api().get(`/api/v1/courses/${w.courseId}/gradebook`).set(bearer(w.admin)).expect(200);
    await saveGrades(ctx.app, w.ana, w.courseId, [midterm(w.enrollments.ana, 50, 0)]).expect(403);
    await api().get(`/api/v1/courses/${w.courseId}/grade-history`).set(bearer(w.ben)).expect(403);
  });
});
