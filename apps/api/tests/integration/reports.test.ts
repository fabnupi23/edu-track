import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  bearer,
  createAccount,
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

async function grade(points: {
  ana?: [number | null, number | null];
  ben?: [number | null, number | null];
}) {
  const changes = [];
  for (const who of ["ana", "ben"] as const) {
    const pair = points[who];
    if (!pair) continue;
    const [mid, hw] = pair;
    if (mid !== null) {
      changes.push({
        activityId: w.activities.midterm,
        enrollmentId: w.enrollments[who],
        points: mid,
        version: 0,
      });
    }
    if (hw !== null) {
      changes.push({
        activityId: w.activities.homework,
        enrollmentId: w.enrollments[who],
        points: hw,
        version: 0,
      });
    }
  }
  await saveGrades(ctx.app, w.teacher, w.courseId, changes).expect(200);
}

describe("course report", () => {
  it("summarises current grades, the distribution, at-risk students and each activity", async () => {
    // Ana: 0.6*90 + 0.4*70 = 82. Ben: 0.6*30 + 0.4*50 = 38 (at risk: all weight graded).
    await grade({ ana: [45, 7], ben: [15, 5] });
    const res = await api()
      .get(`/api/v1/courses/${w.courseId}/report`)
      .set(bearer(w.teacher))
      .expect(200);
    expect(res.body).toMatchObject({
      students: 2,
      passingPercent: 60,
      summary: { count: 2, mean: 60, median: 60, min: 38, max: 82 },
      passing: 1,
      failing: 1,
      ungraded: 0,
      atRisk: [
        { enrollmentId: w.enrollments.ben, name: "Ben Student", current: 38, gradedWeight: 100 },
      ],
    });
    expect(res.body.distribution.map((b: { count: number }) => b.count)).toEqual([
      0, 0, 0, 1, 0, 0, 0, 0, 1, 0,
    ]);
    expect(res.body.activities).toEqual([
      {
        id: w.activities.midterm,
        title: "Midterm exam",
        maxPoints: 50,
        released: false,
        graded: 2,
        summary: { count: 2, mean: 60, median: 60, min: 30, max: 90 },
      },
      expect.objectContaining({
        title: "Homework 1",
        graded: 2,
        summary: expect.objectContaining({ mean: 60 }),
      }),
    ]);
  });

  it("does not flag students as at risk on too little evidence", async () => {
    // Homework weighs 20 % here, below the 30 % of the scheme needed before flagging anyone.
    await ctx.prisma.gradeCategory.update({
      where: { id: w.categories.exams },
      data: { weight: 8000 },
    });
    await ctx.prisma.gradeCategory.update({
      where: { id: w.categories.homework },
      data: { weight: 2000 },
    });
    await grade({ ben: [null, 2] });
    const res = await api()
      .get(`/api/v1/courses/${w.courseId}/report`)
      .set(bearer(w.admin))
      .expect(200);
    expect(res.body).toMatchObject({ failing: 1, ungraded: 1, atRisk: [] });
    // At 40 % of the scheme the same 20 % is enough evidence.
    await ctx.prisma.gradeCategory.update({
      where: { id: w.categories.exams },
      data: { weight: 6000 },
    });
    await ctx.prisma.gradeCategory.update({
      where: { id: w.categories.homework },
      data: { weight: 4000 },
    });
    const flagged = await api()
      .get(`/api/v1/courses/${w.courseId}/report`)
      .set(bearer(w.admin))
      .expect(200);
    expect(flagged.body.atRisk).toEqual([
      { enrollmentId: w.enrollments.ben, name: "Ben Student", current: 20, gradedWeight: 40 },
    ]);
  });

  it("is for staff of the course", async () => {
    await api().get(`/api/v1/courses/${w.courseId}/report`).set(bearer(w.ana)).expect(403);
    await api().get(`/api/v1/courses/${w.courseId}/report`).set(bearer(w.otherTeacher)).expect(404);
  });
});

describe("gradebook CSV", () => {
  it("exports one row per student with formula injection neutralised", async () => {
    await ctx.prisma.user.update({
      where: { id: w.ben.id },
      data: { name: '=HYPERLINK("http://x","Ben")' },
    });
    await grade({ ana: [42.5, null] });
    await saveGrades(ctx.app, w.teacher, w.courseId, [
      {
        activityId: w.activities.homework,
        enrollmentId: w.enrollments.ana,
        points: null,
        excused: true,
        version: 0,
      },
    ]).expect(200);
    const res = await api()
      .get(`/api/v1/courses/${w.courseId}/gradebook.csv`)
      .set(bearer(w.teacher))
      .expect(200);
    expect(res.headers["content-type"]).toMatch(/^text\/csv; charset=utf-8/);
    expect(res.headers["content-disposition"]).toBe(
      'attachment; filename="gradebook-CS101-A-2026-1.csv"',
    );
    const text = res.text.replace(/^\uFEFF/, "");
    const lines = text.trimEnd().split("\r\n");
    expect(lines[0]).toBe(
      '"Student code","Student","Status","Midterm exam (/50)","Homework 1 (/10)","Current %","Projected %","Scale (0-5)"',
    );
    // Rows are sorted by name, but where "=" sorts depends on the database collation
    // (Windows vs glibc), so find each row by its student code.
    const rows = lines.slice(1);
    expect(rows).toHaveLength(2);
    // No grades yet: no current grade, but a projected 0 (all missing work scores zero).
    expect(rows.find((l) => l.startsWith('"S-BEN"'))).toBe(
      '"S-BEN","\'=HYPERLINK(""http://x"",""Ben"")","ACTIVE",,,,0,',
    );
    expect(rows.find((l) => l.startsWith('"S-ANA"'))).toBe(
      '"S-ANA","Ana Student","ACTIVE",42.5,"EX",85,85,4.3',
    );
    expect(res.text.startsWith("\uFEFF")).toBe(true);
  });

  it("is for staff of the course", async () => {
    await api().get(`/api/v1/courses/${w.courseId}/gradebook.csv`).set(bearer(w.ben)).expect(403);
  });
});

describe("dashboards", () => {
  it("give administrators counts, fill rates and last term's pass rates", async () => {
    await createAccount(ctx, "TEACHER", { active: false });
    await ctx.services.users.create({
      email: "p@test.edu",
      name: "Pending",
      role: "STUDENT",
      studentCode: "P-1",
      department: null,
    });
    // A closed term with final grades: one pass, one fail.
    const old = await ctx.prisma.term.create({
      data: {
        name: "2025-2",
        startsOn: new Date("2025-08-01"),
        endsOn: new Date("2025-12-01"),
        status: "CLOSED",
        closedAt: new Date("2025-12-10"),
      },
    });
    const oldCourse = await ctx.prisma.course.create({
      data: { subjectId: w.subjectId, termId: old.id, teacherId: w.teacher.id, capacity: 10 },
    });
    for (const [student, passed] of [
      [w.ana, true],
      [w.ben, false],
    ] as const) {
      const e = await ctx.prisma.enrollment.create({
        data: { courseId: oldCourse.id, studentId: student.id },
      });
      await ctx.prisma.finalGrade.create({
        data: {
          enrollmentId: e.id,
          centiPercent: passed ? 8000 : 4000,
          scaleTenths: passed ? 40 : 20,
          passed,
        },
      });
    }
    const res = await api().get("/api/v1/dashboard").set(bearer(w.admin)).expect(200);
    expect(res.body).toMatchObject({
      role: "ADMIN",
      counts: { students: 4, teachers: 2, pendingAccounts: 1, openCourses: 1 },
      fill: [
        {
          courseId: w.courseId,
          label: "CS101-A Introduction to Programming",
          enrolled: 2,
          capacity: 30,
        },
      ],
      passRates: { term: "2025-2", subjects: [{ code: "CS101", passed: 1, total: 2 }] },
    });
    expect(
      res.body.terms.map((t: { name: string; enrollments: number }) => [t.name, t.enrollments]),
    ).toEqual([
      ["2026-1", 2],
      ["2025-2", 2],
    ]);
  });

  it("show teachers what needs grading, who is at risk and what is due soon", async () => {
    // The midterm (due 2026-02-20) is past due at NOW (2026-03-02); homework is due 2026-03-05.
    await grade({ ana: [45, null], ben: [10, null] });
    const res = await api().get("/api/v1/dashboard").set(bearer(w.teacher)).expect(200);
    expect(res.body).toMatchObject({
      role: "TEACHER",
      courses: [
        { courseId: w.courseId, students: 2, ungraded: 0, average: 55, termStatus: "OPEN" },
      ],
      atRisk: [{ courseId: w.courseId, name: "Ben Student", current: 20 }],
      upcoming: [
        {
          activityId: w.activities.homework,
          title: "Homework 1",
          dueAt: "2026-03-05T23:59:00.000Z",
        },
      ],
    });
    // Clearing a past-due grade makes it count as ungraded.
    await saveGrades(ctx.app, w.teacher, w.courseId, [
      {
        activityId: w.activities.midterm,
        enrollmentId: w.enrollments.ben,
        points: null,
        version: 1,
      },
    ]).expect(200);
    const after = await api().get("/api/v1/dashboard").set(bearer(w.teacher)).expect(200);
    expect(after.body.courses[0].ungraded).toBe(1);
    const other = await api().get("/api/v1/dashboard").set(bearer(w.otherTeacher)).expect(200);
    expect(other.body).toEqual({ role: "TEACHER", courses: [], atRisk: [], upcoming: [] });
  });

  it("show students their released progress, upcoming work and recent grades", async () => {
    await grade({ ana: [40, null] });
    await api()
      .post(`/api/v1/courses/${w.courseId}/activities/${w.activities.midterm}/release`)
      .set(bearer(w.teacher))
      .expect(200);
    const res = await api().get("/api/v1/dashboard").set(bearer(w.ana)).expect(200);
    expect(res.body).toMatchObject({
      role: "STUDENT",
      courses: [
        {
          courseId: w.courseId,
          current: { percent: 80, scale: 4, passed: true },
          final: null,
          completion: { graded: 1, total: 1 },
        },
      ],
      upcoming: [{ title: "Homework 1" }],
      recent: [{ title: "Midterm exam", points: 40, maxPoints: 50, excused: false }],
    });
    const ben = await api().get("/api/v1/dashboard").set(bearer(w.ben)).expect(200);
    expect(ben.body.courses[0].current).toBeNull();
    expect(ben.body.recent).toEqual([]);
  });
});
