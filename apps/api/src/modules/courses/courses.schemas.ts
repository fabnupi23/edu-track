import { z } from "zod";
import { uuidSchema } from "../../lib/schemas.js";

const section = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{1,8}$/, "must be 1-8 letters or digits")
  .transform((value) => value.toUpperCase());
const capacity = z.number().int().min(1).max(1000);

export const createCourseSchema = z.object({
  subjectId: uuidSchema,
  termId: uuidSchema,
  teacherId: uuidSchema,
  section: section.default("A"),
  capacity,
});

export const updateCourseSchema = z
  .object({ teacherId: uuidSchema, section, capacity })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "nothing to update" });

export const listCoursesSchema = z.object({ termId: uuidSchema.optional() });

export const enrollSchema = z.object({ studentId: uuidSchema });

export const enrollmentParamsSchema = z.object({ id: uuidSchema, enrollmentId: uuidSchema });

export type CreateCourseInput = z.infer<typeof createCourseSchema>;
export type UpdateCourseInput = z.infer<typeof updateCourseSchema>;
