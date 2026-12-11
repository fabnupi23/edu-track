import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { REFRESH_COOKIE } from "../../src/modules/auth/auth.routes.js";
import {
  PASSWORD,
  bearer,
  createAccount,
  createTestContext,
  login,
  refreshCookieFrom,
  signToken,
  type TestContext,
} from "../support/context.js";

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
});

const refresh = (cookie: string) =>
  request(ctx.app).post("/api/v1/auth/refresh").set("Cookie", `${REFRESH_COOKIE}=${cookie}`);

describe("login", () => {
  it("returns an access token and sets the refresh token as an httpOnly, SameSite=Strict cookie", async () => {
    const teacher = await createAccount(ctx, "TEACHER");
    const res = await login(ctx.app, teacher.email.toUpperCase()).expect(200);
    expect(res.body).toMatchObject({
      user: { id: teacher.id, email: teacher.email, role: "TEACHER" },
      tokenType: "Bearer",
      expiresIn: 900,
    });
    expect(res.body.user).not.toHaveProperty("passwordHash");
    expect(res.headers["cache-control"]).toBe("no-store");
    const cookie = [res.headers["set-cookie"]].flat().join(";");
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);

    const me = await request(ctx.app)
      .get("/api/v1/auth/me")
      .set({ Authorization: `Bearer ${res.body.accessToken}` })
      .expect(200);
    expect(me.body).toEqual({
      id: teacher.id,
      email: teacher.email,
      name: teacher.name,
      role: "TEACHER",
    });
  });

  it("answers the same 401 for a wrong password, an unknown email, a pending and an inactive account", async () => {
    const active = await createAccount(ctx, "STUDENT");
    const inactive = await createAccount(ctx, "STUDENT", { active: false });
    const pending = await ctx.services.users.create({
      email: "pending@test.edu",
      name: "Pending",
      role: "TEACHER",
      department: null,
    });
    const attempts = [
      login(ctx.app, active.email, "wrong-password-123"),
      login(ctx.app, "nobody@test.edu"),
      login(ctx.app, pending.user.email),
      login(ctx.app, inactive.email),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(401);
      expect(res.body.error).toMatchObject({
        code: "unauthorized",
        message: "Invalid email or password",
      });
    }
  });

  it("validates the body", async () => {
    const res = await request(ctx.app)
      .post("/api/v1/auth/login")
      .send({ email: "nope" })
      .expect(400);
    expect(res.body.error.code).toBe("validation_error");
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual([
      "email",
      "password",
    ]);
  });

  it("is rate limited per client", async () => {
    const limited = await createTestContext({ env: { AUTH_RATE_LIMIT: "2" } });
    try {
      await login(limited.app, "a@test.edu").expect(401);
      await login(limited.app, "a@test.edu").expect(401);
      const res = await login(limited.app, "a@test.edu").expect(429);
      expect(res.body.error.code).toBe("rate_limited");
    } finally {
      await limited.close();
    }
  });
});

describe("access tokens", () => {
  it("rejects missing, malformed, expired and foreign tokens", async () => {
    const user = await createAccount(ctx, "STUDENT");
    await request(ctx.app).get("/api/v1/auth/me").expect(401);
    await request(ctx.app).get("/api/v1/auth/me").set("Authorization", "Basic abc").expect(401);
    await request(ctx.app)
      .get("/api/v1/auth/me")
      .set("Authorization", "Bearer not-a-jwt")
      .expect(401);
    const expired = await request(ctx.app)
      .get("/api/v1/auth/me")
      .set({ Authorization: `Bearer ${signToken(user.id, -10)}` })
      .expect(401);
    expect(expired.body.error.message).toBe("Token has expired");
    // Valid signature, but for a subject that does not exist.
    await request(ctx.app)
      .get("/api/v1/auth/me")
      .set({ Authorization: `Bearer ${signToken("00000000-0000-4000-8000-000000000000")}` })
      .expect(401);
    await request(ctx.app)
      .get("/api/v1/auth/me")
      .set({ Authorization: `Bearer ${signToken("not-a-uuid")}` })
      .expect(401);
  });

  it("stop working as soon as the account is deactivated", async () => {
    const admin = await createAccount(ctx, "ADMIN");
    const student = await createAccount(ctx, "STUDENT");
    await request(ctx.app).get("/api/v1/auth/me").set(bearer(student)).expect(200);
    await request(ctx.app)
      .patch(`/api/v1/users/${student.id}`)
      .set(bearer(admin))
      .send({ active: false })
      .expect(200);
    await request(ctx.app).get("/api/v1/auth/me").set(bearer(student)).expect(401);
  });
});

describe("refresh tokens", () => {
  it("rotate on every use and revoke the whole family when a used token is replayed", async () => {
    const user = await createAccount(ctx, "TEACHER");
    const first = refreshCookieFrom(
      (await login(ctx.app, user.email).expect(200)).headers["set-cookie"],
    );
    const rotated = await refresh(first).expect(200);
    const second = refreshCookieFrom(rotated.headers["set-cookie"]);
    expect(second).not.toBe(first);

    // Replaying the first token signals theft: it fails and takes the newest one down with it.
    await refresh(first).expect(401);
    const res = await refresh(second).expect(401);
    expect(res.body.error.message).toBe("Session expired, please sign in again");
    expect([res.headers["set-cookie"]].flat().join(";")).toMatch(/edutrack_refresh=;/);
  });

  it("fail without a cookie, after expiry, after logout and for deactivated accounts", async () => {
    await request(ctx.app).post("/api/v1/auth/refresh").expect(401);

    const user = await createAccount(ctx, "STUDENT");
    const cookie = refreshCookieFrom((await login(ctx.app, user.email)).headers["set-cookie"]);
    await ctx.prisma.refreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await refresh(cookie).expect(401);

    const again = refreshCookieFrom((await login(ctx.app, user.email)).headers["set-cookie"]);
    await request(ctx.app)
      .post("/api/v1/auth/logout")
      .set("Cookie", `${REFRESH_COOKIE}=${again}`)
      .expect(204);
    await refresh(again).expect(401);
    // Logging out without a cookie, or with an unknown one, is harmless.
    await request(ctx.app).post("/api/v1/auth/logout").expect(204);
    await request(ctx.app)
      .post("/api/v1/auth/logout")
      .set("Cookie", `${REFRESH_COOKIE}=unknown`)
      .expect(204);

    const third = refreshCookieFrom((await login(ctx.app, user.email)).headers["set-cookie"]);
    await ctx.prisma.user.update({ where: { id: user.id }, data: { active: false } });
    await refresh(third).expect(401);
  });
});

describe("account activation", () => {
  it("lets a new person set a password once with the token an administrator received", async () => {
    const admin = await createAccount(ctx, "ADMIN");
    const created = await request(ctx.app)
      .post("/api/v1/users")
      .set(bearer(admin))
      .send({
        email: "New.Teacher@Test.edu",
        name: "New Teacher",
        role: "TEACHER",
        department: "Math",
      })
      .expect(201);
    expect(created.body.user).toMatchObject({ email: "new.teacher@test.edu", status: "pending" });
    const { token } = created.body.activation as { token: string };
    // Only the hash is stored.
    const stored = await ctx.prisma.activationToken.findFirstOrThrow();
    expect(stored.tokenHash).not.toContain(token);
    expect(stored.tokenHash).toHaveLength(64);

    await login(ctx.app, "new.teacher@test.edu").expect(401);
    const activated = await request(ctx.app)
      .post("/api/v1/auth/activate")
      .send({ token, password: "a-brand-new-passphrase" })
      .expect(200);
    expect(activated.body.user.role).toBe("TEACHER");
    refreshCookieFrom(activated.headers["set-cookie"]);
    await login(ctx.app, "new.teacher@test.edu", "a-brand-new-passphrase").expect(200);

    // Single use.
    await request(ctx.app)
      .post("/api/v1/auth/activate")
      .send({ token, password: "another-passphrase-42" })
      .expect(401);
    const user = await request(ctx.app)
      .get(`/api/v1/users/${activated.body.user.id}`)
      .set(bearer(admin));
    expect(user.body.status).toBe("active");
  });

  it("works as a password reset that signs out every existing session", async () => {
    const admin = await createAccount(ctx, "ADMIN");
    const student = await createAccount(ctx, "STUDENT");
    const cookie = refreshCookieFrom((await login(ctx.app, student.email)).headers["set-cookie"]);
    const first = await request(ctx.app)
      .post(`/api/v1/users/${student.id}/activation`)
      .set(bearer(admin))
      .expect(201);
    const second = await request(ctx.app)
      .post(`/api/v1/users/${student.id}/activation`)
      .set(bearer(admin))
      .expect(201);
    // Issuing a new link invalidates the previous one.
    await request(ctx.app)
      .post("/api/v1/auth/activate")
      .send({ token: first.body.token, password: "reset-passphrase-123" })
      .expect(401);
    await request(ctx.app)
      .post("/api/v1/auth/activate")
      .send({ token: second.body.token, password: "reset-passphrase-123" })
      .expect(200);
    await refresh(cookie).expect(401);
    await login(ctx.app, student.email).expect(401);
    await login(ctx.app, student.email, "reset-passphrase-123").expect(200);
  });

  it("rejects expired tokens, weak passwords and inactive accounts", async () => {
    const admin = await createAccount(ctx, "ADMIN");
    const { user, activation } = await ctx.services.users.create({
      email: "late@test.edu",
      name: "Late",
      role: "STUDENT",
      studentCode: "S-LATE",
      department: null,
    });
    const weak = await request(ctx.app)
      .post("/api/v1/auth/activate")
      .send({ token: activation.token, password: "short" })
      .expect(400);
    expect(weak.body.error.details[0].path).toBe("password");
    await request(ctx.app)
      .post("/api/v1/auth/activate")
      .send({ token: activation.token, password: "aaaaaaaaaaaaaaaa" })
      .expect(400);

    await ctx.prisma.activationToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
    const expired = await request(ctx.app)
      .post("/api/v1/auth/activate")
      .send({ token: activation.token, password: "a-valid-passphrase-1" })
      .expect(401);
    expect(expired.body.error.message).toMatch(/invalid or has expired/);

    const fresh = await ctx.services.users.reissueActivation(user.id);
    await request(ctx.app)
      .patch(`/api/v1/users/${user.id}`)
      .set(bearer(admin))
      .send({ active: false })
      .expect(200);
    await request(ctx.app)
      .post("/api/v1/auth/activate")
      .send({ token: fresh.token, password: "a-valid-passphrase-1" })
      .expect(401);
    // An inactive account cannot get a new link until it is reactivated.
    const blocked = await request(ctx.app)
      .post(`/api/v1/users/${user.id}/activation`)
      .set(bearer(admin))
      .expect(409);
    expect(blocked.body.error.message).toMatch(/Reactivate/);
  });
});

describe("change password", () => {
  it("requires the current password, a different new one, and signs out other sessions", async () => {
    const user = await createAccount(ctx, "TEACHER");
    const other = refreshCookieFrom((await login(ctx.app, user.email)).headers["set-cookie"]);
    const send = (body: object) =>
      request(ctx.app).post("/api/v1/auth/change-password").set(bearer(user)).send(body);

    const wrong = await send({
      currentPassword: "nope",
      newPassword: "a-new-passphrase-99",
    }).expect(400);
    expect(wrong.body.error.details[0]).toEqual({
      path: "currentPassword",
      message: "is incorrect",
    });
    const same = await send({ currentPassword: PASSWORD, newPassword: PASSWORD }).expect(400);
    expect(same.body.error.details[0].path).toBe("newPassword");

    const ok = await send({ currentPassword: PASSWORD, newPassword: "a-new-passphrase-99" }).expect(
      200,
    );
    refreshCookieFrom(ok.headers["set-cookie"]);
    await refresh(other).expect(401);
    await login(ctx.app, user.email).expect(401);
    await login(ctx.app, user.email, "a-new-passphrase-99").expect(200);
  });

  it("requires authentication", async () => {
    await request(ctx.app)
      .post("/api/v1/auth/change-password")
      .send({ currentPassword: "x", newPassword: "a-new-passphrase-99" })
      .expect(401);
  });
});
