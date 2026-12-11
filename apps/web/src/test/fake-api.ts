import type { AuthUser, Session } from "../api/types";

export type Handler = (
  body: unknown,
  match: RegExpMatchArray,
) => { status?: number; body?: unknown };
export interface Call {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

const json = (status: number, body?: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body ?? {}), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** `{ error: {...} }` body as the API sends it. */
export const apiError = (status: number, code: string, message: string, extra: object = {}) => ({
  status,
  body: { error: { code, message, ...extra } },
});

/**
 * Minimal in-memory stand-in for the EduTrack REST API, used to render real pages in tests.
 * Routes are "METHOD /regex" strings without the "/api/v1" prefix (query string included).
 * Unknown routes answer 404 like the real API. Successful sign-in responses start a session that
 * the refresh endpoint then returns, as the cookie would.
 */
export function fakeApi(
  routes: Record<string, Handler>,
  options: { session?: Session | null } = {},
) {
  const calls: Call[] = [];
  let session = options.session ?? null;

  const fetchImpl: typeof fetch = (input, init = {}) => {
    const raw = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    const url = new URL(raw, "http://localhost");
    const path = url.pathname.replace(/^\/api\/v1/, "") + url.search;
    const method = (init.method ?? "GET").toUpperCase();
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ method, path, body, headers });

    if (method === "POST" && path === "/auth/refresh") {
      return Promise.resolve(
        session
          ? json(200, session)
          : json(401, { error: { code: "unauthorized", message: "Session expired" } }),
      );
    }
    if (method === "POST" && path === "/auth/logout") {
      session = null;
      return Promise.resolve(json(204));
    }
    for (const [route, handler] of Object.entries(routes)) {
      const [routeMethod, pattern] = route.split(" ");
      const match = path.match(new RegExp(`^${pattern}$`));
      if (routeMethod === method && match) {
        const result = handler(body, match);
        if (
          /^\/auth\/(login|activate|change-password)$/.test(path) &&
          (result.status ?? 200) < 300
        ) {
          session = result.body as Session;
        }
        return Promise.resolve(json(result.status ?? 200, result.body));
      }
    }
    return Promise.resolve(
      json(404, { error: { code: "not_found", message: `No fake for ${method} ${path}` } }),
    );
  };

  return {
    fetchImpl,
    calls,
    /** Calls matching a method and an exact path. */
    callsTo: (method: string, path: string) =>
      calls.filter((c) => c.method === method && c.path === path),
  };
}

export const sessionFor = (user: AuthUser): Session => ({
  user,
  accessToken: `token-${user.id.slice(0, 4)}`,
  tokenType: "Bearer",
  expiresIn: 900,
});
