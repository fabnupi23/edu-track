# Security

## Assets and threats

| Asset                                | Threat                                                         | Controls                                                                                                                               |
| ------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Grades not yet released              | A student reads them, directly or by inference from an average | Student view built from released activities only; integration tests check progress, dashboard, averages and report card                |
| Grade integrity                      | Silent overwrite, tampering, lost history                      | Per-cell versions, atomic batches, a required reason for changes to released grades, an append-only audit trigger, frozen final grades |
| Accounts                             | Credential stuffing, weak passwords set by others, link theft  | Rate limits, argon2id, no admin-set passwords, single-use expiring tokens stored as hashes                                             |
| Sessions                             | XSS token theft, CSRF, stolen refresh token                    | Access token in memory only, strict CSP, `SameSite=Strict` httpOnly cookie, rotation with family revocation                            |
| Other teachers' courses and students | Horizontal privilege escalation                                | `courseFor()` on every course-scoped call; 404 for courses the user may not see; authorization matrix test                             |
| Exports                              | CSV formula injection                                          | Risky leading characters neutralised; every text field quoted                                                                          |

## Authentication

- **No public registration.** An administrator creates the account and receives an activation
  token:
  - 256 random bits, base64url-encoded;
  - stored only as a SHA-256 hash;
  - expires after `ACTIVATION_TOKEN_TTL_HOURS`;
  - single-use, and issuing a new token deletes the previous one.
- **The token travels in the URL fragment** (`/activate#token=…`). Browsers do not send the
  fragment to servers, so it never reaches access logs or `Referer` headers. After activation
  the SPA replaces the URL.
- **Activation:**
  - sets the password (12–128 characters, hashed with argon2id);
  - revokes any existing sessions;
  - signs the person in.
- **Sign-in errors** never reveal whether an email exists. Pending and deactivated accounts get
  the same message as a wrong password.
- **Rate limits.** `/auth/login` and `/auth/activate` are limited per IP. `TRUST_PROXY` must
  match the real proxy hops so the limit applies to the client's address, not to nginx.

## Sessions

- **Access token:**
  - HS256 JWT signed with `JWT_SECRET`, at least 32 characters;
  - 15 minutes by default;
  - kept only in memory by the SPA, never in `localStorage`.
- **Refresh token:**
  - random, stored as a hash;
  - sent as the cookie `edutrack_refresh`: httpOnly, `SameSite=Strict`, `Secure` in production,
    `Path=/api/v1/auth`;
  - rotated on every refresh. Presenting an already-rotated token is treated as theft: the
    whole family is revoked and the user must sign in again.
- **Revoking every session.** Changing the password or deactivating the account revokes all of
  the user's refresh tokens.
- **Deactivation is immediate.** `authenticate` loads the user from the database on every
  request, so a deactivated account is rejected even while its access token is still valid.

## Authorization

- **Admin-only routers:** users, terms, subjects, settings writes, course and enrollment
  management.
- **Course-scoped endpoints** go through `courseFor(db, user, courseId, "view" | "manage")`:
  - an admin gets every course;
  - a teacher gets only courses they teach (otherwise 404);
  - a student gets only courses with an enrollment (otherwise 404), and a 403 on `manage`.
- **Report cards:** a student can read only their own (404 for anyone else's); teachers get a
  403; administrators can read any.
- **Matrix test.** `tests/integration/authorization.test.ts` runs 99 combinations of role and
  endpoint, so a new endpoint without a check is caught.

## Input and output

- Every request is validated with zod (bodies, params and query strings), with unknown fields
  stripped. JSON bodies are limited to 256 kB.
- The database backs the validation with CHECK constraints and composite foreign keys.
- Error responses never include stack traces or SQL. Unexpected errors are logged with the
  request id and returned as a generic 500.
- Logs redact authorization headers, cookies, tokens and password fields.
- CSV export prefixes any cell starting with `=`, `+`, `-`, `@`, tab or carriage return with `'`,
  and quotes every text field.
- Every `/api/v1` response is sent with `Cache-Control: no-store`.

## Browser hardening

The nginx Content-Security-Policy is:

```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:;
connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none';
frame-ancestors 'none'; form-action 'self'
```

- **No exceptions.** The app has no inline scripts and no `style` attributes. The saved theme
  is applied from the bundle before the first paint, not from an inline script.
- **Tested.** `vite preview` sends the same policy, and the Playwright tests fail on any CSP
  violation.
- **Other headers:** `X-Content-Type-Options: nosniff`, `Referrer-Policy`,
  `Permissions-Policy`, and helmet's defaults on the API.

## Secrets and supply chain

- Secrets live only in environment variables. `.env` files are git-ignored, and only
  `.env.example` and `.env.docker.example` are committed, with placeholders.
- CI generates throwaway secrets for each run and masks them in the logs.
- CI runs `npm audit --audit-level=high`. npm 11's `allowScripts` lists the only packages that
  may run install scripts.
- Containers:
  - the API runs as the `node` user and the web container as nginx-unprivileged;
  - the compose smoke test asserts that neither runs as uid 0.

## Known limitations

- There is no multi-factor authentication and no account lockout beyond the per-IP rate limit.
- Activation links are delivered by the administrator, not by email, so their secrecy depends
  on the channel the administrator uses.
- The audit trail is append-only at the database level, but a database superuser could still
  drop the trigger. For stronger guarantees, ship the audit log to external storage.
