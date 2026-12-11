/**
 * Where to go after signing in. Only same-site paths are accepted ("/x", never "//evil.com"
 * or "https://..."), so the parameter cannot be abused as an open redirect.
 */
export function safeNext(next: string | null): string {
  // A leading "/" not followed by "/" or "\" (browsers treat "/\host" like "//host").
  return next &&
    /^\/(?![/\\])/.test(next) &&
    !next.startsWith("/login") &&
    !next.startsWith("/activate")
    ? next
    : "/";
}
