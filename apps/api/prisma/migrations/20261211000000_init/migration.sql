-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'TEACHER', 'STUDENT');

-- CreateEnum
CREATE TYPE "TermStatus" AS ENUM ('DRAFT', 'OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('ACTIVE', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "ActivityStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateTable
CREATE TABLE "settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "institution_name" VARCHAR(120) NOT NULL DEFAULT 'EduTrack Academy',
    "scale_max_tenths" INTEGER NOT NULL DEFAULT 50,
    "passing_centi_percent" INTEGER NOT NULL DEFAULT 6000,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "role" "Role" NOT NULL,
    "password_hash" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "student_code" VARCHAR(20),
    "department" VARCHAR(80),
    "activated_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "family_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activation_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activation_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "terms" (
    "id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "status" "TermStatus" NOT NULL DEFAULT 'DRAFT',
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subjects" (
    "id" UUID NOT NULL,
    "code" VARCHAR(16) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(1000),
    "credits" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courses" (
    "id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "teacher_id" UUID NOT NULL,
    "section" VARCHAR(8) NOT NULL DEFAULT 'A',
    "capacity" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enrollments" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "status" "EnrollmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "enrolled_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawn_at" TIMESTAMPTZ(3),

    CONSTRAINT "enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grade_categories" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "weight" INTEGER NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "grade_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activities" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" VARCHAR(2000),
    "due_at" TIMESTAMPTZ(3),
    "max_points" INTEGER NOT NULL,
    "status" "ActivityStatus" NOT NULL DEFAULT 'DRAFT',
    "grades_released_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grades" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "points" INTEGER,
    "excused" BOOLEAN NOT NULL DEFAULT false,
    "feedback" VARCHAR(500),
    "version" INTEGER NOT NULL DEFAULT 1,
    "graded_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grades_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grade_audit" (
    "id" BIGSERIAL NOT NULL,
    "course_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "old_points" INTEGER,
    "new_points" INTEGER,
    "old_excused" BOOLEAN,
    "new_excused" BOOLEAN NOT NULL,
    "reason" VARCHAR(300),
    "changed_by_id" UUID NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "grade_audit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "final_grades" (
    "enrollment_id" UUID NOT NULL,
    "centi_percent" INTEGER,
    "scale_tenths" INTEGER,
    "passed" BOOLEAN,
    "computed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "final_grades_pkey" PRIMARY KEY ("enrollment_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_student_code_key" ON "users"("student_code");

-- CreateIndex
CREATE INDEX "users_role_name_idx" ON "users"("role", "name");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_family_id_idx" ON "refresh_tokens"("family_id");

-- CreateIndex
CREATE INDEX "refresh_tokens_user_id_idx" ON "refresh_tokens"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "activation_tokens_token_hash_key" ON "activation_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "activation_tokens_user_id_idx" ON "activation_tokens"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "terms_name_key" ON "terms"("name");

-- CreateIndex
CREATE UNIQUE INDEX "subjects_code_key" ON "subjects"("code");

-- CreateIndex
CREATE INDEX "courses_term_id_idx" ON "courses"("term_id");

-- CreateIndex
CREATE INDEX "courses_teacher_id_idx" ON "courses"("teacher_id");

-- CreateIndex
CREATE UNIQUE INDEX "courses_subject_id_term_id_section_key" ON "courses"("subject_id", "term_id", "section");

-- CreateIndex
CREATE INDEX "enrollments_student_id_idx" ON "enrollments"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_course_id_student_id_key" ON "enrollments"("course_id", "student_id");

-- CreateIndex
CREATE UNIQUE INDEX "enrollments_course_id_id_key" ON "enrollments"("course_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "grade_categories_course_id_name_key" ON "grade_categories"("course_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "grade_categories_course_id_id_key" ON "grade_categories"("course_id", "id");

-- CreateIndex
CREATE INDEX "activities_course_id_due_at_idx" ON "activities"("course_id", "due_at");

-- CreateIndex
CREATE UNIQUE INDEX "activities_course_id_id_key" ON "activities"("course_id", "id");

-- CreateIndex
CREATE INDEX "grades_enrollment_id_idx" ON "grades"("enrollment_id");

-- CreateIndex
CREATE UNIQUE INDEX "grades_activity_id_enrollment_id_key" ON "grades"("activity_id", "enrollment_id");

-- CreateIndex
CREATE INDEX "grade_audit_course_id_changed_at_idx" ON "grade_audit"("course_id", "changed_at");

-- CreateIndex
CREATE INDEX "grade_audit_activity_id_enrollment_id_idx" ON "grade_audit"("activity_id", "enrollment_id");

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activation_tokens" ADD CONSTRAINT "activation_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_term_id_fkey" FOREIGN KEY ("term_id") REFERENCES "terms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "courses_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "enrollments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grade_categories" ADD CONSTRAINT "grade_categories_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activities" ADD CONSTRAINT "activities_course_id_category_id_fkey" FOREIGN KEY ("course_id", "category_id") REFERENCES "grade_categories"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grades" ADD CONSTRAINT "grades_course_id_activity_id_fkey" FOREIGN KEY ("course_id", "activity_id") REFERENCES "activities"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grades" ADD CONSTRAINT "grades_course_id_enrollment_id_fkey" FOREIGN KEY ("course_id", "enrollment_id") REFERENCES "enrollments"("course_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grades" ADD CONSTRAINT "grades_graded_by_id_fkey" FOREIGN KEY ("graded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grade_audit" ADD CONSTRAINT "grade_audit_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "final_grades" ADD CONSTRAINT "final_grades_enrollment_id_fkey" FOREIGN KEY ("enrollment_id") REFERENCES "enrollments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------
-- Constraints Prisma cannot express. The services validate the same rules first, so these
-- only fire on a bug or a manual write; they keep the data consistent either way.
-- ---------------------------------------------------------------------------------------

ALTER TABLE "settings"
  ADD CONSTRAINT "settings_single_row" CHECK ("id" = 1),
  ADD CONSTRAINT "settings_scale_range" CHECK ("scale_max_tenths" BETWEEN 10 AND 1000),
  ADD CONSTRAINT "settings_passing_range" CHECK ("passing_centi_percent" BETWEEN 0 AND 10000);
INSERT INTO "settings" ("id") VALUES (1);

ALTER TABLE "users"
  ADD CONSTRAINT "users_student_code_only_for_students"
    CHECK (("role" = 'STUDENT') = ("student_code" IS NOT NULL)),
  ADD CONSTRAINT "users_department_only_for_teachers"
    CHECK ("department" IS NULL OR "role" = 'TEACHER'),
  ADD CONSTRAINT "users_email_lowercase" CHECK ("email" = lower("email"));

ALTER TABLE "terms"
  ADD CONSTRAINT "terms_dates_ordered" CHECK ("ends_on" > "starts_on"),
  ADD CONSTRAINT "terms_closed_at_matches_status"
    CHECK (("status" = 'CLOSED') = ("closed_at" IS NOT NULL));

ALTER TABLE "subjects"
  ADD CONSTRAINT "subjects_credits_range" CHECK ("credits" BETWEEN 1 AND 30);

ALTER TABLE "courses"
  ADD CONSTRAINT "courses_capacity_range" CHECK ("capacity" BETWEEN 1 AND 1000);

ALTER TABLE "enrollments"
  ADD CONSTRAINT "enrollments_withdrawn_at_matches_status"
    CHECK (("status" = 'WITHDRAWN') = ("withdrawn_at" IS NOT NULL));

ALTER TABLE "grade_categories"
  ADD CONSTRAINT "grade_categories_weight_range" CHECK ("weight" BETWEEN 0 AND 10000);

ALTER TABLE "activities"
  ADD CONSTRAINT "activities_max_points_range" CHECK ("max_points" BETWEEN 1 AND 100000),
  ADD CONSTRAINT "activities_release_requires_published"
    CHECK ("grades_released_at" IS NULL OR "status" = 'PUBLISHED');

ALTER TABLE "grades"
  ADD CONSTRAINT "grades_points_non_negative" CHECK ("points" IS NULL OR "points" >= 0),
  ADD CONSTRAINT "grades_excused_has_no_points" CHECK (NOT ("excused" AND "points" IS NOT NULL)),
  ADD CONSTRAINT "grades_version_positive" CHECK ("version" >= 1);

ALTER TABLE "final_grades"
  ADD CONSTRAINT "final_grades_percent_range"
    CHECK ("centi_percent" IS NULL OR "centi_percent" BETWEEN 0 AND 10000);

-- The grade history is append-only: no role the application uses can rewrite or remove it.
CREATE FUNCTION "grade_audit_is_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'grade_audit is append-only (% rejected)', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER "grade_audit_no_update_or_delete"
  BEFORE UPDATE OR DELETE ON "grade_audit"
  FOR EACH ROW EXECUTE FUNCTION "grade_audit_is_append_only"();
