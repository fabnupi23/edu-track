import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  bearer,
  createAccount,
  createTestContext,
  createWorld,
  type Account,
  type TestContext,
} from "../support/context.js";

let ctx: TestContext;
let admin: Account;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
  admin = await createAccount(ctx, "ADMIN", { name: "Ada Admin" });
});

const api = () => request(ctx.app);

describe("users", () => {
  it("creates students and teachers with role-specific fields", async () => {
    const student = await api()
      .post("/api/v1/users")
      .set(bearer(admin))
      .send({ email: "s@test.edu", name: " Sofía ", role: "STUDENT", studentCode: "u-2026-01" })
      .expect(201);
    expect(student.headers["cache-control"]).toBe("no-store");
    expect(student.body.user).toMatchObject({
      name: "Sofía",
      role: "STUDENT",
      studentCode: "U-2026-01",
      department: null,
      status: "pending",
      activatedAt: null,
    });
    expect(student.body.activation.token).toMatch(/^[\w-]{43}$/);

    const teacher = await api()
      .post("/api/v1/users")
      .set(bearer(admin))
      .send({ email: "t@test.edu", name: "Teo", role: "TEACHER", department: "Physics" })
      .expect(201);
    expect(teacher.body.user).toMatchObject({ department: "Physics", studentCode: null });
  });

  it("validates role-specific fields and uniqueness", async () => {
    const missing = await api()
      .post("/api/v1/users")
      .set(bearer(admin))
      .send({ email: "s@test.edu", name: "S", role: "STUDENT" })
      .expect(400);
    expect(missing.body.error.details).toEqual([
      { path: "studentCode", message: "is required for students" },
    ]);
    const misplaced = await api()
      .post("/api/v1/users")
      .set(bearer(admin))
      .send({ email: "t@test.edu", name: "T", role: "TEACHER", studentCode: "X-123" })
      .expect(400);
    expect(misplaced.body.error.details[0].path).toBe("studentCode");
    const department = await api()
      .post("/api/v1/users")
      .set(bearer(admin))
      .send({ email: "a@test.edu", name: "A", role: "ADMIN", department: "Ops" })
      .expect(400);
    expect(department.body.error.details[0].path).toBe("department");
    await api()
      .post("/api/v1/users")
      .set(bearer(admin))
      .send({ email: "x@test.edu", name: "X", role: "STUDENT", studentCode: "bad code!" })
      .expect(400);

    await api()
      .post("/api/v1/users")
      .set(bearer(admin))
      .send({ email: "dup@test.edu", name: "One", role: "STUDENT", studentCode: "DUP-1" })
      .expect(201);
    const email = await api()
      .post("/api/v1/users")
      .set(bearer(admin))
      .send({ email: "DUP@test.edu", name: "Two", role: "STUDENT", studentCode: "DUP-2" })
      .expect(409);
    expect(email.body.error.message).toMatch(/email/);
    const code = await api()
      .post("/api/v1/users")
      .set(bearer(admin))
      .send({ email: "other@test.edu", name: "Three", role: "STUDENT", studentCode: "dup-1" })
      .expect(409);
    expect(code.body.error.message).toMatch(/code/);
  });

  it("lists with search, role and status filters and pagination", async () => {
    await createAccount(ctx, "TEACHER", { name: "Zoe Teacher" });
    await createAccount(ctx, "STUDENT", { name: "Bruno Student", studentCode: "B-1" });
    await createAccount(ctx, "STUDENT", { name: "Alba Student", studentCode: "A-1" });
    await createAccount(ctx, "STUDENT", { name: "Old Student", studentCode: "O-1", active: false });

    const students = await api().get("/api/v1/users?role=STUDENT").set(bearer(admin)).expect(200);
    expect(students.body.total).toBe(3);
    expect(students.body.items.map((u: { name: string }) => u.name)).toEqual([
      "Alba Student",
      "Bruno Student",
      "Old Student",
    ]);
    const active = await api().get("/api/v1/users?role=STUDENT&active=true").set(bearer(admin));
    expect(active.body.total).toBe(2);
    const inactive = await api().get("/api/v1/users?active=false").set(bearer(admin));
    expect(inactive.body.items[0]).toMatchObject({ name: "Old Student", status: "inactive" });
    const search = await api().get("/api/v1/users?q=a-1").set(bearer(admin));
    expect(search.body.items.map((u: { name: string }) => u.name)).toEqual(["Alba Student"]);
    const page = await api().get("/api/v1/users?page=2&pageSize=2").set(bearer(admin)).expect(200);
    expect(page.body).toMatchObject({ total: 5, page: 2, pageSize: 2 });
    expect(page.body.items).toHaveLength(2);
    await api().get("/api/v1/users?pageSize=1000").set(bearer(admin)).expect(400);
    await api().get("/api/v1/users?role=GUEST").set(bearer(admin)).expect(400);
  });

  it("updates people but never their role, and never deactivates oneself", async () => {
    const student = await createAccount(ctx, "STUDENT");
    const teacher = await createAccount(ctx, "TEACHER");
    const res = await api()
      .patch(`/api/v1/users/${student.id}`)
      .set(bearer(admin))
      .send({ name: "Renamed", studentCode: "new-1", role: "ADMIN" })
      .expect(200);
    expect(res.body).toMatchObject({ name: "Renamed", studentCode: "NEW-1", role: "STUDENT" });
    await api()
      .patch(`/api/v1/users/${teacher.id}`)
      .set(bearer(admin))
      .send({ department: "Chemistry" })
      .expect(200);
    const wrongField = await api()
      .patch(`/api/v1/users/${teacher.id}`)
      .set(bearer(admin))
      .send({ studentCode: "T-1" })
      .expect(400);
    expect(wrongField.body.error.details[0].path).toBe("studentCode");
    await api()
      .patch(`/api/v1/users/${student.id}`)
      .set(bearer(admin))
      .send({ department: "Nope" })
      .expect(400);
    await api().patch(`/api/v1/users/${student.id}`).set(bearer(admin)).send({}).expect(400);

    const self = await api()
      .patch(`/api/v1/users/${admin.id}`)
      .set(bearer(admin))
      .send({ active: false })
      .expect(403);
    expect(self.body.error.message).toMatch(/own account/);

    const other = await createAccount(ctx, "STUDENT", { studentCode: "TAKEN" });
    await api()
      .patch(`/api/v1/users/${other.id}`)
      .set(bearer(admin))
      .send({ studentCode: "new-1" })
      .expect(409);
    await api()
      .get("/api/v1/users/00000000-0000-4000-8000-000000000000")
      .set(bearer(admin))
      .expect(404);
    await api().get("/api/v1/users/not-a-uuid").set(bearer(admin)).expect(400);
  });

  it("is for administrators only", async () => {
    const teacher = await createAccount(ctx, "TEACHER");
    const student = await createAccount(ctx, "STUDENT");
    for (const account of [teacher, student]) {
      await api().get("/api/v1/users").set(bearer(account)).expect(403);
      await api()
        .post("/api/v1/users")
        .set(bearer(account))
        .send({ email: "x@test.edu", name: "X", role: "ADMIN" })
        .expect(403);
    }
  });
});

describe("settings", () => {
  it("are readable by everyone and editable by administrators", async () => {
    const student = await createAccount(ctx, "STUDENT");
    const read = await api().get("/api/v1/settings").set(bearer(student)).expect(200);
    expect(read.body).toEqual({
      institutionName: "EduTrack Academy",
      scaleMax: 5,
      passingPercent: 60,
    });

    await api()
      .put("/api/v1/settings")
      .set(bearer(student))
      .send({ institutionName: "X", scaleMax: 10, passingPercent: 70 })
      .expect(403);
    const updated = await api()
      .put("/api/v1/settings")
      .set(bearer(admin))
      .send({ institutionName: "Colegio Andino", scaleMax: 10, passingPercent: 65.5 })
      .expect(200);
    expect(updated.body).toEqual({
      institutionName: "Colegio Andino",
      scaleMax: 10,
      passingPercent: 65.5,
    });
    const invalid = await api()
      .put("/api/v1/settings")
      .set(bearer(admin))
      .send({ institutionName: "X", scaleMax: 4.55, passingPercent: 60.001 })
      .expect(400);
    expect(invalid.body.error.details.map((d: { path: string }) => d.path)).toEqual([
      "scaleMax",
      "passingPercent",
    ]);
  });
});

describe("terms", () => {
  const create = (body: object) => api().post("/api/v1/terms").set(bearer(admin)).send(body);

  it("are created as drafts and listed newest first", async () => {
    const first = await create({
      name: "2025-2",
      startsOn: "2025-08-01",
      endsOn: "2025-12-15",
    }).expect(201);
    expect(first.body).toMatchObject({
      status: "DRAFT",
      courseCount: 0,
      startsOn: "2025-08-01",
      closedAt: null,
    });
    await create({ name: "2026-1", startsOn: "2026-02-01", endsOn: "2026-06-30" }).expect(201);
    const student = await createAccount(ctx, "STUDENT");
    const list = await api().get("/api/v1/terms").set(bearer(student)).expect(200);
    expect(list.body.map((t: { name: string }) => t.name)).toEqual(["2026-1", "2025-2"]);
    const one = await api().get(`/api/v1/terms/${first.body.id}`).set(bearer(student)).expect(200);
    expect(one.body.name).toBe("2025-2");
  });

  it("validate dates and names", async () => {
    const backwards = await create({
      name: "X",
      startsOn: "2026-06-30",
      endsOn: "2026-02-01",
    }).expect(400);
    expect(backwards.body.error.details[0].path).toBe("endsOn");
    await create({ name: "X", startsOn: "2026-02-30", endsOn: "2026-06-01" }).expect(400);
    await create({ name: "Dup", startsOn: "2026-01-01", endsOn: "2026-06-01" }).expect(201);
    await create({ name: "Dup", startsOn: "2027-01-01", endsOn: "2027-06-01" }).expect(409);
  });

  it("move DRAFT -> OPEN -> CLOSED and are read-only once closed", async () => {
    const term = (await create({ name: "T", startsOn: "2026-01-01", endsOn: "2026-06-01" })).body;
    const patched = await api()
      .patch(`/api/v1/terms/${term.id}`)
      .set(bearer(admin))
      .send({ name: "Term A", endsOn: "2026-07-01" })
      .expect(200);
    expect(patched.body).toMatchObject({ name: "Term A", endsOn: "2026-07-01" });
    await api()
      .patch(`/api/v1/terms/${term.id}`)
      .set(bearer(admin))
      .send({ startsOn: "2026-08-01" })
      .expect(400);
    await api().post(`/api/v1/terms/${term.id}/close`).set(bearer(admin)).expect(409);
    const opened = await api().post(`/api/v1/terms/${term.id}/open`).set(bearer(admin)).expect(200);
    expect(opened.body.status).toBe("OPEN");
    await api().post(`/api/v1/terms/${term.id}/open`).set(bearer(admin)).expect(409);
    const closed = await api()
      .post(`/api/v1/terms/${term.id}/close`)
      .set(bearer(admin))
      .expect(200);
    expect(closed.body).toMatchObject({ term: { status: "CLOSED" }, finalGrades: 0 });
    expect(closed.body.term.closedAt).not.toBeNull();
    const locked = await api()
      .patch(`/api/v1/terms/${term.id}`)
      .set(bearer(admin))
      .send({ name: "Renamed" })
      .expect(409);
    expect(locked.body.error.code).toBe("term_closed");
    await api().post(`/api/v1/terms/${term.id}/close`).set(bearer(admin)).expect(409);
  });

  it("can be deleted only as an empty draft", async () => {
    const world = await createWorld(ctx);
    await api().delete(`/api/v1/terms/${world.termId}`).set(bearer(world.admin)).expect(409);
    const draft = (await create({ name: "Empty", startsOn: "2027-01-01", endsOn: "2027-06-01" }))
      .body;
    await api().delete(`/api/v1/terms/${draft.id}`).set(bearer(admin)).expect(204);
    await api().get(`/api/v1/terms/${draft.id}`).set(bearer(admin)).expect(404);
  });

  it("are managed by administrators only", async () => {
    const teacher = await createAccount(ctx, "TEACHER");
    await api()
      .post("/api/v1/terms")
      .set(bearer(teacher))
      .send({ name: "X", startsOn: "2026-01-01", endsOn: "2026-06-01" })
      .expect(403);
  });
});

describe("subjects", () => {
  it("support create, list, update and delete with code normalisation", async () => {
    const created = await api()
      .post("/api/v1/subjects")
      .set(bearer(admin))
      .send({ code: "ma-201", name: "Calculus II", credits: 3, description: "  " })
      .expect(201);
    expect(created.body).toMatchObject({ code: "MA-201", description: null, courseCount: 0 });
    await api()
      .post("/api/v1/subjects")
      .set(bearer(admin))
      .send({ code: "MA-201", name: "Duplicate", credits: 3 })
      .expect(409);
    await api()
      .post("/api/v1/subjects")
      .set(bearer(admin))
      .send({ code: "X", name: "Bad", credits: 0 })
      .expect(400);
    const updated = await api()
      .patch(`/api/v1/subjects/${created.body.id}`)
      .set(bearer(admin))
      .send({ name: "Calculus 2", description: "Integrals" })
      .expect(200);
    expect(updated.body).toMatchObject({ name: "Calculus 2", description: "Integrals" });
    await api()
      .post("/api/v1/subjects")
      .set(bearer(admin))
      .send({ code: "PH-101", name: "Physics", credits: 4 })
      .expect(201);
    await api()
      .patch(`/api/v1/subjects/${created.body.id}`)
      .set(bearer(admin))
      .send({ code: "PH-101" })
      .expect(409);
    const teacher = await createAccount(ctx, "TEACHER");
    const list = await api().get("/api/v1/subjects").set(bearer(teacher)).expect(200);
    expect(list.body.map((s: { code: string }) => s.code)).toEqual(["MA-201", "PH-101"]);
    await api().delete(`/api/v1/subjects/${created.body.id}`).set(bearer(admin)).expect(204);
    await api().delete(`/api/v1/subjects/${created.body.id}`).set(bearer(admin)).expect(404);
    await api()
      .patch(`/api/v1/subjects/${created.body.id}`)
      .set(bearer(admin))
      .send({ name: "Gone" })
      .expect(404);
  });

  it("cannot be deleted while courses use them", async () => {
    const world = await createWorld(ctx);
    const res = await api()
      .delete(`/api/v1/subjects/${world.subjectId}`)
      .set(bearer(world.admin))
      .expect(409);
    expect(res.body.error.message).toMatch(/courses/);
  });
});
