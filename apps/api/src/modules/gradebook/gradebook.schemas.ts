import { z } from "zod";
import { optionalText, pointsSchema, uuidSchema } from "../../lib/schemas.js";

const percentWeight = z
  .number()
  .min(0)
  .max(100)
  .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, {
    message: "must have at most two decimal places",
  });

export const schemeSchema = z.object({
  categories: z
    .array(
      z.object({
        id: uuidSchema.optional(),
        name: z.string().trim().min(1).max(60),
        weight: percentWeight,
      }),
    )
    .max(12),
});

const activityFields = {
  categoryId: uuidSchema,
  title: z.string().trim().min(1).max(120),
  description: optionalText(2000),
  dueAt: z.iso.datetime({ offset: true }).nullish(),
  maxPoints: pointsSchema.refine((v) => v > 0, { message: "must be greater than 0" }),
};

export const createActivitySchema = z.object(activityFields);
export const updateActivitySchema = z
  .object(activityFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "nothing to update" });

export const activityParamsSchema = z.object({ id: uuidSchema, activityId: uuidSchema });

export const gradeChangesSchema = z
  .object({
    reason: optionalText(300),
    changes: z
      .array(
        z.object({
          activityId: uuidSchema,
          enrollmentId: uuidSchema,
          points: pointsSchema.nullable(),
          excused: z.boolean().default(false),
          feedback: optionalText(500),
          /** Version the client last saw; 0 for a cell that had no grade. */
          version: z.number().int().min(0),
        }),
      )
      .min(1)
      .max(500),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.changes.forEach((change, index) => {
      const key = `${change.activityId}:${change.enrollmentId}`;
      if (seen.has(key)) {
        ctx.addIssue({ code: "custom", path: ["changes", index], message: "duplicate cell" });
      }
      seen.add(key);
      if (change.excused && change.points !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["changes", index, "points"],
          message: "must be null when the work is excused",
        });
      }
    });
  });

export const historyQuerySchema = z.object({
  activityId: uuidSchema.optional(),
  enrollmentId: uuidSchema.optional(),
});

export type SchemeInput = z.infer<typeof schemeSchema>;
export type CreateActivityInput = z.infer<typeof createActivitySchema>;
export type UpdateActivityInput = z.infer<typeof updateActivitySchema>;
export type GradeChangesInput = z.infer<typeof gradeChangesSchema>;
