import { FULL_WEIGHT, basisPointsToPercent, percentToBasisPoints } from "@edutrack/grading";
import { ConflictError, ValidationError } from "../../lib/errors.js";
import type { PrismaClient } from "../../lib/prisma.js";
import { assertTermWritable, courseFor, lockTerm } from "../access.js";
import type { AuthUser } from "../auth/auth.service.js";
import type { SchemeInput } from "./gradebook.schemas.js";

export interface CategoryDto {
  id: string;
  name: string;
  /** Percentage of the course grade. */
  weight: number;
  position: number;
  activityCount: number;
}

export class SchemeService {
  constructor(private readonly prisma: PrismaClient) {}

  async get(user: AuthUser, courseId: string): Promise<CategoryDto[]> {
    await courseFor(this.prisma, user, courseId, "view");
    const rows = await this.prisma.gradeCategory.findMany({
      where: { courseId },
      include: { _count: { select: { activities: true } } },
      orderBy: [{ position: "asc" }, { name: "asc" }],
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      weight: basisPointsToPercent(row.weight),
      position: row.position,
      activityCount: row._count.activities,
    }));
  }

  /**
   * Replaces the whole scheme atomically. A non-empty scheme must add up to exactly 100 %,
   * so a course never has a half-edited scheme; categories that still hold activities cannot
   * be removed.
   */
  async replace(user: AuthUser, courseId: string, input: SchemeInput): Promise<CategoryDto[]> {
    const weights = input.categories.map((c) => percentToBasisPoints(c.weight));
    const total = weights.reduce((sum, w) => sum + w, 0);
    if (input.categories.length > 0 && total !== FULL_WEIGHT) {
      throw new ValidationError("Request validation failed", [
        {
          path: "categories",
          message: `weights must add up to 100 % (they add up to ${total / 100} %)`,
        },
      ]);
    }
    const names = input.categories.map((c) => c.name.toLowerCase());
    if (new Set(names).size !== names.length) {
      throw new ValidationError("Request validation failed", [
        { path: "categories", message: "category names must be unique" },
      ]);
    }

    await this.prisma.$transaction(async (tx) => {
      const course = await courseFor(tx, user, courseId, "manage");
      assertTermWritable(await lockTerm(tx, course.termId, "share"));
      const existing = await tx.gradeCategory.findMany({
        where: { courseId },
        include: { _count: { select: { activities: true } } },
      });
      const existingIds = new Set(existing.map((c) => c.id));
      input.categories.forEach((c, index) => {
        if (c.id && !existingIds.has(c.id)) {
          throw new ValidationError("Request validation failed", [
            { path: `categories.${index}.id`, message: "is not a category of this course" },
          ]);
        }
      });
      const kept = new Set(input.categories.flatMap((c) => (c.id ? [c.id] : [])));
      const removed = existing.filter((c) => !kept.has(c.id));
      const blocked = removed.filter((c) => c._count.activities > 0);
      if (blocked.length > 0) {
        throw new ConflictError(
          `Move or delete the activities of ${blocked.map((c) => `"${c.name}"`).join(", ")} first`,
          "category_in_use",
        );
      }
      await tx.gradeCategory.deleteMany({ where: { id: { in: removed.map((c) => c.id) } } });
      // Two phases so renames that swap names never collide with the unique (course, name) key.
      for (const id of kept) {
        await tx.gradeCategory.update({ where: { id }, data: { name: id } });
      }
      for (const [index, c] of input.categories.entries()) {
        const data = { name: c.name, weight: weights[index] as number, position: index };
        if (c.id) {
          await tx.gradeCategory.update({ where: { id: c.id }, data });
        } else {
          await tx.gradeCategory.create({ data: { ...data, courseId } });
        }
      }
    });
    return this.get(user, courseId);
  }
}
