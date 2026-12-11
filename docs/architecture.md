# Architecture

## Components

```mermaid
flowchart TB
  subgraph web["apps/web (React 19 SPA)"]
    pages["pages: dashboards, courses, course tabs, admin, report card"]
    client["ApiClient: in-memory access token, single-flight refresh"]
    rq["TanStack Query cache (cleared when the user changes)"]
  end
  subgraph api["apps/api (Express 5)"]
    mw["middleware: helmet, request id + pino, JSON limit, authenticate, requireRole, error handler"]
    routes["routers (zod parsing)"]
    services["services: auth, users, terms, subjects, courses, scheme, activities, grades, progress, reports, dashboard"]
    access["access.ts: courseFor, lockTerm, assertTermWritable"]
  end
  grading["packages/grading"]
  db[("PostgreSQL")]

  pages --> rq --> client -->|/api/v1| mw --> routes --> services
  services --> access
  services --> grading
  services -->|Prisma 7| db
```

## Request lifecycle

1. nginx serves the SPA and forwards `/api/*` to the API container, adding `X-Request-ID` and
   `X-Forwarded-*` headers.
2. Middleware runs in order:
   1. helmet sets the security headers;
   2. a request-scoped pino logger records the request id;
   3. the JSON body parser accepts up to 256 kB;
   4. `Cache-Control: no-store` is set on every `/api/v1` response.
3. `/api/v1/auth` is public. Everything else goes through `authenticate`, which:
   - verifies the JWT;
   - **loads the user from the database**, so a deactivated account or a changed role takes
     effect immediately. The role inside the token is only informational.
4. Admin-only routers add `requireRole("ADMIN")`. Course-scoped handlers call
   `courseFor(db, user, courseId, mode)`, which returns the course or throws:
   - **404** when the user may not even know that the course exists;
   - **403** when the user may see the course but not manage it (a student on a management
     endpoint).
5. The router parses params, query and body with zod and calls a service. Validation failures
   become `400 validation_error`, with one detail per field.
6. Services own their transactions. Errors derive from `AppError` and are serialised by the
   error handler as `{ error: { code, message, details?, data? } }`. Unexpected errors are
   logged and returned as a generic 500.

## Consistency under concurrency

| Situation                                | Mechanism                                                                                                                                                                         |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Parallel enrollments into the last seats | `SELECT … FROM courses … FOR UPDATE`, then count the active enrollments, in one transaction                                                                                       |
| Two teachers editing the same cells      | per-cell `version`: conditional `UPDATE … WHERE version = $seen`, or `INSERT … ON CONFLICT DO NOTHING` for new cells; any miss rolls back the batch → 409 with the current values |
| Grade save vs. term close                | grade writes take `FOR SHARE` on the term row; open/close take `FOR UPDATE`                                                                                                       |
| Renaming categories that swap names      | the scheme is replaced in two phases (temporary names, then final names) inside one transaction                                                                                   |
| Reissuing an activation link             | the previous token row is deleted in the same transaction as the new one is created                                                                                               |
| Refresh token reuse                      | rotation marks the old token as used; presenting a used token revokes the whole token family                                                                                      |

## Data model

The tables are described in the README's [Database design](../README.md#database-design)
section. A few choices worth noting:

- **Composite foreign keys** (`(course_id, activity_id)`, `(course_id, enrollment_id)`,
  `(course_id, category_id)`) make cross-course mix-ups impossible at the storage level. Each
  parent table carries a matching `UNIQUE (course_id, id)`.
- **`grade_audit`** stores old and new values, the reason, the author and the time. A
  `BEFORE UPDATE OR DELETE` trigger raises an error, which makes the table append-only.
  `TRUNCATE` stays available for the test suite's reset.
- **`final_grades`** is a snapshot taken when a term closes. Report cards read closed terms
  from it, never by recomputing.
- **`settings`** is a single row (`CHECK (id = 1)`). It holds the institution's name, scale and
  passing percentage.
- **Time.** All timestamps are UTC. The pg adapter connection pins `TimeZone=UTC`, so the
  server's time zone cannot shift stored instants. Calendar dates (term start and end) are
  `date` columns and are formatted as UTC in the UI.

## Frontend

- **Data fetching.** TanStack Query, with the query keys defined in one module
  (`src/api/queries.ts`). Mutations invalidate the exact keys they affect; course-scoped keys
  share the prefix `["course", id]`.
- **Auth.** The access token lives only in memory. On page load the SPA calls
  `/auth/refresh`, which uses the httpOnly cookie. Concurrent 401 responses share one refresh,
  because refresh tokens are single-use. When the signed-in user changes, the whole query cache
  is cleared, so one person's grades are never shown to the next person on a shared computer.
- **Routing.** react-router. Route guards only improve navigation; the API enforces every
  permission itself.
- **Gradebook state.** Drafts are kept per cell together with the version that was read. The
  set of changes is derived on every render, so a value typed and then restored is not a
  change. A version conflict keeps the drafts on screen and asks the teacher to decide.
- **Charts.** Plain SVG components with a table view, keyboard and hover tooltips, and one
  series colour. Because there are no inline styles, the CSP keeps `style-src 'self'`.

## Deployment

```mermaid
flowchart LR
  user((Browser)) -->|":8080"| web["web: nginx-unprivileged<br/>static bundle, CSP"]
  web -->|"/api → api:3000"| api["api: node (uid 1000)<br/>healthcheck /health"]
  migrate["migrate (one-shot)<br/>prisma migrate deploy"] --> db
  api --> db[("db: postgres:17-alpine<br/>volume pgdata")]
  seed["seed (profile)"] -.-> db
```

- **Images.** Multi-stage builds. The API runtime image contains only production dependencies,
  the compiled `dist/` of the API and the grading package. The web image is nginx serving
  static files.
- **Start-up order.** `db` (healthy) → `migrate` (completed successfully) → `api` (healthy) →
  `web`. The API never migrates on start.
- **Secrets** come from the environment (`.env` for compose); none is baked into an image.
