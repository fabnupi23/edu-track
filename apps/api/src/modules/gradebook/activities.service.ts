import { fromCentiPoints, toCentiPoints } from "@edutrack/grading";
import { ConflictError, NotFoundError, ValidationError } from "../../lib/errors.js";
import { type Db, type PrismaClient } from "../../lib/prisma.js";
import type { ActivityStatus } from "../../generated/prisma/enums.js";
import { assertTermWritable, courseFor, lockTerm } from "../access.js";
import type { AuthUser } from "../auth/auth.service.js";
import type { CreateActivityInput, UpdateActivityInput } from "./gradebook.schemas.js";

export interface ActivityDto {
  id: string;
  categoryId: string;
  title: string;
  description: string | null;
  dueAt: Date | null;
  maxPoints: number;
  status: ActivityStatus;
  gradesReleasedAt: Date | null;
  /** Grades entered so far (teachers and administrators only). */
  gradedCount?: number;
}

interface ActivityRow {
  id: string;
  categoryId: string;
  title: string;
  description: string | null;
  dueAt: Date | null;
  maxPoints: number;
  status: ActivityStatus;
  gradesReleasedAt: Date | null;
}

export const toActivityDto = (row: ActivityRow): ActivityDto => ({
  id: row.id,
  categoryId: row.categoryId,
  title: row.title,
  description: row.description,
  dueAt: row.dueAt,
  maxPoints: fromCentiPoints(row.maxPoints),
  status: row.status,
  gradesReleasedAt: row.gradesReleasedAt,
});

export class ActivitiesService {
  constructor(private readonly prisma: PrismaClient) {}

  async list(user: AuthUser, courseId: string): Promise<ActivityDto[]> {
    await courseFor(this.prisma, user, courseId, "view");
    const student = user.role === "STUDENT";
    const rows = await this.prisma.activity.findMany({
      where: { courseId, ...(student ? { status: "PUBLISHED" } : {}) },
      include: {
        _count: {
          select: { grades: { where: { OR: [{ points: { not: null } }, { excused: true }] } } },
        },
      },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    });
    return rows.map((row) => ({
      ...toActivityDto(row),
      ...(student ? {} : { gradedCount: row._count.grades }),
    }));
  }

  async create(user: AuthUser, courseId: string, input: CreateActivityInput): Promise<ActivityDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.writable(tx, user, courseId);
      await this.assertCategory(tx, courseId, input.categoryId);
      const row = await tx.activity.create({
        data: {
          courseId,
          categoryId: input.categoryId,
          title: input.title,
          description: input.description ?? null,
          dueAt: input.dueAt ? new Date(input.dueAt) : null,
          maxPoints: toCentiPoints(input.maxPoints),
        },
      });
      return toActivityDto(row);
    });
  }

  async update(
    user: AuthUser,
    courseId: string,
    activityId: string,
    input: UpdateActivityInput,
  ): Promise<ActivityDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.writable(tx, user, courseId);
      const activity = await this.find(tx, courseId, activityId);
      if (input.categoryId) await this.assertCategory(tx, courseId, input.categoryId);
      if (input.maxPoints !== undefined && toCentiPoints(input.maxPoints) !== activity.maxPoints) {
        if ((await this.gradeCount(tx, activityId)) > 0) {
          throw new ConflictError(
            "The maximum score cannot change once grades have been entered",
            "activity_graded",
          );
        }
      }
      const row = await tx.activity.update({
        where: { id: activityId },
        data: {
          ...(input.categoryId ? { categoryId: input.categoryId } : {}),
          ...(input.title ? { title: input.title } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.dueAt !== undefined
            ? { dueAt: input.dueAt ? new Date(input.dueAt) : null }
            : {}),
          ...(input.maxPoints !== undefined ? { maxPoints: toCentiPoints(input.maxPoints) } : {}),
        },
      });
      return toActivityDto(row);
    });
  }

  async remove(user: AuthUser, courseId: string, activityId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.writable(tx, user, courseId);
      await this.find(tx, courseId, activityId);
      if ((await tx.grade.count({ where: { activityId } })) > 0) {
        throw new ConflictError("An activity with grades cannot be deleted", "activity_graded");
      }
      await tx.activity.delete({ where: { id: activityId } });
    });
  }

  async publish(user: AuthUser, courseId: string, activityId: string): Promise<ActivityDto> {
    return this.transition(user, courseId, activityId, (activity) => {
      if (activity.status === "PUBLISHED") throw new ConflictError("Already published");
      return { status: "PUBLISHED" };
    });
  }

  async unpublish(user: AuthUser, courseId: string, activityId: string): Promise<ActivityDto> {
    return this.transition(user, courseId, activityId, async (activity, tx) => {
      if (activity.status === "DRAFT") throw new ConflictError("The activity is not published");
      if ((await tx.grade.count({ where: { activityId } })) > 0) {
        throw new ConflictError("An activity with grades cannot be unpublished", "activity_graded");
      }
      return { status: "DRAFT" };
    });
  }

  /** Makes the activity's grades visible to students. Releasing cannot be undone. */
  async release(user: AuthUser, courseId: string, activityId: string): Promise<ActivityDto> {
    return this.transition(user, courseId, activityId, (activity) => {
      if (activity.status !== "PUBLISHED") {
        throw new ConflictError("Publish the activity before releasing its grades");
      }
      if (activity.gradesReleasedAt) throw new ConflictError("Grades are already released");
      return { gradesReleasedAt: new Date() };
    });
  }

  private async transition(
    user: AuthUser,
    courseId: string,
    activityId: string,
    decide: (
      activity: ActivityRow,
      tx: Db,
    ) =>
      | { status?: ActivityStatus; gradesReleasedAt?: Date }
      | Promise<{ status?: ActivityStatus; gradesReleasedAt?: Date }>,
  ): Promise<ActivityDto> {
    return this.prisma.$transaction(async (tx) => {
      await this.writable(tx, user, courseId);
      await tx.$queryRaw`SELECT id FROM activities WHERE id = ${activityId}::uuid FOR UPDATE`;
      const activity = await this.find(tx, courseId, activityId);
      const data = await decide(activity, tx);
      return toActivityDto(await tx.activity.update({ where: { id: activityId }, data }));
    });
  }

  private async writable(tx: Db, user: AuthUser, courseId: string): Promise<void> {
    const course = await courseFor(tx, user, courseId, "manage");
    assertTermWritable(await lockTerm(tx, course.termId, "share"));
  }

  private async find(tx: Db, courseId: string, activityId: string): Promise<ActivityRow> {
    const activity = await tx.activity.findFirst({ where: { id: activityId, courseId } });
    if (!activity) throw new NotFoundError("Activity not found");
    return activity;
  }

  private async assertCategory(tx: Db, courseId: string, categoryId: string): Promise<void> {
    const category = await tx.gradeCategory.findFirst({
      where: { id: categoryId, courseId },
      select: { id: true },
    });
    if (!category) {
      throw new ValidationError("Request validation failed", [
        { path: "categoryId", message: "is not a category of this course" },
      ]);
    }
  }

  private gradeCount(tx: Db, activityId: string): Promise<number> {
    return tx.grade.count({ where: { activityId } });
  }
}
