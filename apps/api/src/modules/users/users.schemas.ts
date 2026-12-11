import { z } from "zod";
import { emailSchema } from "../auth/auth.schemas.js";
import { optionalText, paginationSchema } from "../../lib/schemas.js";

export const roleSchema = z.enum(["ADMIN", "TEACHER", "STUDENT"]);

const studentCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9-]{3,20}$/, "must be 3-20 letters, digits or hyphens")
  .transform((value) => value.toUpperCase());

export const createUserSchema = z
  .object({
    email: emailSchema,
    name: z.string().trim().min(1).max(100),
    role: roleSchema,
    studentCode: studentCode.optional(),
    department: optionalText(80),
  })
  .superRefine((value, ctx) => {
    if (value.role === "STUDENT" && !value.studentCode) {
      ctx.addIssue({ code: "custom", path: ["studentCode"], message: "is required for students" });
    }
    if (value.role !== "STUDENT" && value.studentCode) {
      ctx.addIssue({ code: "custom", path: ["studentCode"], message: "is only for students" });
    }
    if (value.role !== "TEACHER" && value.department) {
      ctx.addIssue({ code: "custom", path: ["department"], message: "is only for teachers" });
    }
  });

export const updateUserSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    studentCode: studentCode.optional(),
    department: optionalText(80).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "nothing to update" });

export const listUsersSchema = paginationSchema.extend({
  role: roleSchema.optional(),
  q: z.string().trim().max(100).optional(),
  active: z.enum(["true", "false"]).optional(),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
export type ListUsersInput = z.infer<typeof listUsersSchema>;
