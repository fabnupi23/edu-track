import "dotenv/config";
import { randomUUID } from "node:crypto";
import { hash } from "@node-rs/argon2";
import type { Express } from "express";
import jwt from "jsonwebtoken";
import request from "supertest";
import { createApp, createServices, type Services } from "../../src/app.js";
import { type Env, loadEnv } from "../../src/config/env.js";
import { createLogger } from "../../src/lib/logger.js";
import { createPrismaClient, type PrismaClient } from "../../src/lib/prisma.js";
import { REFRESH_COOKIE } from "../../src/modules/auth/auth.routes.js";
import type { Role } from "../../src/modules/auth/auth.service.js";

export const PASSWORD = "correct-horse-battery-staple";
export const TEST_JWT_SECRET = "test-only-jwt-secret-with-enough-entropy-0123456789";
/** Fixed "now" for dashboards: Monday 2026-03-02 12:00 UTC. */
export const NOW = new Date("2026-03-02T12:00:00.000Z");

export interface TestContext {
  app: Express;
  prisma: PrismaClient;
  env: Env;
  services: Services;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export interface TestContextOptions {
  env?: Record<string, string>;
}

export function createTestContext(options: TestContextOptions = {}): Promise<TestContext> {
  const env = loadEnv({
    NODE_ENV: "test",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    JWT_SECRET: TEST_JWT_SECRET,
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? "silent",
    AUTH_RATE_LIMIT: "1000",
    ...options.env,
  });
  const prisma = createPrismaClient(env.DATABASE_URL);
  const deps = { env, prisma, logger: createLogger(env.LOG_LEVEL), clock: () => NOW };
  const services = createServices(deps);
  const app = createApp(deps, services);
  return Promise.resolve({
    app,
    prisma,
    env,
    services,
    async reset() {
      // TRUNCATE is not blocked by the append-only trigger (it is not a row-level DELETE).
      await prisma.$executeRawUnsafe(
        "TRUNCATE users, terms, subjects, grade_audit RESTART IDENTITY CASCADE",
      );
      await prisma.settings.update({
        where: { id: 1 },
        data: {
          institutionName: "EduTrack Academy",
          scaleMaxTenths: 50,
          passingCentiPercent: 6000,
        },
      });
    },
    async close() {
      await prisma.$disconnect();
    },
  });
}

export interface Account {
  id: string;
  email: string;
  name: string;
  role: Role;
  token: string;
}

let passwordHash: Promise<string> | undefined;

/** Signs an access token directly (fast); `expiresInSeconds` lets tests make expired ones. */
export function signToken(userId: string, expiresInSeconds = 900): string {
  return jwt.sign({}, TEST_JWT_SECRET, {
    algorithm: "HS256",
    subject: userId,
    issuer: "edutrack",
    audience: "edutrack-api",
    expiresIn: expiresInSeconds,
  });
}

let counter = 0;

/** Creates an activated account with PASSWORD directly in the database. */
export async function createAccount(
  ctx: TestContext,
  role: Role,
  overrides: { name?: string; email?: string; studentCode?: string; active?: boolean } = {},
): Promise<Account> {
  counter += 1;
  passwordHash ??= hash(PASSWORD);
  const name = overrides.name ?? `${role.toLowerCase()} ${counter}`;
  const email =
    overrides.email ?? `${role.toLowerCase()}${counter}-${randomUUID().slice(0, 6)}@test.edu`;
  const user = await ctx.prisma.user.create({
    data: {
      email,
      name,
      role,
      passwordHash: await passwordHash,
      activatedAt: new Date(),
      active: overrides.active ?? true,
      studentCode:
        role === "STUDENT"
          ? (overrides.studentCode ?? `S-${counter}-${randomUUID().slice(0, 4)}`)
          : null,
    },
  });
  return { id: user.id, email, name, role, token: signToken(user.id) };
}

export const bearer = (account: { token: string }) => ({
  Authorization: `Bearer ${account.token}`,
});

export function refreshCookieFrom(setCookie: string[] | string | undefined): string {
  const header = [setCookie ?? []].flat().find((c) => c.startsWith(`${REFRESH_COOKIE}=`));
  if (!header) throw new Error("response did not set the refresh cookie");
  return decodeURIComponent(header.slice(REFRESH_COOKIE.length + 1).split(";")[0] ?? "");
}

export function login(app: Express, email: string, password = PASSWORD) {
  return request(app).post("/api/v1/auth/login").send({ email, password });
}

/**
 * A small school: one open term, one course taught by `teacher` with students `ana` and `ben`
 * enrolled (`carla` is a student of nothing), a 60/40 scheme and three activities: a published
 * 50-point midterm, a published 10-point homework and a draft quiz.
 */
export interface World {
  admin: Account;
  teacher: Account;
  otherTeacher: Account;
  ana: Account;
  ben: Account;
  carla: Account;
  termId: string;
  subjectId: string;
  courseId: string;
  enrollments: { ana: string; ben: string };
  categories: { exams: string; homework: string };
  activities: { midterm: string; homework: string; quiz: string };
}

export async function createWorld(ctx: TestContext): Promise<World> {
  const [admin, teacher, otherTeacher, ana, ben, carla] = await Promise.all([
    createAccount(ctx, "ADMIN", { name: "Ada Admin" }),
    createAccount(ctx, "TEACHER", { name: "Tomás Teacher" }),
    createAccount(ctx, "TEACHER", { name: "Olga Other" }),
    createAccount(ctx, "STUDENT", { name: "Ana Student", studentCode: "S-ANA" }),
    createAccount(ctx, "STUDENT", { name: "Ben Student", studentCode: "S-BEN" }),
    createAccount(ctx, "STUDENT", { name: "Carla Student", studentCode: "S-CARLA" }),
  ]);
  const term = await ctx.prisma.term.create({
    data: {
      name: "2026-1",
      startsOn: new Date("2026-02-01"),
      endsOn: new Date("2026-06-30"),
      status: "OPEN",
    },
  });
  const subject = await ctx.prisma.subject.create({
    data: { code: "CS101", name: "Introduction to Programming", credits: 4 },
  });
  const course = await ctx.prisma.course.create({
    data: { subjectId: subject.id, termId: term.id, teacherId: teacher.id, capacity: 30 },
  });
  const [eAna, eBen] = await Promise.all([
    ctx.prisma.enrollment.create({ data: { courseId: course.id, studentId: ana.id } }),
    ctx.prisma.enrollment.create({ data: { courseId: course.id, studentId: ben.id } }),
  ]);
  const exams = await ctx.prisma.gradeCategory.create({
    data: { courseId: course.id, name: "Exams", weight: 6000, position: 0 },
  });
  const homework = await ctx.prisma.gradeCategory.create({
    data: { courseId: course.id, name: "Homework", weight: 4000, position: 1 },
  });
  const midterm = await ctx.prisma.activity.create({
    data: {
      courseId: course.id,
      categoryId: exams.id,
      title: "Midterm exam",
      maxPoints: 5000,
      status: "PUBLISHED",
      dueAt: new Date("2026-02-20T14:00:00Z"),
    },
  });
  const hw = await ctx.prisma.activity.create({
    data: {
      courseId: course.id,
      categoryId: homework.id,
      title: "Homework 1",
      maxPoints: 1000,
      status: "PUBLISHED",
      dueAt: new Date("2026-03-05T23:59:00Z"),
    },
  });
  const quiz = await ctx.prisma.activity.create({
    data: { courseId: course.id, categoryId: homework.id, title: "Quiz (draft)", maxPoints: 1000 },
  });
  return {
    admin,
    teacher,
    otherTeacher,
    ana,
    ben,
    carla,
    termId: term.id,
    subjectId: subject.id,
    courseId: course.id,
    enrollments: { ana: eAna.id, ben: eBen.id },
    categories: { exams: exams.id, homework: homework.id },
    activities: { midterm: midterm.id, homework: hw.id, quiz: quiz.id },
  };
}

export interface CellChange {
  activityId: string;
  enrollmentId: string;
  points: number | null;
  excused?: boolean;
  feedback?: string | null;
  version: number;
}

/** PUT /gradebook with the given changes. */
export function saveGrades(
  app: Express,
  account: Account,
  courseId: string,
  changes: CellChange[],
  reason?: string,
) {
  return request(app)
    .put(`/api/v1/courses/${courseId}/gradebook`)
    .set(bearer(account))
    .send({ changes, ...(reason ? { reason } : {}) });
}
