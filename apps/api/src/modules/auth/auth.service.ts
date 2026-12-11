import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import jwt from "jsonwebtoken";
import type { Env } from "../../config/env.js";
import { UnauthorizedError, ValidationError } from "../../lib/errors.js";
import type { Db, PrismaClient } from "../../lib/prisma.js";
import type { Role } from "../../generated/prisma/enums.js";
import type { ActivateInput, ChangePasswordInput, LoginInput } from "./auth.schemas.js";

export type { Role };

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface Session {
  user: AuthUser;
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  /** Opaque refresh token; sent to the browser only as an httpOnly cookie. */
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface Activation {
  /** Shown once to the administrator; only its SHA-256 is stored. */
  token: string;
  expiresAt: Date;
}

const ISSUER = "edutrack";
const AUDIENCE = "edutrack-api";
const ALGORITHM = "HS256";
const USER_FIELDS = { id: true, email: true, name: true, role: true } as const;
export const INVALID_CREDENTIALS = "Invalid email or password";
export const SESSION_EXPIRED = "Session expired, please sign in again";
export const INVALID_ACTIVATION = "This activation link is invalid or has expired";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export class AuthService {
  // Verified against when the account cannot sign in, so response time does not reveal
  // which emails exist or are active.
  private dummyHash: Promise<string> | undefined;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Pick<
      Env,
      | "JWT_SECRET"
      | "ACCESS_TOKEN_TTL_SECONDS"
      | "REFRESH_TOKEN_TTL_DAYS"
      | "ACTIVATION_TOKEN_TTL_HOURS"
    >,
  ) {}

  async login(input: LoginInput): Promise<Session> {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (!user?.passwordHash || !user.active) {
      this.dummyHash ??= hash("timing-equalisation-placeholder");
      await verify(await this.dummyHash, input.password);
      throw new UnauthorizedError(INVALID_CREDENTIALS);
    }
    if (!(await verify(user.passwordHash, input.password))) {
      throw new UnauthorizedError(INVALID_CREDENTIALS);
    }
    return this.startSession(pick(user), randomUUID());
  }

  /**
   * Issues a one-time activation token (new accounts, or a password reset by an administrator).
   * Any earlier unused token of the person stops working.
   */
  async issueActivation(userId: string, db: Db = this.prisma): Promise<Activation> {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(Date.now() + this.env.ACTIVATION_TOKEN_TTL_HOURS * 3_600_000);
    await db.activationToken.deleteMany({ where: { userId, usedAt: null } });
    await db.activationToken.create({ data: { userId, tokenHash: sha256(token), expiresAt } });
    return { token, expiresAt };
  }

  /** Sets the password from an activation token, ends every other session and signs in. */
  async activate(input: ActivateInput): Promise<Session> {
    const user = await this.prisma.$transaction(async (tx) => {
      const stored = await tx.activationToken.findUnique({
        where: { tokenHash: sha256(input.token) },
        include: { user: true },
      });
      if (!stored?.user.active) throw new UnauthorizedError(INVALID_ACTIVATION);
      // Atomic claim: a token works once, even under concurrent requests.
      const claimed = await tx.activationToken.updateMany({
        where: { id: stored.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (claimed.count === 0) throw new UnauthorizedError(INVALID_ACTIVATION);
      await tx.user.update({
        where: { id: stored.userId },
        data: {
          passwordHash: await hash(input.password),
          activatedAt: stored.user.activatedAt ?? new Date(),
        },
      });
      await tx.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return pick(stored.user);
    });
    return this.startSession(user, randomUUID());
  }

  /** Changes the password and signs out every session, then starts a fresh one. */
  async changePassword(userId: string, input: ChangePasswordInput): Promise<Session> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.passwordHash || !(await verify(user.passwordHash, input.currentPassword))) {
      throw new ValidationError("Request validation failed", [
        { path: "currentPassword", message: "is incorrect" },
      ]);
    }
    if (input.currentPassword === input.newPassword) {
      throw new ValidationError("Request validation failed", [
        { path: "newPassword", message: "must differ from the current password" },
      ]);
    }
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { passwordHash: await hash(input.newPassword) },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
    return this.startSession(pick(user), randomUUID());
  }

  /**
   * Exchanges a refresh token for a new session (rotation). A token can be used once: presenting
   * it again means it was copied, so every token of its family is revoked.
   */
  async refresh(rawToken: string): Promise<Session> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawToken) },
      include: { user: { select: { ...USER_FIELDS, active: true } } },
    });
    if (!stored || stored.revokedAt || !stored.user.active) {
      throw new UnauthorizedError(SESSION_EXPIRED);
    }
    const claimed = await this.prisma.refreshToken.updateMany({
      where: { id: stored.id, usedAt: null, revokedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) {
      await this.revokeFamily(stored.familyId);
      throw new UnauthorizedError(SESSION_EXPIRED);
    }
    if (stored.expiresAt <= new Date()) {
      throw new UnauthorizedError(SESSION_EXPIRED);
    }
    return this.startSession(pick(stored.user), stored.familyId);
  }

  /** Ends the session the refresh token belongs to (all rotations of that sign-in). */
  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawToken) },
      select: { familyId: true },
    });
    if (stored) {
      await this.revokeFamily(stored.familyId);
    }
  }

  /** Revokes every session of a person (deactivation, role-sensitive changes). */
  async revokeAll(userId: string, db: Db = this.prisma): Promise<void> {
    await db.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Verifies an access token and loads the user, so deactivated accounts lose access on their
   * next request rather than when the token expires.
   */
  async authenticate(token: string): Promise<AuthUser> {
    let subject: string | undefined;
    try {
      const payload = jwt.verify(token, this.env.JWT_SECRET, {
        algorithms: [ALGORITHM],
        issuer: ISSUER,
        audience: AUDIENCE,
      });
      if (typeof payload !== "string") subject = payload.sub;
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        throw new UnauthorizedError("Token has expired");
      }
      throw new UnauthorizedError("Invalid token");
    }
    if (!subject || !/^[0-9a-f-]{36}$/i.test(subject)) {
      throw new UnauthorizedError("Invalid token");
    }
    const user = await this.prisma.user.findUnique({
      where: { id: subject },
      select: { ...USER_FIELDS, active: true },
    });
    if (!user?.active) {
      throw new UnauthorizedError("Invalid token");
    }
    return pick(user);
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async startSession(user: AuthUser, familyId: string): Promise<Session> {
    const refreshToken = randomBytes(32).toString("base64url");
    const refreshExpiresAt = new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: sha256(refreshToken),
        expiresAt: refreshExpiresAt,
      },
    });
    const accessToken = jwt.sign({ role: user.role }, this.env.JWT_SECRET, {
      algorithm: ALGORITHM,
      subject: user.id,
      issuer: ISSUER,
      audience: AUDIENCE,
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
    });
    return {
      user,
      accessToken,
      tokenType: "Bearer",
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
      refreshExpiresAt,
    };
  }
}

function pick(user: AuthUser): AuthUser {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}
