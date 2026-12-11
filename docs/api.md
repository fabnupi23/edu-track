# API reference

Base path: `/api/v1`. JSON in and out. The machine-readable contract is the OpenAPI 3.1
document at `/openapi.json`, with Swagger UI at `/docs`. Its request schemas are generated from
the zod schemas the API validates with.

## Conventions

- **Authentication:** `Authorization: Bearer <accessToken>`, except under `/auth`.
- **Errors:** `{ "error": { "code": "…", "message": "…", "details": [{ "path", "message" }]?, "data"? } }`

| Status | Typical codes                                                                                                                                                             |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `validation_error` (one detail per invalid field)                                                                                                                         |
| 401    | `unauthorized`: missing or expired token, wrong credentials, invalid link                                                                                                 |
| 403    | `forbidden`: the role may see the resource but not perform the action                                                                                                     |
| 404    | `not_found`: missing, **or not visible to this user**                                                                                                                     |
| 409    | `version_conflict`, `term_closed`, `term_not_open`, `term_not_ready`, `course_full`, `activity_graded`, `category_in_use`, `conflict` (duplicates, invalid state changes) |
| 429    | too many sign-in or activation attempts                                                                                                                                   |

- **Numbers:** points and percentages use up to two decimals; the scale uses one decimal.
- **Dates:** calendar dates are `YYYY-MM-DD`; instants are ISO 8601 in UTC.
- **Caching:** every response carries `Cache-Control: no-store`.

## Auth

| Method | Path                    | Who       | Notes                                                                                                           |
| ------ | ----------------------- | --------- | --------------------------------------------------------------------------------------------------------------- |
| POST   | `/auth/login`           | anyone    | `{ email, password }` → `{ user, accessToken, tokenType, expiresIn }` and sets the refresh cookie. Rate-limited |
| POST   | `/auth/activate`        | anyone    | `{ token, password }`: sets the password from a one-time link, signs in. Rate-limited                           |
| POST   | `/auth/refresh`         | cookie    | Rotates the refresh token and returns a new session. Reusing an old token revokes its family                    |
| POST   | `/auth/logout`          | cookie    | Revokes the refresh token and clears the cookie                                                                 |
| POST   | `/auth/change-password` | signed in | `{ currentPassword, newPassword }`: revokes every other session                                                 |
| GET    | `/auth/me`              | signed in | The current user                                                                                                |

## People (administrators)

| Method | Path                    | Notes                                                                                                                           |
| ------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/users`                | `?role=&q=&active=&page=&pageSize=` → `{ items, total, page, pageSize }`                                                        |
| POST   | `/users`                | `{ email, name, role, studentCode? (students), department? (teachers) }` → `{ user, activation: { token, expiresAt } }`         |
| GET    | `/users/:id`            |                                                                                                                                 |
| PATCH  | `/users/:id`            | `{ name?, studentCode?, department?, active? }`: deactivating signs the user out. An administrator cannot deactivate themselves |
| POST   | `/users/:id/activation` | A new one-time link (invitation or password reset). The previous link stops working                                             |

## Catalogue

| Method                | Path               | Who       | Notes                                                                                        |
| --------------------- | ------------------ | --------- | -------------------------------------------------------------------------------------------- |
| GET                   | `/settings`        | signed in | `{ institutionName, scaleMax, passingPercent }`                                              |
| PUT                   | `/settings`        | admin     |                                                                                              |
| GET                   | `/terms`           | signed in | With `courseCount`                                                                           |
| POST                  | `/terms`           | admin     | `{ name, startsOn, endsOn }`, created as `DRAFT`                                             |
| PATCH / DELETE        | `/terms/:id`       | admin     | Only a draft term without courses can be deleted                                             |
| POST                  | `/terms/:id/open`  | admin     | `DRAFT` → `OPEN`                                                                             |
| POST                  | `/terms/:id/close` | admin     | `OPEN` → `CLOSED`: records final grades, or `409 term_not_ready` with one detail per problem |
| GET                   | `/subjects`        | signed in |                                                                                              |
| POST / PATCH / DELETE | `/subjects[/:id]`  | admin     | `{ code, name, credits, description? }`                                                      |

## Courses and enrollment

| Method               | Path                                              | Who                 | Notes                                                                                                                        |
| -------------------- | ------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| GET                  | `/courses`                                        | signed in           | `?termId=`. Scoped: everything for admins, own courses for teachers, enrolled courses for students (with `enrollmentStatus`) |
| POST                 | `/courses`                                        | admin               | `{ subjectId, termId, teacherId, section, capacity }`                                                                        |
| GET / PATCH / DELETE | `/courses/:id`                                    | view / admin        |                                                                                                                              |
| GET                  | `/courses/:id/enrollments`                        | staff of the course |                                                                                                                              |
| POST                 | `/courses/:id/enrollments`                        | admin               | `{ studentId }`. Capacity is enforced under a row lock (`409 course_full`)                                                   |
| POST                 | `/courses/:id/enrollments/:enrollmentId/withdraw` | admin               | Grades are kept                                                                                                              |

## Gradebook (teacher of the course, or admin)

| Method         | Path                                            | Notes                                                                                                                                           |
| -------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| GET            | `/courses/:id/categories`                       | The grading scheme                                                                                                                              |
| PUT            | `/courses/:id/categories`                       | `{ categories: [{ id?, name, weight }] }` replaces the scheme. Weights are percentages; categories that still have activities cannot be removed |
| GET            | `/courses/:id/activities`                       | With `gradedCount`                                                                                                                              |
| POST           | `/courses/:id/activities`                       | `{ categoryId, title, maxPoints, dueAt?, description? }`, created as `DRAFT`                                                                    |
| PATCH / DELETE | `/courses/:id/activities/:activityId`           | Deleting is refused once the activity has grades                                                                                                |
| POST           | `/courses/:id/activities/:activityId/publish`   | Students see the activity (not its grades)                                                                                                      |
| POST           | `/courses/:id/activities/:activityId/unpublish` | Only while it has no grades                                                                                                                     |
| POST           | `/courses/:id/activities/:activityId/release`   | Students see the grades. Cannot be undone                                                                                                       |
| GET            | `/courses/:id/gradebook`                        | `{ termStatus, categories, activities, students: [{ current, projected, passing, … }], cells: [{ points, excused, feedback, version }] }`       |
| PUT            | `/courses/:id/gradebook`                        | Atomic batch, see below                                                                                                                         |
| GET            | `/courses/:id/grade-history`                    | `?activityId=&enrollmentId=`: newest first                                                                                                      |

### Saving grades

```json
{
  "reason": "Re-marked question 4",
  "changes": [
    {
      "activityId": "…",
      "enrollmentId": "…",
      "points": 17.5,
      "excused": false,
      "feedback": null,
      "version": 3
    },
    { "activityId": "…", "enrollmentId": "…", "points": null, "excused": true, "version": 0 }
  ]
}
```

- `version` is the cell version the client read: 0 for a cell that had no grade.
- `points: null` with `excused: false` clears the grade; `excused: true` requires
  `points: null`.
- `reason` is required as soon as one change touches an activity whose grades are released.
- Up to 500 changes per request, and no cell may appear twice.
- If any cell's version is stale, **nothing** is saved and the response is:

```json
{
  "error": {
    "code": "version_conflict",
    "message": "…",
    "data": {
      "conflicts": [
        {
          "activityId": "…",
          "enrollmentId": "…",
          "current": { "points": 16, "excused": false, "version": 4, "…": "…" }
        }
      ]
    }
  }
}
```

`current` is `null` when the other person cleared the cell. To keep your own value, resend it
with `version` set to `current.version`.

## Progress and reports

| Method | Path                         | Who                                                    | Notes                                                                                                                  |
| ------ | ---------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| GET    | `/courses/:id/progress`      | an enrolled student (own); staff with `?enrollmentId=` | Released grades only: `{ categories, activities, current, final, completion }`. `final` is set once the term is closed |
| GET    | `/students/:id/report-card`  | the student themselves, admin                          | Every term, with final grades for closed terms, credits and the credit-weighted average                                |
| GET    | `/courses/:id/report`        | staff of the course                                    | Summary, distribution in 10-point bands, passing/failing, at-risk list, per-activity statistics                        |
| GET    | `/courses/:id/gradebook.csv` | staff of the course                                    | `text/csv` with BOM and CRLF, formula-injection safe                                                                   |
| GET    | `/dashboard`                 | signed in                                              | A shape per role (`role: "ADMIN" \| "TEACHER" \| "STUDENT"`)                                                           |

## Health

`GET /health` (outside `/api/v1`) returns `200 { status: "ok", database: "ok", version }`, or
`503` with `database: "unavailable"`.
