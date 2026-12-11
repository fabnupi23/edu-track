import { Router, type CookieOptions, type RequestHandler, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { Env } from "../../config/env.js";
import { currentUser } from "../../http/middleware/authenticate.js";
import { parse } from "../../lib/validation.js";
import { activateSchema, changePasswordSchema, loginSchema } from "./auth.schemas.js";
import type { AuthService, Session } from "./auth.service.js";

export const REFRESH_COOKIE = "edutrack_refresh";

export function authRouter(
  auth: AuthService,
  requireAuth: RequestHandler,
  env: Pick<Env, "AUTH_RATE_LIMIT" | "AUTH_RATE_LIMIT_WINDOW_MS" | "COOKIE_SECURE">,
): Router {
  const router = Router();
  // Throttles credential stuffing and activation-token guessing per client IP.
  const limiter = rateLimit({
    windowMs: env.AUTH_RATE_LIMIT_WINDOW_MS,
    limit: env.AUTH_RATE_LIMIT,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res, _next, options) => {
      res.status(options.statusCode).json({
        error: { code: "rate_limited", message: "Too many attempts, please try again later" },
      });
    },
  });

  // The refresh token lives only in this cookie: httpOnly (no JavaScript access), SameSite=Strict
  // (never sent cross-site, which also blocks CSRF) and scoped to the auth endpoints.
  const cookieOptions: CookieOptions = {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: "strict",
    path: "/api/v1/auth",
  };

  const sendSession = (res: Response, session: Session) => {
    res
      .cookie(REFRESH_COOKIE, session.refreshToken, {
        ...cookieOptions,
        expires: session.refreshExpiresAt,
      })
      .set("Cache-Control", "no-store")
      .json({
        user: session.user,
        accessToken: session.accessToken,
        tokenType: session.tokenType,
        expiresIn: session.expiresIn,
      });
  };

  const refreshCookie = (cookies: unknown): string | undefined => {
    const value = (cookies as Record<string, unknown> | undefined)?.[REFRESH_COOKIE];
    return typeof value === "string" && value.length > 0 && value.length <= 128 ? value : undefined;
  };

  router.post("/login", limiter, async (req, res) => {
    sendSession(res, await auth.login(parse(loginSchema, req.body)));
  });

  router.post("/activate", limiter, async (req, res) => {
    sendSession(res, await auth.activate(parse(activateSchema, req.body)));
  });

  router.post("/change-password", requireAuth, limiter, async (req, res) => {
    const input = parse(changePasswordSchema, req.body);
    sendSession(res, await auth.changePassword(currentUser(req).id, input));
  });

  router.post("/refresh", async (req, res) => {
    const token = refreshCookie(req.cookies);
    try {
      sendSession(res, await auth.refresh(token ?? ""));
    } catch (error) {
      res.clearCookie(REFRESH_COOKIE, cookieOptions);
      throw error;
    }
  });

  router.post("/logout", async (req, res) => {
    await auth.logout(refreshCookie(req.cookies));
    res.clearCookie(REFRESH_COOKIE, cookieOptions).status(204).end();
  });

  router.get("/me", requireAuth, (req, res) => {
    res.json(currentUser(req));
  });

  return router;
}
