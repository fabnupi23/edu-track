import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  bearer,
  createAccount,
  createTestContext,
  createWorld,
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

describe("courses", () => {
  it("are created by administrators for an active teacher", async () => {
    const res = await api()
      .post("/api/v1/courses")
      .set(bearer(w.admin))
      .send({
        subjectId: w.subjectId,
        termId: w.termId,
        teacherId: w.otherTeacher.id,
        section: "b",
        capacity: 2,
      })
      .expect(201);
    expect(res.body).toMatchObject({
      section: "B",
      capacity: 2,
      enrolledCount: 0,
      subject: { code: "CS101", credits: 4 },
      term: { name: "2026-1", status: "OPEN" },
      teacher: { id: w.otherTeacher.id, name: "Olga Other" },
    });
    const duplicate = await api()
      .post("/api/v1/courses")
      .set(bearer(w.admin))
      .send({
        subjectId: w.subjectId,
        termId: w.termId,
        teacherId: w.teacher.id,
        section: "B",
        capacity: 5,
      })
      .expect(409);
    expect(duplicate.body.error.message).toMatch(/section/);
    const notTeacher = await api()
      .post("/api/v1/courses")
      .set(bearer(w.admin))
      .send({
        subjectId: w.subjectId,
        termId: w.termId,
        teacherId: w.ana.id,
        section: "C",
        capacity: 5,
      })
      .expect(400);
    expect(notTeacher.body.error.details[0]).toEqual({
      path: "teacherId",
      message: "must be an active teacher",
    });
    const unknown = await api()
      .post("/api/v1/courses")
      .set(bearer(w.admin))
      .send({
        subjectId: "00000000-0000-4000-8000-000000000000",
        termId: "00000000-0000-4000-8000-000000000000",
        teacherId: w.teacher.id,
        capacity: 5,
      })
      .expect(400);
    expect(unknown.body.error.details.map((d: { path: string }) => d.path)).toEqual([
      "termId",
      "subjectId",
    ]);
    await api()
      .post("/api/v1/courses")
      .set(bearer(w.teacher))
      .send({ subjectId: w.subjectId, termId: w.termId, teacherId: w.teacher.id, capacity: 5 })
      .expect(403);
  });

  it("are listed according to who asks", async () => {
    const ids = async (account: typeof w.admin, query = ""): Promise<string[]> => {
      const res = await api().get(`/api/v1/courses${query}`).set(bearer(account)).expect(200);
      return (res.body as { id: string }[]).map((c) => c.id);
    };
    expect(await ids(w.admin)).toEqual([w.courseId]);
    expect(await ids(w.teacher)).toEqual([w.courseId]);
    expect(await ids(w.otherTeacher)).toEqual([]);
    expect(await ids(w.ana)).toEqual([w.courseId]);
    expect(await ids(w.carla)).toEqual([]);
    expect(await ids(w.admin, "?termId=00000000-0000-4000-8000-000000000000")).toEqual([]);

    const forAna = await api().get(`/api/v1/courses/${w.courseId}`).set(bearer(w.ana)).expect(200);
    expect(forAna.body).toMatchObject({ enrolledCount: 2, enrollmentStatus: "ACTIVE" });
    const forTeacher = await api()
      .get(`/api/v1/courses/${w.courseId}`)
      .set(bearer(w.teacher))
      .expect(200);
    expect(forTeacher.body).not.toHaveProperty("enrollmentStatus");
    // Not your course: indistinguishable from a course that does not exist.
    await api().get(`/api/v1/courses/${w.courseId}`).set(bearer(w.otherTeacher)).expect(404);
    await api().get(`/api/v1/courses/${w.courseId}`).set(bearer(w.carla)).expect(404);
  });

  it("are updated with capacity and teacher checks", async () => {
    const moved = await api()
      .patch(`/api/v1/courses/${w.courseId}`)
      .set(bearer(w.admin))
      .send({ teacherId: w.otherTeacher.id, capacity: 2 })
      .expect(200);
    expect(moved.body).toMatchObject({ capacity: 2, teacher: { id: w.otherTeacher.id } });
    const tooSmall = await api()
      .patch(`/api/v1/courses/${w.courseId}`)
      .set(bearer(w.admin))
      .send({ capacity: 1 })
      .expect(409);
    expect(tooSmall.body.error.message).toMatch(/2 students/);
    await api()
      .patch(`/api/v1/courses/${w.courseId}`)
      .set(bearer(w.admin))
      .send({ teacherId: w.ana.id })
      .expect(400);
    await api().patch(`/api/v1/courses/${w.courseId}`).set(bearer(w.admin)).send({}).expect(400);
    const other = await ctx.prisma.course.create({
      data: {
        subjectId: w.subjectId,
        termId: w.termId,
        teacherId: w.teacher.id,
        section: "B",
        capacity: 5,
      },
    });
    await api()
      .patch(`/api/v1/courses/${other.id}`)
      .set(bearer(w.admin))
      .send({ section: "A" })
      .expect(409);
  });

  it("can be deleted only in a draft term and without students", async () => {
    await api().delete(`/api/v1/courses/${w.courseId}`).set(bearer(w.admin)).expect(409);
    const draft = await ctx.prisma.term.create({
      data: { name: "Next", startsOn: new Date("2026-08-01"), endsOn: new Date("2026-12-01") },
    });
    const course = await ctx.prisma.course.create({
      data: { subjectId: w.subjectId, termId: draft.id, teacherId: w.teacher.id, capacity: 5 },
    });
    await api().delete(`/api/v1/courses/${course.id}`).set(bearer(w.admin)).expect(204);
    await api().delete(`/api/v1/courses/${course.id}`).set(bearer(w.admin)).expect(404);
  });
});

describe("enrollments", () => {
  const enroll = (courseId: string, studentId: string) =>
    api().post(`/api/v1/courses/${courseId}/enrollments`).set(bearer(w.admin)).send({ studentId });

  it("are visible to the course's teacher and managed by administrators", async () => {
    const roster = await api()
      .get(`/api/v1/courses/${w.courseId}/enrollments`)
      .set(bearer(w.teacher))
      .expect(200);
    expect(roster.body.map((e: { student: { name: string } }) => e.student.name)).toEqual([
      "Ana Student",
      "Ben Student",
    ]);
    expect(roster.body[0].student).toMatchObject({ studentCode: "S-ANA" });
    await api().get(`/api/v1/courses/${w.courseId}/enrollments`).set(bearer(w.ana)).expect(403);
    await api()
      .get(`/api/v1/courses/${w.courseId}/enrollments`)
      .set(bearer(w.otherTeacher))
      .expect(404);
    await api()
      .post(`/api/v1/courses/${w.courseId}/enrollments`)
      .set(bearer(w.teacher))
      .send({ studentId: w.carla.id })
      .expect(403);
  });

  it("enroll active students once, and re-enroll after a withdrawal", async () => {
    const created = await enroll(w.courseId, w.carla.id).expect(201);
    expect(created.body).toMatchObject({ status: "ACTIVE", student: { id: w.carla.id } });
    const again = await enroll(w.courseId, w.carla.id).expect(409);
    expect(again.body.error.code).toBe("already_enrolled");
    await enroll(w.courseId, w.teacher.id).expect(400);
    const inactive = await createAccount(ctx, "STUDENT", { active: false });
    await enroll(w.courseId, inactive.id).expect(400);

    const withdrawn = await api()
      .post(`/api/v1/courses/${w.courseId}/enrollments/${created.body.id}/withdraw`)
      .set(bearer(w.admin))
      .expect(200);
    expect(withdrawn.body.status).toBe("WITHDRAWN");
    expect(withdrawn.body.withdrawnAt).not.toBeNull();
    await api()
      .post(`/api/v1/courses/${w.courseId}/enrollments/${created.body.id}/withdraw`)
      .set(bearer(w.admin))
      .expect(409);
    await api()
      .post(
        `/api/v1/courses/${w.courseId}/enrollments/00000000-0000-4000-8000-000000000000/withdraw`,
      )
      .set(bearer(w.admin))
      .expect(404);
    const back = await enroll(w.courseId, w.carla.id).expect(201);
    expect(back.body).toMatchObject({ id: created.body.id, status: "ACTIVE", withdrawnAt: null });
  });

  it("never exceed the capacity, even under concurrent requests", async () => {
    const course = await ctx.prisma.course.create({
      data: {
        subjectId: w.subjectId,
        termId: w.termId,
        teacherId: w.teacher.id,
        section: "R",
        capacity: 3,
      },
    });
    const students = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        createAccount(ctx, "STUDENT", { studentCode: `RACE-${i}` }),
      ),
    );
    const results = await Promise.all(students.map((s) => enroll(course.id, s.id)));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 201, 201, 409, 409, 409, 409, 409]);
    expect(
      results.filter((r) => r.status === 409).every((r) => r.body.error.code === "course_full"),
    ).toBe(true);
    expect(await ctx.prisma.enrollment.count({ where: { courseId: course.id } })).toBe(3);
  });

  it("freeze when the term is closed", async () => {
    await ctx.prisma.term.update({
      where: { id: w.termId },
      data: { status: "CLOSED", closedAt: new Date() },
    });
    const res = await enroll(w.courseId, w.carla.id).expect(409);
    expect(res.body.error.code).toBe("term_closed");
    await api()
      .post(`/api/v1/courses/${w.courseId}/enrollments/${w.enrollments.ana}/withdraw`)
      .set(bearer(w.admin))
      .expect(409);
    await api()
      .patch(`/api/v1/courses/${w.courseId}`)
      .set(bearer(w.admin))
      .send({ capacity: 10 })
      .expect(409);
    await api()
      .post("/api/v1/courses")
      .set(bearer(w.admin))
      .send({
        subjectId: w.subjectId,
        termId: w.termId,
        teacherId: w.teacher.id,
        section: "Z",
        capacity: 5,
      })
      .expect(409);
  });
});
