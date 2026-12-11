import { z } from "zod";
import { activateSchema, changePasswordSchema, loginSchema } from "../modules/auth/auth.schemas.js";
import {
  createCourseSchema,
  enrollSchema,
  updateCourseSchema,
} from "../modules/courses/courses.schemas.js";
import {
  createActivitySchema,
  gradeChangesSchema,
  schemeSchema,
  updateActivitySchema,
} from "../modules/gradebook/gradebook.schemas.js";
import { updateSettingsSchema } from "../modules/settings/settings.js";
import { createSubjectSchema, updateSubjectSchema } from "../modules/subjects/subjects.js";
import { createTermSchema, updateTermSchema } from "../modules/terms/terms.js";
import { createUserSchema, updateUserSchema } from "../modules/users/users.schemas.js";

type JsonSchema = Record<string, unknown>;

/** Request bodies are generated from the same Zod schemas that validate them. */
const fromZod = (schema: z.ZodType): JsonSchema => {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, {
    io: "input",
    unrepresentable: "any",
  }) as JsonSchema;
  return rest;
};

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: JsonSchema) => ({ "application/json": { schema } });
const body = (name: string) => ({ required: true, content: json(ref(name)) });
const ok = (description: string, schema?: JsonSchema) =>
  schema ? { description, content: json(schema) } : { description };
const error = (description: string) => ({ description, content: json(ref("Error")) });
const listOf = (name: string) => ({ type: "array", items: ref(name) });

const uuid = { type: "string", format: "uuid" };
const nullable = (schema: JsonSchema) => ({ anyOf: [schema, { type: "null" }] });
const dateTime = { type: "string", format: "date-time" };
const date = { type: "string", format: "date" };
const number = { type: "number" };
const integer = { type: "integer" };
const string = { type: "string" };
const boolean = { type: "boolean" };
const pathId = (name = "id") => ({ name, in: "path", required: true, schema: uuid });
const query = (name: string, schema: JsonSchema, description?: string) => ({
  name,
  in: "query",
  required: false,
  schema,
  ...(description ? { description } : {}),
});
const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
});

const secured = [{ bearerAuth: [] }];
const e401 = { "401": error("Missing, invalid or expired access token") };
const e403 = { "403": error("Not allowed for your role on this resource") };
const e404 = { "404": error("Not found, or not visible to you") };
const e409 = (what: string) => ({ "409": error(what) });
const e400 = { "400": error("Validation failed (see `details`)") };
const courseErrors = { ...e401, ...e403, ...e404 };
const adminErrors = { ...e401, ...e403 };

const sessionResponse = ok(
  "Session started; refresh token set in the `edutrack_refresh` cookie",
  ref("Session"),
);

const gradeValue = nullable(object({ percent: number, scale: number, passed: boolean }));

const DESCRIPTION = `
Educational management API: accounts and roles, terms, subjects, courses, enrollments, weighted
gradebooks with optimistic concurrency and an append-only audit trail, student progress,
report cards, course reports and role-based dashboards.

**Authentication.** \`POST /api/v1/auth/login\` returns a short-lived bearer access token; the
refresh token travels only in an httpOnly, SameSite=Strict cookie scoped to \`/api/v1/auth\`.
Accounts are created by administrators and activated with a one-time token.

**Authorization.** Roles decide what may be done at all (403); per-course scoping decides which
courses a person may touch. A course you may not see answers 404, exactly like one that does not
exist.

**Units.** Points have at most two decimals; weights and percentages are percentages with at most
two decimals. Internally they are stored as integers, so grades are exact.

**Errors.** Every error has the shape \`{ "error": { code, message, details?, data?, requestId } }\`.
`;

export function buildOpenApiDocument(version: string): Record<string, unknown> {
  return {
    openapi: "3.1.0",
    info: {
      title: "EduTrack API",
      version,
      description: DESCRIPTION.trim(),
      license: { name: "MIT" },
    },
    servers: [{ url: "/" }],
    tags: [
      { name: "Auth" },
      { name: "Users", description: "Administrators only" },
      { name: "Settings" },
      { name: "Terms" },
      { name: "Subjects" },
      { name: "Courses" },
      { name: "Gradebook", description: "Grading scheme, activities and grades of a course" },
      { name: "Progress", description: "What students see, and report cards" },
      { name: "Reports" },
      { name: "Dashboard" },
      { name: "Platform" },
    ],
    paths: {
      "/health": {
        get: {
          tags: ["Platform"],
          summary: "Liveness and database health",
          responses: { "200": ok("Healthy"), "503": ok("Database unavailable") },
        },
      },

      "/api/v1/auth/login": {
        post: {
          tags: ["Auth"],
          summary: "Sign in",
          requestBody: body("LoginRequest"),
          responses: {
            "200": sessionResponse,
            ...e400,
            "401": error("Invalid email or password"),
            "429": error("Too many attempts"),
          },
        },
      },
      "/api/v1/auth/activate": {
        post: {
          tags: ["Auth"],
          summary: "Set a password with a one-time activation token (also used for resets)",
          description: "Signs out every other session of the account and starts a new one.",
          requestBody: body("ActivateRequest"),
          responses: {
            "200": sessionResponse,
            ...e400,
            "401": error("Token invalid, used or expired"),
            "429": error("Too many attempts"),
          },
        },
      },
      "/api/v1/auth/change-password": {
        post: {
          tags: ["Auth"],
          summary: "Change your password (signs out every other session)",
          security: secured,
          requestBody: body("ChangePasswordRequest"),
          responses: { "200": sessionResponse, ...e400, ...e401 },
        },
      },
      "/api/v1/auth/refresh": {
        post: {
          tags: ["Auth"],
          summary: "Rotate the refresh cookie and get a new access token",
          description: "Replaying an already used refresh token revokes its whole session family.",
          responses: { "200": sessionResponse, ...e401 },
        },
      },
      "/api/v1/auth/logout": {
        post: {
          tags: ["Auth"],
          summary: "End the current session",
          responses: { "204": ok("Signed out") },
        },
      },
      "/api/v1/auth/me": {
        get: {
          tags: ["Auth"],
          summary: "The signed-in person",
          security: secured,
          responses: { "200": ok("Current user", ref("AuthUser")), ...e401 },
        },
      },

      "/api/v1/users": {
        get: {
          tags: ["Users"],
          summary: "List and search people",
          security: secured,
          parameters: [
            query("role", { enum: ["ADMIN", "TEACHER", "STUDENT"] }),
            query("q", string, "Matches name, email or student code"),
            query("active", { enum: ["true", "false"] }),
            query("page", integer),
            query("pageSize", { type: "integer", maximum: 100 }),
          ],
          responses: {
            "200": ok(
              "A page of people",
              object({ items: listOf("User"), total: integer, page: integer, pageSize: integer }),
            ),
            ...e400,
            ...adminErrors,
          },
        },
        post: {
          tags: ["Users"],
          summary: "Create an account and get its one-time activation token",
          security: secured,
          requestBody: body("CreateUserRequest"),
          responses: {
            "201": ok(
              "Created (the token is shown only here)",
              object({ user: ref("User"), activation: ref("Activation") }),
            ),
            ...e400,
            ...adminErrors,
            ...e409("Email or student code already in use"),
          },
        },
      },
      "/api/v1/users/{id}": {
        parameters: [pathId()],
        get: {
          tags: ["Users"],
          summary: "Read a person",
          security: secured,
          responses: { "200": ok("Person", ref("User")), ...adminErrors, ...e404 },
        },
        patch: {
          tags: ["Users"],
          summary: "Update name, student code, department or active status (roles never change)",
          description:
            "Deactivating revokes every session at once. You cannot deactivate yourself.",
          security: secured,
          requestBody: body("UpdateUserRequest"),
          responses: {
            "200": ok("Updated", ref("User")),
            ...e400,
            ...adminErrors,
            ...e404,
            ...e409("Student code in use"),
          },
        },
      },
      "/api/v1/users/{id}/activation": {
        parameters: [pathId()],
        post: {
          tags: ["Users"],
          summary: "Issue a new activation token (completes activation or resets a password)",
          security: secured,
          responses: {
            "201": ok("New token; earlier ones stop working", ref("Activation")),
            ...adminErrors,
            ...e404,
            ...e409("Account is inactive"),
          },
        },
      },

      "/api/v1/settings": {
        get: {
          tags: ["Settings"],
          summary: "Institution name and grading scale",
          security: secured,
          responses: { "200": ok("Settings", ref("Settings")), ...e401 },
        },
        put: {
          tags: ["Settings"],
          summary:
            "Change the institution name and grading scale (closed terms keep their snapshots)",
          security: secured,
          requestBody: body("SettingsRequest"),
          responses: { "200": ok("Updated", ref("Settings")), ...e400, ...adminErrors },
        },
      },

      "/api/v1/terms": {
        get: {
          tags: ["Terms"],
          summary: "List terms, newest first",
          security: secured,
          responses: { "200": ok("Terms", listOf("Term")), ...e401 },
        },
        post: {
          tags: ["Terms"],
          summary: "Create a draft term",
          security: secured,
          requestBody: body("CreateTermRequest"),
          responses: {
            "201": ok("Created", ref("Term")),
            ...e400,
            ...adminErrors,
            ...e409("Name in use"),
          },
        },
      },
      "/api/v1/terms/{id}": {
        parameters: [pathId()],
        get: {
          tags: ["Terms"],
          summary: "Read a term",
          security: secured,
          responses: { "200": ok("Term", ref("Term")), ...e401, ...e404 },
        },
        patch: {
          tags: ["Terms"],
          summary: "Rename or re-date a term that is not closed",
          security: secured,
          requestBody: body("UpdateTermRequest"),
          responses: {
            "200": ok("Updated", ref("Term")),
            ...e400,
            ...adminErrors,
            ...e404,
            ...e409("Closed term or name in use"),
          },
        },
        delete: {
          tags: ["Terms"],
          summary: "Delete an empty draft term",
          security: secured,
          responses: {
            "204": ok("Deleted"),
            ...adminErrors,
            ...e404,
            ...e409("Not an empty draft"),
          },
        },
      },
      "/api/v1/terms/{id}/open": {
        parameters: [pathId()],
        post: {
          tags: ["Terms"],
          summary: "DRAFT -> OPEN (grading starts)",
          security: secured,
          responses: {
            "200": ok("Opened", ref("Term")),
            ...adminErrors,
            ...e404,
            ...e409("Not a draft"),
          },
        },
      },
      "/api/v1/terms/{id}/close": {
        parameters: [pathId()],
        post: {
          tags: ["Terms"],
          summary: "OPEN -> CLOSED: snapshot final grades and freeze the term",
          description:
            "Every course with students must have a scheme adding up to 100 % and every published activity released; otherwise 409 `term_not_ready` lists the problems. Missing work scores zero in the final grade.",
          security: secured,
          responses: {
            "200": ok("Closed", object({ term: ref("Term"), finalGrades: integer })),
            ...adminErrors,
            ...e404,
            ...e409("Not open, or not ready (`term_not_ready`)"),
          },
        },
      },

      "/api/v1/subjects": {
        get: {
          tags: ["Subjects"],
          summary: "Subject catalogue",
          security: secured,
          responses: { "200": ok("Subjects", listOf("Subject")), ...e401 },
        },
        post: {
          tags: ["Subjects"],
          summary: "Create a subject",
          security: secured,
          requestBody: body("CreateSubjectRequest"),
          responses: {
            "201": ok("Created", ref("Subject")),
            ...e400,
            ...adminErrors,
            ...e409("Code in use"),
          },
        },
      },
      "/api/v1/subjects/{id}": {
        parameters: [pathId()],
        patch: {
          tags: ["Subjects"],
          summary: "Update a subject",
          security: secured,
          requestBody: body("UpdateSubjectRequest"),
          responses: {
            "200": ok("Updated", ref("Subject")),
            ...e400,
            ...adminErrors,
            ...e404,
            ...e409("Code in use"),
          },
        },
        delete: {
          tags: ["Subjects"],
          summary: "Delete a subject without courses",
          security: secured,
          responses: { "204": ok("Deleted"), ...adminErrors, ...e404, ...e409("Has courses") },
        },
      },

      "/api/v1/courses": {
        get: {
          tags: ["Courses"],
          summary:
            "Courses you can see (all for admins, taught for teachers, enrolled for students)",
          security: secured,
          parameters: [query("termId", uuid)],
          responses: { "200": ok("Courses", listOf("Course")), ...e401 },
        },
        post: {
          tags: ["Courses"],
          summary: "Open a course of a subject in a term",
          security: secured,
          requestBody: body("CreateCourseRequest"),
          responses: {
            "201": ok("Created", ref("Course")),
            ...e400,
            ...adminErrors,
            ...e409("Section exists or term closed"),
          },
        },
      },
      "/api/v1/courses/{id}": {
        parameters: [pathId()],
        get: {
          tags: ["Courses"],
          summary: "Read a course",
          security: secured,
          responses: { "200": ok("Course", ref("Course")), ...courseErrors },
        },
        patch: {
          tags: ["Courses"],
          summary: "Change teacher, section or capacity",
          security: secured,
          requestBody: body("UpdateCourseRequest"),
          responses: {
            "200": ok("Updated", ref("Course")),
            ...e400,
            ...adminErrors,
            ...e404,
            ...e409("Capacity below enrolment, section exists or term closed"),
          },
        },
        delete: {
          tags: ["Courses"],
          summary: "Delete a course of a draft term without students",
          security: secured,
          responses: { "204": ok("Deleted"), ...adminErrors, ...e404, ...e409("Not deletable") },
        },
      },
      "/api/v1/courses/{id}/enrollments": {
        parameters: [pathId()],
        get: {
          tags: ["Courses"],
          summary: "Roster (course teacher or admin)",
          security: secured,
          responses: { "200": ok("Enrollments", listOf("Enrollment")), ...courseErrors },
        },
        post: {
          tags: ["Courses"],
          summary: "Enroll a student (capacity enforced under a row lock)",
          security: secured,
          requestBody: body("EnrollRequest"),
          responses: {
            "201": ok("Enrolled", ref("Enrollment")),
            ...e400,
            ...adminErrors,
            ...e404,
            ...e409("`course_full`, `already_enrolled` or `term_closed`"),
          },
        },
      },
      "/api/v1/courses/{id}/enrollments/{enrollmentId}/withdraw": {
        parameters: [pathId(), pathId("enrollmentId")],
        post: {
          tags: ["Courses"],
          summary: "Withdraw a student (their grades are kept)",
          security: secured,
          responses: {
            "200": ok("Withdrawn", ref("Enrollment")),
            ...adminErrors,
            ...e404,
            ...e409("Already withdrawn or term closed"),
          },
        },
      },

      "/api/v1/courses/{id}/categories": {
        parameters: [pathId()],
        get: {
          tags: ["Gradebook"],
          summary: "Grading scheme",
          security: secured,
          responses: { "200": ok("Categories", listOf("Category")), ...courseErrors },
        },
        put: {
          tags: ["Gradebook"],
          summary: "Replace the whole scheme (weights must add up to exactly 100 %)",
          security: secured,
          requestBody: body("SchemeRequest"),
          responses: {
            "200": ok("New scheme", listOf("Category")),
            ...e400,
            ...courseErrors,
            ...e409("`category_in_use` or `term_closed`"),
          },
        },
      },
      "/api/v1/courses/{id}/activities": {
        parameters: [pathId()],
        get: {
          tags: ["Gradebook"],
          summary: "Activities (students see published ones only)",
          security: secured,
          responses: { "200": ok("Activities", listOf("Activity")), ...courseErrors },
        },
        post: {
          tags: ["Gradebook"],
          summary: "Create a draft activity",
          security: secured,
          requestBody: body("CreateActivityRequest"),
          responses: {
            "201": ok("Created", ref("Activity")),
            ...e400,
            ...courseErrors,
            ...e409("Term closed"),
          },
        },
      },
      "/api/v1/courses/{id}/activities/{activityId}": {
        parameters: [pathId(), pathId("activityId")],
        patch: {
          tags: ["Gradebook"],
          summary: "Edit an activity (the maximum is frozen once graded)",
          security: secured,
          requestBody: body("UpdateActivityRequest"),
          responses: {
            "200": ok("Updated", ref("Activity")),
            ...e400,
            ...courseErrors,
            ...e409("`activity_graded` or `term_closed`"),
          },
        },
        delete: {
          tags: ["Gradebook"],
          summary: "Delete an ungraded activity",
          security: secured,
          responses: { "204": ok("Deleted"), ...courseErrors, ...e409("`activity_graded`") },
        },
      },
      "/api/v1/courses/{id}/activities/{activityId}/publish": {
        parameters: [pathId(), pathId("activityId")],
        post: {
          tags: ["Gradebook"],
          summary: "Make the activity visible to students",
          security: secured,
          responses: {
            "200": ok("Published", ref("Activity")),
            ...courseErrors,
            ...e409("Already published"),
          },
        },
      },
      "/api/v1/courses/{id}/activities/{activityId}/unpublish": {
        parameters: [pathId(), pathId("activityId")],
        post: {
          tags: ["Gradebook"],
          summary: "Back to draft (only while ungraded)",
          security: secured,
          responses: {
            "200": ok("Draft", ref("Activity")),
            ...courseErrors,
            ...e409("Graded or not published"),
          },
        },
      },
      "/api/v1/courses/{id}/activities/{activityId}/release": {
        parameters: [pathId(), pathId("activityId")],
        post: {
          tags: ["Gradebook"],
          summary: "Release the activity's grades to students (irreversible)",
          security: secured,
          responses: {
            "200": ok("Released", ref("Activity")),
            ...courseErrors,
            ...e409("Not published or already released"),
          },
        },
      },
      "/api/v1/courses/{id}/gradebook": {
        parameters: [pathId()],
        get: {
          tags: ["Gradebook"],
          summary: "Full gradebook with every student's current and projected grade",
          security: secured,
          responses: { "200": ok("Gradebook", ref("Gradebook")), ...courseErrors },
        },
        put: {
          tags: ["Gradebook"],
          summary: "Save a batch of grades atomically with optimistic concurrency",
          description:
            "Each change carries the `version` the client last saw (0 for an empty cell). If any cell changed meanwhile, nothing is saved and 409 `version_conflict` returns the current values in `error.data.conflicts`. Changing grades already released requires a `reason`. Every score change is written to the append-only audit trail.",
          security: secured,
          requestBody: body("GradeChangesRequest"),
          responses: {
            "200": ok("Saved cells (no-ops are omitted)", object({ saved: listOf("Cell") })),
            ...e400,
            ...courseErrors,
            ...e409("`version_conflict`, `term_not_open` or `term_closed`"),
          },
        },
      },
      "/api/v1/courses/{id}/grade-history": {
        parameters: [pathId(), query("activityId", uuid), query("enrollmentId", uuid)],
        get: {
          tags: ["Gradebook"],
          summary: "Audit trail of score changes, newest first (200 max)",
          security: secured,
          responses: { "200": ok("History", listOf("HistoryEntry")), ...courseErrors },
        },
      },

      "/api/v1/courses/{id}/progress": {
        parameters: [
          pathId(),
          query("enrollmentId", uuid, "Required for staff; students always get their own"),
        ],
        get: {
          tags: ["Progress"],
          summary: "A student's view of the course: released grades only",
          security: secured,
          responses: { "200": ok("Progress", ref("Progress")), ...e400, ...courseErrors },
        },
      },
      "/api/v1/students/{id}/report-card": {
        parameters: [pathId()],
        get: {
          tags: ["Progress"],
          summary: "Report card across all terms (the student themself or an administrator)",
          security: secured,
          responses: { "200": ok("Report card", ref("ReportCard")), ...e401, ...e403, ...e404 },
        },
      },

      "/api/v1/courses/{id}/report": {
        parameters: [pathId()],
        get: {
          tags: ["Reports"],
          summary: "Course statistics, grade distribution and at-risk students",
          security: secured,
          responses: { "200": ok("Report", ref("CourseReport")), ...courseErrors },
        },
      },
      "/api/v1/courses/{id}/gradebook.csv": {
        parameters: [pathId()],
        get: {
          tags: ["Reports"],
          summary: "Gradebook as CSV (spreadsheet formulas neutralised)",
          security: secured,
          responses: {
            "200": { description: "CSV file", content: { "text/csv": { schema: string } } },
            ...courseErrors,
          },
        },
      },

      "/api/v1/dashboard": {
        get: {
          tags: ["Dashboard"],
          summary: "Dashboard for the signed-in role",
          security: secured,
          responses: {
            "200": ok("One of three shapes, discriminated by `role`", {
              oneOf: [ref("AdminDashboard"), ref("TeacherDashboard"), ref("StudentDashboard")],
              discriminator: { propertyName: "role" },
            }),
            ...e401,
          },
        },
      },
    },
    components: {
      securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
      schemas: {
        Error: object({
          error: object(
            {
              code: string,
              message: string,
              details: { type: "array", items: object({ path: string, message: string }) },
              data: {},
              requestId: string,
            },
            ["code", "message", "requestId"],
          ),
        }),
        LoginRequest: fromZod(loginSchema),
        ActivateRequest: fromZod(activateSchema),
        ChangePasswordRequest: fromZod(changePasswordSchema),
        CreateUserRequest: fromZod(createUserSchema),
        UpdateUserRequest: fromZod(updateUserSchema),
        SettingsRequest: fromZod(updateSettingsSchema),
        CreateTermRequest: fromZod(createTermSchema),
        UpdateTermRequest: fromZod(updateTermSchema),
        CreateSubjectRequest: fromZod(createSubjectSchema),
        UpdateSubjectRequest: fromZod(updateSubjectSchema),
        CreateCourseRequest: fromZod(createCourseSchema),
        UpdateCourseRequest: fromZod(updateCourseSchema),
        EnrollRequest: fromZod(enrollSchema),
        SchemeRequest: fromZod(schemeSchema),
        CreateActivityRequest: fromZod(createActivitySchema),
        UpdateActivityRequest: fromZod(updateActivitySchema),
        GradeChangesRequest: fromZod(gradeChangesSchema),

        AuthUser: object({
          id: uuid,
          email: string,
          name: string,
          role: { enum: ["ADMIN", "TEACHER", "STUDENT"] },
        }),
        Session: object({
          user: ref("AuthUser"),
          accessToken: string,
          tokenType: { const: "Bearer" },
          expiresIn: integer,
        }),
        Activation: object({ token: string, expiresAt: dateTime }),
        User: object({
          id: uuid,
          email: string,
          name: string,
          role: { enum: ["ADMIN", "TEACHER", "STUDENT"] },
          status: { enum: ["pending", "active", "inactive"] },
          studentCode: nullable(string),
          department: nullable(string),
          createdAt: dateTime,
          activatedAt: nullable(dateTime),
        }),
        Settings: object({ institutionName: string, scaleMax: number, passingPercent: number }),
        Term: object({
          id: uuid,
          name: string,
          startsOn: date,
          endsOn: date,
          status: { enum: ["DRAFT", "OPEN", "CLOSED"] },
          closedAt: nullable(dateTime),
          courseCount: integer,
        }),
        Subject: object({
          id: uuid,
          code: string,
          name: string,
          description: nullable(string),
          credits: integer,
          courseCount: integer,
        }),
        Course: object(
          {
            id: uuid,
            section: string,
            capacity: integer,
            enrolledCount: integer,
            subject: object({ id: uuid, code: string, name: string, credits: integer }),
            term: object({ id: uuid, name: string, status: { enum: ["DRAFT", "OPEN", "CLOSED"] } }),
            teacher: object({ id: uuid, name: string }),
            enrollmentStatus: { enum: ["ACTIVE", "WITHDRAWN"], description: "Students only" },
          },
          ["id", "section", "capacity", "enrolledCount", "subject", "term", "teacher"],
        ),
        Enrollment: object({
          id: uuid,
          status: { enum: ["ACTIVE", "WITHDRAWN"] },
          enrolledAt: dateTime,
          withdrawnAt: nullable(dateTime),
          student: object({ id: uuid, name: string, email: string, studentCode: nullable(string) }),
        }),
        Category: object({
          id: uuid,
          name: string,
          weight: number,
          position: integer,
          activityCount: integer,
        }),
        Activity: object(
          {
            id: uuid,
            categoryId: uuid,
            title: string,
            description: nullable(string),
            dueAt: nullable(dateTime),
            maxPoints: number,
            status: { enum: ["DRAFT", "PUBLISHED"] },
            gradesReleasedAt: nullable(dateTime),
            gradedCount: { type: "integer", description: "Staff only" },
          },
          [
            "id",
            "categoryId",
            "title",
            "description",
            "dueAt",
            "maxPoints",
            "status",
            "gradesReleasedAt",
          ],
        ),
        Cell: object({
          activityId: uuid,
          enrollmentId: uuid,
          points: nullable(number),
          excused: boolean,
          feedback: nullable(string),
          version: integer,
          updatedAt: dateTime,
        }),
        Gradebook: object({
          termStatus: string,
          categories: { type: "array", items: object({ id: uuid, name: string, weight: number }) },
          activities: listOf("Activity"),
          students: {
            type: "array",
            items: object({
              enrollmentId: uuid,
              status: string,
              student: object({ id: uuid, name: string, studentCode: nullable(string) }),
              current: nullable(number),
              projected: nullable(number),
              currentScale: nullable(number),
              passing: nullable(boolean),
            }),
          },
          cells: listOf("Cell"),
        }),
        HistoryEntry: object({
          id: string,
          activityId: uuid,
          activityTitle: string,
          enrollmentId: uuid,
          studentName: string,
          oldPoints: nullable(number),
          newPoints: nullable(number),
          oldExcused: nullable(boolean),
          newExcused: boolean,
          reason: nullable(string),
          changedBy: object({ id: uuid, name: string }),
          changedAt: dateTime,
        }),
        Progress: object({
          enrollment: object({ id: uuid, status: string }),
          student: object({ id: uuid, name: string, studentCode: nullable(string) }),
          categories: {
            type: "array",
            items: object({ id: uuid, name: string, weight: number, percent: nullable(number) }),
          },
          activities: {
            type: "array",
            items: object({
              id: uuid,
              title: string,
              categoryId: uuid,
              dueAt: nullable(dateTime),
              maxPoints: number,
              released: boolean,
              points: nullable(number),
              excused: boolean,
              feedback: nullable(string),
            }),
          },
          current: gradeValue,
          completion: object({ graded: integer, total: integer }),
          final: gradeValue,
        }),
        ReportCard: object({
          institution: string,
          scale: object({ max: number, passingPercent: number }),
          student: object({ id: uuid, name: string, email: string, studentCode: nullable(string) }),
          terms: {
            type: "array",
            items: object({
              term: object({
                id: uuid,
                name: string,
                status: string,
                startsOn: date,
                endsOn: date,
              }),
              courses: {
                type: "array",
                items: object({
                  courseId: uuid,
                  subject: object({ code: string, name: string, credits: integer }),
                  section: string,
                  teacher: string,
                  status: string,
                  grade: gradeValue,
                  final: boolean,
                }),
              },
              summary: object({
                creditsAttempted: integer,
                creditsEarned: integer,
                weightedAverage: nullable(number),
              }),
            }),
          },
        }),
        CourseReport: object({
          students: integer,
          passingPercent: number,
          summary: ref("Summary"),
          distribution: {
            type: "array",
            items: object({ from: number, to: number, count: integer }),
          },
          passing: integer,
          failing: integer,
          ungraded: integer,
          atRisk: {
            type: "array",
            items: object({
              enrollmentId: uuid,
              name: string,
              current: number,
              gradedWeight: number,
            }),
          },
          activities: {
            type: "array",
            items: object({
              id: uuid,
              title: string,
              maxPoints: number,
              released: boolean,
              graded: integer,
              summary: ref("Summary"),
            }),
          },
        }),
        Summary: object({
          count: integer,
          mean: nullable(number),
          median: nullable(number),
          min: nullable(number),
          max: nullable(number),
        }),
        AdminDashboard: object({
          role: { const: "ADMIN" },
          counts: { type: "object" },
          terms: { type: "array" },
          fill: { type: "array" },
          passRates: {},
        }),
        TeacherDashboard: object({
          role: { const: "TEACHER" },
          courses: { type: "array" },
          atRisk: { type: "array" },
          upcoming: { type: "array" },
        }),
        StudentDashboard: object({
          role: { const: "STUDENT" },
          courses: { type: "array" },
          upcoming: { type: "array" },
          recent: { type: "array" },
        }),
      },
    },
  };
}
