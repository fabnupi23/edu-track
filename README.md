# EduTrack

[![CI](https://github.com/fabnupi23/edu-track/actions/workflows/ci.yml/badge.svg)](https://github.com/fabnupi23/edu-track/actions/workflows/ci.yml)
![React](https://img.shields.io/badge/React-19-61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6)
![Express](https://img.shields.io/badge/Express-5-000000)
![Node.js](https://img.shields.io/badge/node-22%20%7C%2024-339933)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma%207-336791)
![License](https://img.shields.io/badge/license-MIT-green)

**EduTrack is an academic management platform for schools and universities.** Administrators
run terms, subjects, courses, people and enrollment. Teachers keep a weighted gradebook and
decide when students see each grade. Students follow their progress and print their report
card. It is built with React, TypeScript, Node.js, Express and PostgreSQL.

The work went into the parts that make grading trustworthy, not only into the screens:

- **Exact grades.** Integer fixed-point arithmetic with one rounding step, checked by
  property-based tests.
- **Visibility.** Grades students cannot see yet never leak, not even through an average.
- **No lost edits.** Two teachers editing the same gradebook never overwrite each other
  silently.
- **Audit trail.** Every grade change is recorded in an append-only history that the
  database itself protects.
- **Final grades are frozen.** Once a term closes, its final grades cannot change.

![The teacher's gradebook: unsaved edits highlighted, a reason required for already-released grades](docs/screenshots/gradebook.png)

---

## Table of contents

1. [Objectives](#objectives)
2. [Features](#features)
3. [Architecture](#architecture)
4. [Technology stack](#technology-stack)
5. [Getting started](#getting-started)
6. [Configuration](#configuration)
7. [API overview](#api-overview)
8. [Screenshots](#screenshots)
9. [Database design](#database-design)
10. [Security](#security)
11. [Testing and quality](#testing-and-quality)
12. [Project structure](#project-structure)
13. [Design decisions](#design-decisions)
14. [Limitations and roadmap](#limitations-and-roadmap)
15. [License](#license)

---

## Objectives

- Model a real academic year:
  - terms that move from draft to open to closed;
  - subjects taught as course sections;
  - enrollment with a capacity limit;
  - grading categories with weights.
- Compute course grades **exactly** and explain them: per category, for the current grade
  (graded work only) and for the projected grade (missing work counts as zero).
- Give students only what they should see, and make every change to a grade **accountable**.
- Stay correct under concurrency:
  - parallel enrollments into the last seat;
  - two teachers editing one gradebook;
  - a term closing while someone is saving grades.
- Ship like a product: role-based dashboards, accessible charts, reports and CSV export,
  Docker, CI and end-to-end tests.

## Features

**Administrators**

- **People:** create accounts for students, teachers and administrators.
  - There is no public sign-up. Each person receives a **one-time activation link** to choose
    their own password; the link expires after 72 h and only the latest one works.
  - Accounts can be deactivated (which signs the person out everywhere) and reactivated.
  - A new link resets a forgotten password.
- **Terms:** Draft → Open → Closed.
  - Closing first checks every course: its weights must add up to 100 %, and every published
    activity must be released to students.
  - If a course is not ready, closing lists what to fix. Otherwise it records each student's
    final grade and makes the term read-only.
- **Subjects, courses and enrollment:** sections with a capacity limit, a student search to
  enroll students, and withdrawal that keeps the grades.
- **Settings:** the institution's name, its grading scale (0–5.0 by default) and the passing
  percentage (60 % by default).
- **Dashboard:** counts, seats taken per course, pass rate per subject in the last closed term,
  and term overview.

**Teachers**

- **Grading scheme:** weighted categories (Exams 40 %, Assignments 40 %, …) with an exact
  running total.
- **Activities:** draft → published → grades released.
  - Unpublishing or deleting an activity is refused once it has grades.
- **Gradebook:** a spreadsheet-style grid.
  - Type a score, `EX` to excuse the work, or clear the cell; `Enter` moves down and `Esc`
    undoes the cell.
  - Only the cells that really changed are sent, all in one atomic save.
  - Changing a grade students can already see requires a **reason**.
  - If a colleague changed the same cell meanwhile, nothing is saved. The teacher then decides
    for each such cell whether to keep their value or use the colleague's.
- **Course report:**
  - the distribution of current grades, with the passing line;
  - students at risk: below passing with at least 30 % of the grade already decided;
  - per-activity statistics;
  - a CSV export of the gradebook.
- **Change history:** who changed which grade, from what to what, when and why.
- **Dashboard:** work still to grade, students at risk across courses, deadlines in the next
  two weeks.

**Students**

- **Dashboard:** current grade per course (on the scale and as a percentage, with pass/fail in
  words), completion, deadlines and recently released grades.
- **Course progress:** per-category standing and every activity with its score and feedback,
  counting **released grades only**.
- **Report card:** every term, final grades for closed terms, credits earned and a
  credit-weighted average. It is printable.

**Everyone:** light and dark themes (system default or chosen), keyboard-accessible tabs, charts
with a table view, and status shown with an icon and a word, never by colour alone.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    SPA["React 19 SPA<br/>TanStack Query · react-router"]
  end
  subgraph Web["web container (nginx, unprivileged)"]
    NG["static bundle + strict CSP<br/>proxy /api"]
  end
  subgraph API["api container (Node, non-root)"]
    EX["Express 5<br/>auth · access control · validation (zod)"]
    SV["services<br/>terms · courses · gradebook · progress · reports · dashboard"]
    GR["@edutrack/grading<br/>exact weighted grades (BigInt ratios)"]
  end
  DB[("PostgreSQL 17<br/>CHECKs · composite FKs<br/>append-only audit trigger")]

  SPA -- "same origin: JSON + httpOnly refresh cookie" --> NG
  NG -- "/api/v1/*" --> EX
  EX --> SV
  SV --> GR
  SV -- "Prisma 7 (pg adapter, UTC)" --> DB
```

- **Monorepo** (npm workspaces) with three packages:
  - `packages/grading` holds the grade arithmetic. It has no I/O, is 100 % line-covered and is
    property-tested;
  - `apps/api` is the REST API;
  - `apps/web` is the single-page app.
- **One origin.** nginx serves the bundle and proxies `/api`. The refresh cookie stays
  first-party (`SameSite=Strict`, path `/api/v1/auth`), the CSP can be `connect-src 'self'`,
  and no CORS is needed.
- **Authorization in one place.** `courseFor(user, courseId, "view" | "manage")` decides:
  - an administrator gets every course;
  - a teacher gets only their own courses (anyone else's is a 404, so its existence is not
    revealed);
  - a student gets only courses they are enrolled in, and a 403 on management actions.
- **Database invariants.** Rules that must never break live in PostgreSQL, not only in code:
  CHECK constraints, composite foreign keys and a trigger.

More detail: [docs/architecture.md](docs/architecture.md) · grading model:
[docs/grading.md](docs/grading.md) · security: [docs/security.md](docs/security.md).

## Technology stack

| Layer    | Technology                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------- |
| Frontend | React 19, TypeScript (strict), Vite 8, TanStack Query 5, react-router, hand-written SVG charts |
| Backend  | Node.js 22/24, Express 5, zod 4, Prisma 7 (`@prisma/adapter-pg`), argon2id, JWT (HS256), pino  |
| Grading  | `@edutrack/grading`: BigInt rational arithmetic, fixed-point units                             |
| Database | PostgreSQL 17                                                                                  |
| Testing  | Vitest 5, fast-check (property-based), supertest, Testing Library, Playwright                  |
| Delivery | Docker (multi-stage, non-root), nginx (unprivileged), docker compose, GitHub Actions CI        |
| Quality  | ESLint 10 + typescript-eslint, Prettier, `npm audit` in CI                                     |

## Getting started

### Option A: Docker compose (full stack)

```bash
cp .env.docker.example .env
# Edit .env: set POSTGRES_PASSWORD and JWT_SECRET to random values
docker compose up -d --build
# Optional demo school (needs DEMO_PASSWORD in .env):
docker compose --profile seed run --rm seed
# Or create the first administrator instead (prints a one-time activation link token):
docker compose run --rm api node dist/scripts/create-admin.js --email you@school.edu --name "Your Name"
```

Open <http://localhost:8080>. With demo data, sign in as `admin@edutrack.demo`,
`carlos@edutrack.demo` (teacher) or `valentina@edutrack.demo` (student), using
`DEMO_PASSWORD`.

### Option B: Local Node.js (development)

Requirements: Node.js 22+ and a PostgreSQL database. CONTRIBUTING.md shows how to run a
throwaway local cluster.

```bash
npm install
cp apps/api/.env.example apps/api/.env      # then fill in DATABASE_URL and JWT_SECRET
npm run build:grading
npm run prisma:generate
npm run db:migrate -w apps/api
npm run db:seed -w apps/api                 # optional demo school (needs DEMO_PASSWORD)
npm run dev:api                             # http://localhost:3000 (Swagger UI at /docs)
npm run dev:web                             # http://localhost:5173 (proxies /api)
```

The demo school contains:

- three terms (closed, open, draft) and six subjects;
- four teachers and 24 students with realistic, varied performance;
- one pending account.

In the open term, the newest assignment is graded but not yet released, and two late
submissions are still ungraded.

## Configuration

All settings are environment variables, validated at start-up (the API refuses to start with an
invalid value). See [apps/api/.env.example](apps/api/.env.example).

| Variable                     | Default      | Purpose                                                  |
| ---------------------------- | ------------ | -------------------------------------------------------- |
| `DATABASE_URL`               | —            | PostgreSQL connection string                             |
| `JWT_SECRET`                 | —            | HS256 signing key, at least 32 characters                |
| `ACCESS_TOKEN_TTL_SECONDS`   | `900`        | Access token lifetime (kept in memory by the SPA)        |
| `REFRESH_TOKEN_TTL_DAYS`     | `14`         | Refresh token lifetime (rotated on every use)            |
| `ACTIVATION_TOKEN_TTL_HOURS` | `72`         | Lifetime of activation / password-reset links            |
| `COOKIE_SECURE`              | prod: `true` | `Secure` flag of the refresh cookie                      |
| `AUTH_RATE_LIMIT`            | `20`         | Sign-in / activation attempts per IP per window          |
| `TRUST_PROXY`                | `0`          | Proxy hops to trust for the client IP (`1` behind nginx) |
| `CORS_ORIGINS`               | empty        | Only needed when the SPA is served from another origin   |
| `LOG_LEVEL`                  | `info`       | pino log level (tokens and passwords are redacted)       |

## API overview

REST under `/api/v1`, JSON in and out, errors as
`{ "error": { "code", "message", "details?", "data?" } }`. The full OpenAPI 3.1 document is
served at `/openapi.json` and in Swagger UI at `/docs`. The request schemas there are generated
from the same zod schemas the API validates with. Endpoint reference:
[docs/api.md](docs/api.md).

| Area      | Endpoints                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------- |
| Auth      | `POST /auth/login` · `/auth/activate` · `/auth/refresh` · `/auth/logout` · `/auth/change-password` · `GET /auth/me` |
| People    | `GET/POST /users` · `GET/PATCH /users/:id` · `POST /users/:id/activation` (admin)                                   |
| Catalogue | `/terms` (+ `/open`, `/close`) · `/subjects` · `/settings`                                                          |
| Courses   | `/courses` · `/courses/:id/enrollments` (+ `/withdraw`)                                                             |
| Gradebook | `GET/PUT /courses/:id/categories` · `/courses/:id/activities` (+ `/publish`, `/unpublish`, `/release`)              |
|           | `GET/PUT /courses/:id/gradebook` · `GET /courses/:id/grade-history`                                                 |
| Progress  | `GET /courses/:id/progress` · `GET /students/:id/report-card`                                                       |
| Reports   | `GET /courses/:id/report` · `GET /courses/:id/gradebook.csv` · `GET /dashboard`                                     |

Saving grades is one atomic batch with optimistic concurrency:

```http
PUT /api/v1/courses/{id}/gradebook
{ "reason": "Re-marked question 4",
  "changes": [{ "activityId": "…", "enrollmentId": "…", "points": 17.5, "excused": false, "version": 3 }] }

409 { "error": { "code": "version_conflict", "message": "…",
                 "data": { "conflicts": [{ "activityId": "…", "enrollmentId": "…", "current": { "points": 16, "version": 4, … } }] } } }
```

## Screenshots

|                                                                                               |                                                                       |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| ![Administrator dashboard](docs/screenshots/admin-dashboard.png)                              | ![Teacher dashboard](docs/screenshots/teacher-dashboard.png)          |
| **Administrator**: counts, seats taken, pass rates by subject, terms                          | **Teacher**: work to grade, students at risk, deadlines               |
| ![Course report](docs/screenshots/course-report.png)                                          | ![Course report, dark theme](docs/screenshots/course-report-dark.png) |
| **Course report**: grade distribution with the passing line, at-risk list, per-activity stats | The same report in the dark theme                                     |
| ![Student progress](docs/screenshots/student-progress.png)                                    | ![Report card](docs/screenshots/report-card.png)                      |
| **Student progress**: released grades only                                                    | **Printable report card**                                             |
| ![Term not ready to close](docs/screenshots/term-not-ready.png)                               | ![Activation link](docs/screenshots/activation-link.png)              |
| Closing a term explains what is still missing                                                 | A new account's one-time activation link                              |

Screenshots are produced by [scripts/capture-screenshots.mjs](scripts/capture-screenshots.mjs)
from a freshly seeded stack.

## Database design

```mermaid
erDiagram
  users ||--o{ courses : teaches
  users ||--o{ enrollments : "enrolls (student)"
  users ||--o{ refresh_tokens : has
  users ||--o{ activation_tokens : has
  terms ||--o{ courses : contains
  subjects ||--o{ courses : "taught as"
  courses ||--o{ enrollments : has
  courses ||--o{ grade_categories : weights
  courses ||--o{ activities : has
  grade_categories ||--o{ activities : groups
  activities ||--o{ grades : "graded in"
  enrollments ||--o{ grades : receives
  enrollments ||--o| final_grades : "frozen at close"
  users ||--o{ grade_audit : "changed by"
```

Numbers are stored as integers, so no float ever touches a grade:

| Quantity    | Unit          | Example         |
| ----------- | ------------- | --------------- |
| Points      | centi-points  | 17.5 → `1750`   |
| Weights     | basis points  | 40 % → `4000`   |
| Percentages | centi-percent | 84.5 % → `8450` |

Invariants enforced by PostgreSQL itself:

- **Same-course integrity through composite foreign keys.**
  - A grade references `(course_id, activity_id)` and `(course_id, enrollment_id)`.
  - An activity references `(course_id, category_id)`.

  A grade can therefore never pair an activity of one course with a student of another.

- **CHECK constraints:**
  - `role = STUDENT` exactly when there is a student code;
  - excused work has no points;
  - `status = CLOSED` exactly when `closed_at` is set;
  - only a published activity can have released grades;
  - weights, capacity, credits and the scale stay in range;
  - emails are stored in lower case;
  - the settings table holds exactly one row.
- **Append-only audit.** A trigger rejects `UPDATE` and `DELETE` on `grade_audit`.
- **Uniqueness:**
  - one enrollment per student and course;
  - one grade per activity and enrollment;
  - one section label per subject and term.

## Security

- **Accounts:**
  - no self-registration;
  - passwords hashed with argon2id;
  - activation tokens are random, stored only as SHA-256 hashes, single-use and expiring;
  - issuing a new token invalidates the previous one.
- **Sessions:**
  - a short-lived access token kept **in memory only**, never in `localStorage`;
  - the refresh token sits in an httpOnly `SameSite=Strict` cookie scoped to `/api/v1/auth`;
  - refresh tokens rotate on every use, and **reusing an old one revokes the whole family**;
  - changing the password or deactivating an account signs the person out everywhere;
  - a deactivated user is rejected on the very next request.
- **Authorization:**
  - checked on the server for every request through role guards and `courseFor()`;
  - the UI hides what a role cannot do, but never relies on that;
  - an authorization matrix test covers 99 role × endpoint combinations.
- **Data exposure:**
  - students only ever receive released grades; current grades and averages are computed from
    those alone;
  - responses are `Cache-Control: no-store`.
- **Input:**
  - every body, query and parameter is validated with zod;
  - JSON bodies are limited to 256 kB;
  - CSV cells starting with `= + - @` or a tab are neutralised against formula injection.
- **Transport and headers:**
  - helmet on the API;
  - nginx sends a strict Content-Security-Policy with no inline scripts or styles (the app has
    no `style=` attribute anywhere), `frame-ancestors 'none'`, `nosniff` and a referrer policy;
  - the e2e tests fail on any CSP violation.
- **Abuse:** sign-in and activation are rate-limited per IP.
- **Secrets:**
  - only in environment variables;
  - `.env` files are git-ignored, and only placeholder `.env.example` files are committed;
  - CI generates throwaway secrets per run and masks them.

Threat model and details: [docs/security.md](docs/security.md).

## Testing and quality

Results from the latest local run (CI runs the same suites):

| Suite                                           | Tests | Statements | Branches | Functions |   Lines |
| ----------------------------------------------- | ----: | ---------: | -------: | --------: | ------: |
| `packages/grading` (unit + property-based)      |    23 |      100 % |  97.14 % |     100 % |   100 % |
| `apps/api` (integration, real PostgreSQL)       |   183 |    98.28 % |  93.22 % |   98.74 % | 98.78 % |
| `apps/web` (components against a fake API)      |    66 |    97.02 % |  86.35 % |   96.88 % | 98.71 % |
| End-to-end (Playwright, production build + CSP) |     3 |          — |        — |         — |       — |

Highlights:

- **Grading engine:**
  - hand-computed cases;
  - fast-check properties:
    - results always fall between 0 and 100 and match a floating-point reference;
    - grades are monotonic;
    - the final grade is never above the current one;
    - scaling all weights leaves the result unchanged.
- **Concurrency:** eight parallel enrollments into a course with three seats produce exactly
  three successes. Stale gradebook writes roll the whole batch back.
- **Visibility:** unreleased grades never appear in a student's progress, averages, dashboard or
  report card.
- **Authorization matrix:** 99 combinations of role and endpoint.
- **End-to-end** (production build under the real Content-Security-Policy):
  1. a teacher grades late work, sees it in the change history, releases it and exports the
     CSV;
  2. the student then sees the grade;
  3. an administrator creates an account, the person activates it, and the link then fails the
     second time;
  4. a student opens the report card.
- **CI** (GitHub Actions):
  - lint, format, type-check and `npm audit`;
  - grading tests;
  - API tests on Node 22 and 24 against PostgreSQL 17, including one run with debug logging;
  - web tests;
  - Playwright;
  - a Docker compose smoke test through nginx: sign-in, invitation, a version conflict, the CSV
    export, and checks that no container runs as root.

```bash
npm run lint && npm run typecheck && npm run format:check
npm run test:coverage              # grading + API (needs TEST_DATABASE_URL) + web
npm run build && npm run test:e2e  # needs E2E_DATABASE_URL, JWT_SECRET, DEMO_PASSWORD
```

## Project structure

```text
packages/grading/        exact weighted-grade engine (units, ratios, scale, statistics)
apps/api/
  prisma/                schema + SQL migration (CHECKs, audit trigger)
  src/config/            environment validation
  src/http/              middleware (auth, errors, logging), OpenAPI document
  src/modules/           auth, users, terms, subjects, courses, gradebook,
                         progress, reports, dashboard, access (courseFor, term locks)
  src/scripts/           seed (demo school), create-admin
  tests/integration/     supertest suites against PostgreSQL
apps/web/
  src/api/               API client (in-memory token, single-flight refresh), queries, types
  src/pages/             dashboards, courses, course tabs, admin pages, report card
  src/components/        UI kit, accessible SVG charts, layout
  src/lib/               formatting, input parsing, theme
e2e/                     Playwright journeys + database reset
scripts/                 README screenshot capture
docs/                    api, architecture, grading, security
```

## Design decisions

- **Fixed-point integers and BigInt ratios instead of floats.**
  - Weighted averages of floats drift: 0.1 + 0.2 ≠ 0.3. On a transcript, a 59.995 % that
    displays as 60 % but fails is a real complaint.
  - EduTrack keeps every intermediate value as an exact fraction and rounds **once**, half-up,
    at the end. Pass/fail is decided on that same rounded value.
- **Current and projected grades.**
  - The current grade renormalises over the categories that have graded work. That is fair
    mid-term and is what students see.
  - The projected grade counts missing work as zero. Teachers use it to spot risk early.
  - "At risk" requires at least 30 % of the grade to be decided, so one bad quiz does not flag
    a student.
- **Release, not publish, controls visibility.** Teachers grade at their own pace and release an
  activity when the whole class is marked. Students' averages are computed from released
  grades only, so an unreleased score cannot be inferred from a changing average.
- **Optimistic concurrency per cell.**
  - Locking a whole gradebook would block colleagues.
  - Instead, each cell carries a version. A batch commits only if every cell is unchanged,
    and the 409 response returns the current values so the UI can resolve the conflict.
- **Term locks.** Writes to a term take a shared row lock, and opening or closing a term takes
  an exclusive one. A grade save and a term close therefore cannot interleave: either the save
  lands before the snapshot, or it is refused because the term is closed.
- **Invitation links instead of passwords set by administrators.** Administrators never know
  anyone's password. The token travels in the URL fragment, which browsers do not send to
  servers or put in `Referer` headers.
- **No chart library.** The charts (histogram and meters) are small, hand-written SVG. That keeps the bundle small
  and the CSP strict, and gives full control over accessibility: a table view, hover and focus
  tooltips, and a pass line drawn on the same scale as the bars.

## Limitations and roadmap

- **Single institution.** Multi-tenancy would need a tenant key on every table and in every
  access check.
- **No email delivery.** Activation links are copied by the administrator. An SMTP provider
  could send them, but deliberately none is bundled.
- **Grades only.** Attendance, rubrics, file submissions and per-student late penalties are out
  of scope.
- **No undo for a closed term.** Reopening would need an audited "amend final grade" workflow.
- **Scale of the demo.** Tested with tens of courses and hundreds of students per term. Very
  large institutions would want pagination of the gradebook and pre-aggregated dashboards.
- **Not deployed publicly.** The project runs locally with Docker compose and is validated in
  CI.

## License

[MIT](LICENSE) © 2026 Fabián Núñez
