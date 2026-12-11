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
const release = (activityId: string) =>
  api()
    .post(`/api/v1/courses/${w.courseId}/activities/${activityId}/release`)
    .set(bearer(w.teacher))
    .expect(200);

/** Ana: midterm 40/50 with feedback, homework 6/10; Ben: midterm 20/50, homework 10/10. */
async function gradeEveryone() {
  await saveGrades(ctx.app, w.teacher, w.courseId, [
    {
      activityId: w.activities.midterm,
      enrollmentId: w.enrollments.ana,
      points: 40,
      feedback: "Solid",
      version: 0,
    },
    { activityId: w.activities.homework, enrollmentId: w.enrollments.ana, points: 6, version: 0 },
    { activityId: w.activities.midterm, enrollmentId: w.enrollments.ben, points: 20, version: 0 },
    { activityId: w.activities.homework, enrollmentId: w.enrollments.ben, points: 10, version: 0 },
  ]).expect(200);
}

describe("student progress", () => {
  it("never reveals unreleased grades, not even through the average", async () => {
    await gradeEveryone();
    const before = await api()
      .get(`/api/v1/courses/${w.courseId}/progress`)
      .set(bearer(w.ana))
      .expect(200);
    expect(before.body.current).toBeNull();
    expect(before.body.completion).toEqual({ graded: 0, total: 0 });
    expect(before.body.activities).toEqual([
      expect.objectContaining({
        title: "Midterm exam",
        released: false,
        points: null,
        feedback: null,
      }),
      expect.objectContaining({ title: "Homework 1", released: false, points: null }),
    ]);
    // Drafts are invisible.
    expect(before.body.activities).toHaveLength(2);

    await release(w.activities.midterm);
    const after = await api()
      .get(`/api/v1/courses/${w.courseId}/progress`)
      .set(bearer(w.ana))
      .expect(200);
    // Only the released midterm counts: 40/50 = 80 %, even though homework is graded (60 %).
    expect(after.body.current).toEqual({ percent: 80, scale: 4, passed: true });
    expect(after.body.completion).toEqual({ graded: 1, total: 1 });
    expect(after.body.categories).toEqual([
      { id: w.categories.exams, name: "Exams", weight: 60, percent: 80 },
      { id: w.categories.homework, name: "Homework", weight: 40, percent: null },
    ]);
    expect(after.body.activities[0]).toMatchObject({
      released: true,
      points: 40,
      maxPoints: 50,
      feedback: "Solid",
    });
    expect(after.body.activities[1]).toMatchObject({ released: false, points: null });
    expect(after.body.final).toBeNull();
    expect(after.body.student).toMatchObject({ name: "Ana Student", studentCode: "S-ANA" });
  });

  it("lets staff see any enrollment's student view, but students only their own", async () => {
    await gradeEveryone();
    await release(w.activities.homework);
    const asTeacher = await api()
      .get(`/api/v1/courses/${w.courseId}/progress?enrollmentId=${w.enrollments.ben}`)
      .set(bearer(w.teacher))
      .expect(200);
    expect(asTeacher.body.current.percent).toBe(100);
    const required = await api()
      .get(`/api/v1/courses/${w.courseId}/progress`)
      .set(bearer(w.admin))
      .expect(400);
    expect(required.body.error.details[0].path).toBe("enrollmentId");
    await api()
      .get(
        `/api/v1/courses/${w.courseId}/progress?enrollmentId=00000000-0000-4000-8000-000000000000`,
      )
      .set(bearer(w.admin))
      .expect(404);
    // Ana asking for Ben's enrollment still gets her own progress.
    const own = await api()
      .get(`/api/v1/courses/${w.courseId}/progress?enrollmentId=${w.enrollments.ben}`)
      .set(bearer(w.ana))
      .expect(200);
    expect(own.body.enrollment.id).toBe(w.enrollments.ana);
    await api().get(`/api/v1/courses/${w.courseId}/progress`).set(bearer(w.carla)).expect(404);
    await api()
      .get(`/api/v1/courses/${w.courseId}/progress?enrollmentId=${w.enrollments.ana}`)
      .set(bearer(w.otherTeacher))
      .expect(404);
  });
});

describe("closing a term", () => {
  it("refuses while courses are not ready, listing why", async () => {
    await gradeEveryone();
    await ctx.prisma.gradeCategory.update({
      where: { id: w.categories.homework },
      data: { weight: 3000 },
    });
    const res = await api()
      .post(`/api/v1/terms/${w.termId}/close`)
      .set(bearer(w.admin))
      .expect(409);
    expect(res.body.error).toMatchObject({ code: "term_not_ready" });
    expect(res.body.error.details).toEqual([
      { path: "CS101-A", message: "grading scheme does not add up to 100 %" },
      { path: "CS101-A", message: "2 published activities are not released to students yet" },
    ]);
    const term = await ctx.prisma.term.findUniqueOrThrow({ where: { id: w.termId } });
    expect(term.status).toBe("OPEN");
  });

  it("snapshots final grades, counts missing work as zero and freezes everything", async () => {
    await saveGrades(ctx.app, w.teacher, w.courseId, [
      { activityId: w.activities.midterm, enrollmentId: w.enrollments.ana, points: 45, version: 0 },
      {
        activityId: w.activities.homework,
        enrollmentId: w.enrollments.ana,
        points: 10,
        version: 0,
      },
      { activityId: w.activities.midterm, enrollmentId: w.enrollments.ben, points: 40, version: 0 },
      // Ben never handed in the homework.
    ]).expect(200);
    await release(w.activities.midterm);
    await release(w.activities.homework);
    // A withdrawn student gets no final grade.
    await ctx.prisma.enrollment.create({
      data: {
        courseId: w.courseId,
        studentId: w.carla.id,
        status: "WITHDRAWN",
        withdrawnAt: new Date(),
      },
    });

    const closed = await api()
      .post(`/api/v1/terms/${w.termId}/close`)
      .set(bearer(w.admin))
      .expect(200);
    expect(closed.body).toMatchObject({ term: { status: "CLOSED" }, finalGrades: 2 });
    const finals = await ctx.prisma.finalGrade.findMany({ orderBy: { centiPercent: "desc" } });
    // Ana: 0.6*90 + 0.4*100 = 94 -> 4.7; Ben: 0.6*80 + 0.4*0 = 48 -> 2.4, failed.
    expect(finals.map((f) => [f.enrollmentId, f.centiPercent, f.scaleTenths, f.passed])).toEqual([
      [w.enrollments.ana, 9400, 47, true],
      [w.enrollments.ben, 4800, 24, false],
    ]);

    const ben = await api()
      .get(`/api/v1/courses/${w.courseId}/progress`)
      .set(bearer(w.ben))
      .expect(200);
    expect(ben.body.final).toEqual({ percent: 48, scale: 2.4, passed: false });
    // The current (released) grade ignores the missing homework; the final one does not.
    expect(ben.body.current.percent).toBe(80);

    const late = await saveGrades(ctx.app, w.teacher, w.courseId, [
      {
        activityId: w.activities.homework,
        enrollmentId: w.enrollments.ben,
        points: 10,
        version: 0,
      },
    ]).expect(409);
    expect(late.body.error.code).toBe("term_closed");
    await api()
      .put(`/api/v1/courses/${w.courseId}/categories`)
      .set(bearer(w.teacher))
      .send({ categories: [] })
      .expect(409);
    await api()
      .post(`/api/v1/courses/${w.courseId}/activities/${w.activities.quiz}/publish`)
      .set(bearer(w.teacher))
      .expect(409);

    // Changing the scale later never rewrites closed terms.
    await api()
      .put("/api/v1/settings")
      .set(bearer(w.admin))
      .send({ institutionName: "EduTrack Academy", scaleMax: 10, passingPercent: 40 })
      .expect(200);
    const after = await api()
      .get(`/api/v1/courses/${w.courseId}/progress`)
      .set(bearer(w.ben))
      .expect(200);
    expect(after.body.final).toEqual({ percent: 48, scale: 2.4, passed: false });
  });

  it("waits for in-flight grade writes and rejects the ones that come after", async () => {
    await release(w.activities.midterm);
    await release(w.activities.homework);
    const writes = Array.from({ length: 6 }, (_, i) =>
      saveGrades(
        ctx.app,
        w.teacher,
        w.courseId,
        [
          {
            activityId: i % 2 === 0 ? w.activities.midterm : w.activities.homework,
            enrollmentId: i < 3 ? w.enrollments.ana : w.enrollments.ben,
            points: 5,
            version: 0,
          },
        ],
        "late entry",
      ),
    );
    const close = api().post(`/api/v1/terms/${w.termId}/close`).set(bearer(w.admin));
    const [closed, ...results] = await Promise.all([close, ...writes]);
    expect(closed.status).toBe(200);
    // Every write either landed before the snapshot or was refused because the term closed.
    for (const r of results) expect([200, 409]).toContain(r.status);
    const grades = await ctx.prisma.grade.findMany();
    const finals = await ctx.prisma.finalGrade.findMany();
    const expected = (enrollmentId: string) => {
      const mine = grades.filter((g) => g.enrollmentId === enrollmentId);
      const mid = mine.find((g) => g.activityId === w.activities.midterm)?.points ?? 0;
      const hw = mine.find((g) => g.activityId === w.activities.homework)?.points ?? 0;
      return Math.round(((0.6 * mid) / 5000 + (0.4 * hw) / 1000) * 10_000);
    };
    for (const f of finals) expect(f.centiPercent).toBe(expected(f.enrollmentId));
  });
});

describe("report card", () => {
  it("summarises every term with credits and a credit-weighted average", async () => {
    await saveGrades(ctx.app, w.teacher, w.courseId, [
      { activityId: w.activities.midterm, enrollmentId: w.enrollments.ana, points: 45, version: 0 },
      {
        activityId: w.activities.homework,
        enrollmentId: w.enrollments.ana,
        points: 10,
        version: 0,
      },
    ]).expect(200);
    await release(w.activities.midterm);
    await release(w.activities.homework);
    await api().post(`/api/v1/terms/${w.termId}/close`).set(bearer(w.admin)).expect(200);

    // A second, open term with another course (3 credits) where Ana is at 50 % so far.
    const next = await ctx.prisma.term.create({
      data: {
        name: "2026-2",
        startsOn: new Date("2026-08-01"),
        endsOn: new Date("2026-12-01"),
        status: "OPEN",
      },
    });
    const math = await ctx.prisma.subject.create({
      data: { code: "MA101", name: "Calculus", credits: 3 },
    });
    const course = await ctx.prisma.course.create({
      data: { subjectId: math.id, termId: next.id, teacherId: w.otherTeacher.id, capacity: 10 },
    });
    const enrollment = await ctx.prisma.enrollment.create({
      data: { courseId: course.id, studentId: w.ana.id },
    });
    const category = await ctx.prisma.gradeCategory.create({
      data: { courseId: course.id, name: "All", weight: 10_000 },
    });
    const quiz = await ctx.prisma.activity.create({
      data: {
        courseId: course.id,
        categoryId: category.id,
        title: "Quiz",
        maxPoints: 1000,
        status: "PUBLISHED",
        gradesReleasedAt: new Date(),
      },
    });
    await ctx.prisma.grade.create({
      data: {
        courseId: course.id,
        activityId: quiz.id,
        enrollmentId: enrollment.id,
        points: 500,
        gradedById: w.otherTeacher.id,
      },
    });
    // A withdrawn course does not count.
    const art = await ctx.prisma.subject.create({
      data: { code: "AR101", name: "Art", credits: 2 },
    });
    const artCourse = await ctx.prisma.course.create({
      data: { subjectId: art.id, termId: next.id, teacherId: w.otherTeacher.id, capacity: 10 },
    });
    await ctx.prisma.enrollment.create({
      data: {
        courseId: artCourse.id,
        studentId: w.ana.id,
        status: "WITHDRAWN",
        withdrawnAt: new Date(),
      },
    });

    const card = await api()
      .get(`/api/v1/students/${w.ana.id}/report-card`)
      .set(bearer(w.ana))
      .expect(200);
    expect(card.headers["cache-control"]).toBe("no-store");
    expect(card.body).toMatchObject({
      institution: "EduTrack Academy",
      scale: { max: 5, passingPercent: 60 },
      student: { id: w.ana.id, studentCode: "S-ANA" },
    });
    const [current, past] = card.body.terms;
    expect(current.term).toMatchObject({ name: "2026-2", status: "OPEN" });
    expect(
      current.courses.map((c: { subject: { code: string }; status: string; grade: unknown }) => [
        c.subject.code,
        c.status,
        c.grade,
      ]),
    ).toEqual([
      ["AR101", "WITHDRAWN", null],
      ["MA101", "ACTIVE", { percent: 50, scale: 2.5, passed: false }],
    ]);
    expect(current.summary).toEqual({
      creditsAttempted: 3,
      creditsEarned: 0,
      weightedAverage: 2.5,
    });
    expect(past.term).toMatchObject({ name: "2026-1", status: "CLOSED" });
    expect(past.courses[0]).toMatchObject({
      final: true,
      grade: { percent: 94, scale: 4.7, passed: true },
      teacher: "Tomás Teacher",
    });
    expect(past.summary).toEqual({ creditsAttempted: 4, creditsEarned: 4, weightedAverage: 4.7 });
  });

  it("is private to the student and administrators", async () => {
    await api().get(`/api/v1/students/${w.ana.id}/report-card`).set(bearer(w.admin)).expect(200);
    await api().get(`/api/v1/students/${w.ana.id}/report-card`).set(bearer(w.ben)).expect(404);
    await api().get(`/api/v1/students/${w.ana.id}/report-card`).set(bearer(w.teacher)).expect(403);
    await api()
      .get(`/api/v1/students/${w.teacher.id}/report-card`)
      .set(bearer(w.admin))
      .expect(404);
    const empty = await api()
      .get(`/api/v1/students/${w.carla.id}/report-card`)
      .set(bearer(w.carla))
      .expect(200);
    expect(empty.body.terms).toEqual([]);
  });
});
