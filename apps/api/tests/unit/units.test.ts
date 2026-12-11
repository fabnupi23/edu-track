import { describe, expect, it } from "vitest";
import { loadEnv } from "../../src/config/env.js";
import { toCsv, csvField } from "../../src/lib/csv.js";
import { fromDateString, toDateString } from "../../src/lib/dates.js";
import { AppError, ConflictError, NotFoundError } from "../../src/lib/errors.js";
import { toErrorBody } from "../../src/http/middleware/error-handler.js";

const base = {
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  JWT_SECRET: "x".repeat(32),
};

describe("loadEnv", () => {
  it("applies defaults and derives the cookie flag from NODE_ENV", () => {
    const env = loadEnv(base);
    expect(env).toMatchObject({
      NODE_ENV: "development",
      PORT: 3000,
      ACCESS_TOKEN_TTL_SECONDS: 900,
      ACTIVATION_TOKEN_TTL_HOURS: 72,
      COOKIE_SECURE: false,
      CORS_ORIGINS: [],
    });
    expect(loadEnv({ ...base, NODE_ENV: "production" }).COOKIE_SECURE).toBe(true);
    expect(loadEnv({ ...base, NODE_ENV: "production", COOKIE_SECURE: "false" }).COOKIE_SECURE).toBe(
      false,
    );
    expect(loadEnv({ ...base, CORS_ORIGINS: "http://a, http://b ," }).CORS_ORIGINS).toEqual([
      "http://a",
      "http://b",
    ]);
  });

  it("rejects invalid configuration without echoing secret values", () => {
    expect(() => loadEnv({ DATABASE_URL: "mysql://x", JWT_SECRET: "short-secret-value" })).toThrow(
      /DATABASE_URL: .*; JWT_SECRET: must be at least 32 characters/,
    );
    try {
      loadEnv({ ...base, JWT_SECRET: "short-secret-value" });
    } catch (error) {
      expect((error as Error).message).not.toContain("short-secret-value");
    }
  });
});

describe("errors", () => {
  it("map application, parser and unknown errors to safe bodies", () => {
    expect(toErrorBody(new NotFoundError())).toEqual({
      status: 404,
      code: "not_found",
      message: "Resource not found",
    });
    expect(
      toErrorBody(new ConflictError("Busy", "busy", [{ path: "x", message: "y" }], { a: 1 })),
    ).toEqual({
      status: 409,
      code: "busy",
      message: "Busy",
      details: [{ path: "x", message: "y" }],
      data: { a: 1 },
    });
    expect(toErrorBody({ type: "entity.too.large" }).status).toBe(413);
    expect(toErrorBody({ type: "something.else" }).status).toBe(500);
    expect(toErrorBody(new Error("secret internals"))).toEqual({
      status: 500,
      code: "internal_error",
      message: "Internal server error",
    });
    expect(new AppError(418, "teapot", "I'm a teapot").name).toBe("AppError");
  });
});

describe("csv", () => {
  it("quotes text, keeps numbers and neutralises formulas", () => {
    expect(csvField(null)).toBe("");
    expect(csvField(undefined)).toBe("");
    expect(csvField(4.5)).toBe("4.5");
    expect(csvField('Say "hi"')).toBe('"Say ""hi"""');
    for (const formula of ["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"]) {
      expect(csvField(formula)).toBe(`"'${formula}"`);
    }
    expect(
      toCsv([
        ["a", 1],
        [null, "b"],
      ]),
    ).toBe('\uFEFF"a",1\r\n,"b"\r\n');
  });
});

describe("dates", () => {
  it("round-trips calendar dates in UTC", () => {
    expect(toDateString(fromDateString("2026-02-28"))).toBe("2026-02-28");
    expect(fromDateString("2026-01-01").toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});
