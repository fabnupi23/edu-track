import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { createLogger } from "../../src/lib/logger.js";
import { createPrismaClient } from "../../src/lib/prisma.js";
import { bearer, createAccount, createTestContext, type TestContext } from "../support/context.js";

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
  await ctx.reset();
});
afterAll(async () => {
  await ctx.close();
});

describe("platform", () => {
  it("reports health with the version", async () => {
    const res = await request(ctx.app).get("/health").expect(200);
    expect(res.body).toEqual({ status: "ok", database: "ok", version: "1.0.0" });
  });

  it("reports a degraded state when the database is unreachable", async () => {
    const prisma = createPrismaClient("postgresql://nobody:nothing@127.0.0.1:1/none");
    const app = createApp({ env: ctx.env, prisma, logger: createLogger("silent") });
    const res = await request(app).get("/health").expect(503);
    expect(res.body).toMatchObject({ status: "degraded", database: "unavailable" });
    await prisma.$disconnect();
  });

  it("publishes the OpenAPI document and Swagger UI", async () => {
    const doc = await request(ctx.app).get("/openapi.json").expect(200);
    expect(doc.body.openapi).toBe("3.1.0");
    expect(Object.keys(doc.body.paths)).toContain("/api/v1/courses/{id}/gradebook");
    await request(ctx.app).get("/docs/").expect(200);
  });

  it("sends security headers, a request id and no-store on API responses", async () => {
    const res = await request(ctx.app)
      .get("/api/v1/auth/me")
      .set("X-Request-ID", "trace-123")
      .expect(401);
    expect(res.headers["x-request-id"]).toBe("trace-123");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body.error.requestId).toBe("trace-123");
    const generated = await request(ctx.app)
      .get("/health")
      .set("X-Request-ID", "bad id with spaces");
    expect(generated.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("answers JSON errors for unknown routes, invalid JSON and oversized bodies", async () => {
    const missing = await request(ctx.app).get("/api/v1/nope").expect(401);
    expect(missing.body.error.code).toBe("unauthorized");
    const admin = await createAccount(ctx, "ADMIN");
    const unknown = await request(ctx.app).get("/api/v1/nope").set(bearer(admin)).expect(404);
    expect(unknown.body.error).toMatchObject({ code: "not_found", message: "Route not found" });
    const invalid = await request(ctx.app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email":')
      .expect(400);
    expect(invalid.body.error.code).toBe("invalid_json");
    const huge = await request(ctx.app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ email: "a@b.co", password: "x".repeat(300_000) }))
      .expect(413);
    expect(huge.body.error.code).toBe("payload_too_large");
  });

  it("allows configured CORS origins with credentials", async () => {
    const cors = await createTestContext({ env: { CORS_ORIGINS: "http://localhost:5173" } });
    try {
      const res = await request(cors.app)
        .options("/api/v1/auth/login")
        .set("Origin", "http://localhost:5173")
        .set("Access-Control-Request-Method", "POST");
      expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
      expect(res.headers["access-control-allow-credentials"]).toBe("true");
    } finally {
      await cors.close();
    }
  });
});
