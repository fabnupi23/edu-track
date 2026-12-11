import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { demoEmail, seed } from "../../src/scripts/demo-data.js";
import { NOW, PASSWORD, createTestContext, login, type TestContext } from "../support/context.js";

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
  await ctx.reset();
  await seed(ctx.prisma, PASSWORD, NOW);
}, 60_000);
afterAll(async () => {
  await ctx.close();
});

async function tokenFor(key: string): Promise<string> {
  const res = await login(ctx.app, demoEmail(key)).expect(200);
  return res.body.accessToken as string;
}

describe("demo data", () => {
  it("creates a closed, an open and a draft term, with final grades for the closed one", async () => {
    const terms = await ctx.prisma.term.findMany({ orderBy: { startsOn: "asc" } });
    expect(terms.map((t) => t.status)).toEqual(["CLOSED", "OPEN", "DRAFT"]);
    // 20 + 18 + 16 students in the three closed courses.
    expect(await ctx.prisma.finalGrade.count()).toBe(54);
    const closedTerm = terms[0];
    expect(closedTerm?.closedAt).not.toBeNull();
  });

  it("gives every demo role a dashboard with something to look at", async () => {
    const admin = await request(ctx.app)
      .get("/api/v1/dashboard")
      .set("Authorization", `Bearer ${await tokenFor("admin")}`)
      .expect(200);
    expect(admin.body.counts).toMatchObject({
      students: 25,
      teachers: 4,
      pendingAccounts: 1,
      openCourses: 5,
    });
    expect(admin.body.passRates.subjects).toHaveLength(3);

    const carlos = await request(ctx.app)
      .get("/api/v1/dashboard")
      .set("Authorization", `Bearer ${await tokenFor("carlos")}`)
      .expect(200);
    // Two open-term courses plus one being prepared for the next (draft) term.
    const open = carlos.body.courses.filter((c: { termStatus: string }) => c.termStatus === "OPEN");
    expect(open).toHaveLength(2);
    expect(carlos.body.courses).toHaveLength(3);
    // Two late submissions per open course are still ungraded.
    expect(open.map((c: { ungraded: number }) => c.ungraded)).toEqual([2, 2]);
    expect(carlos.body.upcoming.map((u: { title: string }) => u.title)).toContain("Quiz 2");
    expect(carlos.body.atRisk.map((r: { name: string }) => r.name)).toContain("Mateo Vargas");

    const valentina = await request(ctx.app)
      .get("/api/v1/dashboard")
      .set("Authorization", `Bearer ${await tokenFor("valentina")}`)
      .expect(200);
    expect(valentina.body.courses.length).toBeGreaterThanOrEqual(4);
    expect(valentina.body.recent.length).toBeGreaterThan(0);
    // "Assignment 2" is graded but not released: never in the student's recent grades.
    expect(valentina.body.recent.map((r: { title: string }) => r.title)).not.toContain(
      "Assignment 2",
    );
  });

  it("produces report cards with final and current grades", async () => {
    const student = await ctx.prisma.user.findUniqueOrThrow({
      where: { email: demoEmail("valentina") },
    });
    const res = await request(ctx.app)
      .get(`/api/v1/students/${student.id}/report-card`)
      .set("Authorization", `Bearer ${await tokenFor("valentina")}`)
      .expect(200);
    const [open, closed] = res.body.terms;
    expect(open.term.status).toBe("OPEN");
    expect(closed.term.status).toBe("CLOSED");
    expect(
      closed.courses.every((c: { final: boolean; grade: unknown }) => c.final && c.grade),
    ).toBe(true);
    expect(closed.summary.creditsEarned).toBe(closed.summary.creditsAttempted);
  });

  it("refuses to load twice", async () => {
    await expect(seed(ctx.prisma, PASSWORD, NOW)).rejects.toThrow(/already loaded/);
  });
});
