# Contributing

## Development setup

```bash
npm ci
cp apps/api/.env.example apps/api/.env   # fill in local values
npm run build:grading                    # the API and the web app import its dist/
npm run prisma:generate
npm run db:migrate -w apps/api           # applies migrations to DATABASE_URL
npm run db:seed -w apps/api              # optional demo school (needs DEMO_PASSWORD)
npm run dev:api                          # http://localhost:3000 (Swagger UI at /docs)
npm run dev:web                          # http://localhost:5173 (proxies /api)
```

After changing `packages/grading`, run `npm run build:grading` again.

You need PostgreSQL 16+ with three databases: one for development, one whose name ends in
`_test` (API tests) and one whose name ends in `_e2e` (Playwright). The test setups drop and
recreate the schema of those databases on every run and refuse to touch any database with
another name.

### A throw-away local cluster

If you prefer not to touch an existing PostgreSQL installation, run a private cluster from
the project folder (it is git-ignored under `.local/`):

```bash
initdb -D .local/pgdata -U edutrack -A scram-sha-256 -W
pg_ctl -D .local/pgdata -o "-p 55436 -c listen_addresses=localhost" -l .local/postgres.log start
createdb -h localhost -p 55436 -U edutrack edutrack        # and edutrack_test, edutrack_e2e
# ... work ...
pg_ctl -D .local/pgdata stop
```

The API forces `TimeZone=UTC` on its connections, so the cluster's own time zone setting
does not matter.

### First administrator

Without demo data, create the first administrator from the command line. It prints a one-time
activation token; open `http://localhost:5173/activate#token=<token>` to choose a password:

```bash
npm run create-admin -w apps/api -- --email you@school.edu --name "Your Name"
```

## Quality gates

Every change must pass what CI runs:

```bash
npm run lint
npm run format:check
npm run typecheck
npm run test:coverage          # fails below the thresholds in each vitest config
npm run build && npm run test:e2e
npm audit --audit-level=high
```

To run the end-to-end tests against an installed Edge instead of a downloaded Chromium, set
`PW_CHANNEL=msedge`. README screenshots are regenerated with
`scripts/capture-screenshots.mjs` against a freshly seeded stack.

## Conventions

- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org/).
- **API layers.** Routers parse input with zod and call a service. Services hold the business
  rules and own their transactions. Prisma is used only from services.
- **Access control.** Every course-scoped service method starts with
  `courseFor(db, user, courseId, "view" | "manage")`. Add new endpoints to the authorization
  matrix test (`tests/integration/authorization.test.ts`).
- **Grades.** Never compute a grade with floating point in the API or the UI: use
  `@edutrack/grading`. Store points as centi-points, weights as basis points.
- **Visibility.** Anything a student can read must be computed with the `student` view
  (released activities only). Add a test that proves an unreleased grade does not leak.
- **Term state.** Writes that depend on a term being open lock the term row with
  `lockTerm(db, termId, "share")` inside the transaction.
- **Schema changes.** Generate SQL with
  `prisma migrate diff --from-schema <old> --to-schema prisma/schema.prisma --script`, add any
  CHECK constraints by hand, and never edit a migration that has been released.
- **UI.** No inline `style` attributes (the CSP forbids them). Status always pairs colour with
  an icon and a word. Every chart offers a table view.
