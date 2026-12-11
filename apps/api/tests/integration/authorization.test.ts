import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bearer,
  createTestContext,
  createWorld,
  type TestContext,
  type World,
} from "../support/context.js";

/**
 * Authorization matrix: every protected endpoint against every kind of caller.
 *
 * Actors: admin, the course's teacher ("owner"), another teacher, an enrolled student and a
 * student of another course. Expected outcomes:
 *   ok   - allowed (only asserted for reads here; writes are covered by the feature tests)
 *   403  - may see the course but not do this, or role not allowed at all
 *   404  - may not even know the course exists
 *
 * Denials are asserted with valid request bodies, so a 403/404 can only come from the
 * authorization layer, never from validation. Denied requests change nothing, which lets the
 * whole matrix run against one world.
 */
type Actor = "admin" | "owner" | "otherTeacher" | "student" | "outsider";
type Outcome = "ok" | 403 | 404;

interface Case {
  name: string;
  method: "get" | "post" | "put" | "patch" | "delete";
  path: (w: World) => string;
  body?: (w: World) => object;
  expect: Record<Actor, Outcome>;
}

const view: Record<Actor, Outcome> = {
  admin: "ok",
  owner: "ok",
  otherTeacher: 404,
  student: "ok",
  outsider: 404,
};
const manage: Record<Actor, Outcome> = {
  admin: "ok",
  owner: "ok",
  otherTeacher: 404,
  student: 403,
  outsider: 404,
};
const adminOnly: Record<Actor, Outcome> = {
  admin: "ok",
  owner: 403,
  otherTeacher: 403,
  student: 403,
  outsider: 403,
};
const everyone: Record<Actor, Outcome> = {
  admin: "ok",
  owner: "ok",
  otherTeacher: "ok",
  student: "ok",
  outsider: "ok",
};

const course = (w: World) => `/api/v1/courses/${w.courseId}`;
const activity = (w: World) => `${course(w)}/activities/${w.activities.quiz}`;

const cases: Case[] = [
  // Readable by every signed-in person.
  { name: "list terms", method: "get", path: () => "/api/v1/terms", expect: everyone },
  { name: "list subjects", method: "get", path: () => "/api/v1/subjects", expect: everyone },
  { name: "read settings", method: "get", path: () => "/api/v1/settings", expect: everyone },
  { name: "dashboard", method: "get", path: () => "/api/v1/dashboard", expect: everyone },
  { name: "list courses (scoped)", method: "get", path: () => "/api/v1/courses", expect: everyone },

  // Course-scoped reads.
  { name: "read course", method: "get", path: course, expect: view },
  { name: "read scheme", method: "get", path: (w) => `${course(w)}/categories`, expect: view },
  { name: "list activities", method: "get", path: (w) => `${course(w)}/activities`, expect: view },
  {
    name: "student view of an enrollment",
    method: "get",
    path: (w) => `${course(w)}/progress?enrollmentId=${w.enrollments.ana}`,
    expect: view,
  },
  { name: "roster", method: "get", path: (w) => `${course(w)}/enrollments`, expect: manage },
  { name: "gradebook", method: "get", path: (w) => `${course(w)}/gradebook`, expect: manage },
  {
    name: "grade history",
    method: "get",
    path: (w) => `${course(w)}/grade-history`,
    expect: manage,
  },
  { name: "course report", method: "get", path: (w) => `${course(w)}/report`, expect: manage },
  {
    name: "gradebook CSV",
    method: "get",
    path: (w) => `${course(w)}/gradebook.csv`,
    expect: manage,
  },

  // Course-scoped writes (denials only).
  {
    name: "replace scheme",
    method: "put",
    path: (w) => `${course(w)}/categories`,
    body: (w) => ({
      categories: [
        { id: w.categories.exams, name: "Exams", weight: 50 },
        { id: w.categories.homework, name: "Homework", weight: 50 },
      ],
    }),
    expect: manage,
  },
  {
    name: "create activity",
    method: "post",
    path: (w) => `${course(w)}/activities`,
    body: (w) => ({ categoryId: w.categories.exams, title: "X", maxPoints: 10 }),
    expect: manage,
  },
  {
    name: "edit activity",
    method: "patch",
    path: activity,
    body: () => ({ title: "Y" }),
    expect: manage,
  },
  { name: "delete activity", method: "delete", path: activity, expect: manage },
  {
    name: "publish activity",
    method: "post",
    path: (w) => `${activity(w)}/publish`,
    expect: manage,
  },
  {
    name: "unpublish activity",
    method: "post",
    path: (w) => `${activity(w)}/unpublish`,
    expect: manage,
  },
  { name: "release grades", method: "post", path: (w) => `${activity(w)}/release`, expect: manage },
  {
    name: "save grades",
    method: "put",
    path: (w) => `${course(w)}/gradebook`,
    body: (w) => ({
      changes: [
        {
          activityId: w.activities.midterm,
          enrollmentId: w.enrollments.ana,
          points: 50,
          version: 0,
        },
      ],
    }),
    expect: manage,
  },

  // Administration.
  { name: "list users", method: "get", path: () => "/api/v1/users", expect: adminOnly },
  { name: "read user", method: "get", path: (w) => `/api/v1/users/${w.ana.id}`, expect: adminOnly },
  {
    name: "create user",
    method: "post",
    path: () => "/api/v1/users",
    body: () => ({ email: "new@test.edu", name: "New", role: "ADMIN" }),
    expect: adminOnly,
  },
  {
    name: "edit user",
    method: "patch",
    path: (w) => `/api/v1/users/${w.ana.id}`,
    body: () => ({ name: "X" }),
    expect: adminOnly,
  },
  {
    name: "issue activation",
    method: "post",
    path: (w) => `/api/v1/users/${w.ana.id}/activation`,
    expect: adminOnly,
  },
  {
    name: "edit settings",
    method: "put",
    path: () => "/api/v1/settings",
    body: () => ({ institutionName: "X", scaleMax: 5, passingPercent: 60 }),
    expect: adminOnly,
  },
  {
    name: "create term",
    method: "post",
    path: () => "/api/v1/terms",
    body: () => ({ name: "X", startsOn: "2030-01-01", endsOn: "2030-06-01" }),
    expect: adminOnly,
  },
  {
    name: "edit term",
    method: "patch",
    path: (w) => `/api/v1/terms/${w.termId}`,
    body: () => ({ name: "X" }),
    expect: adminOnly,
  },
  {
    name: "delete term",
    method: "delete",
    path: (w) => `/api/v1/terms/${w.termId}`,
    expect: adminOnly,
  },
  {
    name: "open term",
    method: "post",
    path: (w) => `/api/v1/terms/${w.termId}/open`,
    expect: adminOnly,
  },
  {
    name: "close term",
    method: "post",
    path: (w) => `/api/v1/terms/${w.termId}/close`,
    expect: adminOnly,
  },
  {
    name: "create subject",
    method: "post",
    path: () => "/api/v1/subjects",
    body: () => ({ code: "ZZ1", name: "X", credits: 1 }),
    expect: adminOnly,
  },
  {
    name: "edit subject",
    method: "patch",
    path: (w) => `/api/v1/subjects/${w.subjectId}`,
    body: () => ({ name: "X" }),
    expect: adminOnly,
  },
  {
    name: "delete subject",
    method: "delete",
    path: (w) => `/api/v1/subjects/${w.subjectId}`,
    expect: adminOnly,
  },
  {
    name: "create course",
    method: "post",
    path: () => "/api/v1/courses",
    body: (w) => ({
      subjectId: w.subjectId,
      termId: w.termId,
      teacherId: w.teacher.id,
      section: "Z",
      capacity: 5,
    }),
    expect: adminOnly,
  },
  {
    name: "edit course",
    method: "patch",
    path: course,
    body: () => ({ capacity: 40 }),
    expect: adminOnly,
  },
  { name: "delete course", method: "delete", path: course, expect: adminOnly },
  {
    name: "enroll",
    method: "post",
    path: (w) => `${course(w)}/enrollments`,
    body: (w) => ({ studentId: w.carla.id }),
    expect: adminOnly,
  },
  {
    name: "withdraw",
    method: "post",
    path: (w) => `${course(w)}/enrollments/${w.enrollments.ben}/withdraw`,
    expect: adminOnly,
  },
];

let ctx: TestContext;
let w: World;

beforeAll(async () => {
  ctx = await createTestContext();
  await ctx.reset();
  w = await createWorld(ctx);
});
afterAll(async () => {
  await ctx.close();
});

function send(c: Case, token?: string) {
  const req = request(ctx.app)[c.method](c.path(w));
  if (token) req.set("Authorization", `Bearer ${token}`);
  return c.body ? req.send(c.body(w)) : req;
}

describe("authorization matrix", () => {
  const actors: Actor[] = ["admin", "owner", "otherTeacher", "student", "outsider"];
  const accountOf = (actor: Actor) =>
    ({
      admin: w.admin,
      owner: w.teacher,
      otherTeacher: w.otherTeacher,
      student: w.ana,
      outsider: w.carla,
    })[actor];

  it.each(cases)("$method $name: requires a session", async (c) => {
    const res = await send(c);
    expect(res.status).toBe(401);
  });

  it.each(cases)("$method $name: denies the right callers with the right status", async (c) => {
    for (const actor of actors) {
      const expected = c.expect[actor];
      if (expected === "ok") continue;
      const res = await send(c, accountOf(actor).token);
      expect({ actor, status: res.status }).toEqual({ actor, status: expected });
    }
  });

  it.each(cases.filter((c) => c.method === "get"))(
    "$method $name: allows the right callers",
    async (c) => {
      for (const actor of actors) {
        if (c.expect[actor] !== "ok") continue;
        const res = await send(c, accountOf(actor).token);
        expect({ actor, status: res.status }).toEqual({ actor, status: 200 });
      }
    },
  );

  it("left the world untouched", async () => {
    expect(await ctx.prisma.grade.count()).toBe(0);
    expect(await ctx.prisma.course.count()).toBe(1);
    expect(await ctx.prisma.user.count()).toBe(6);
    const quiz = await ctx.prisma.activity.findUniqueOrThrow({ where: { id: w.activities.quiz } });
    expect(quiz).toMatchObject({ title: "Quiz (draft)", status: "DRAFT" });
    expect(bearer(w.admin).Authorization).toMatch(/^Bearer /);
  });
});
