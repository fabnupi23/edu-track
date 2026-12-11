import { z } from "zod";

export const uuidSchema = z.uuid({ message: "must be a valid UUID" });

export const idParamsSchema = z.object({ id: uuidSchema });

/** Points with at most two decimals, e.g. 4.25 (converted to centi-points by the services). */
export const pointsSchema = z
  .number()
  .min(0)
  .max(1000)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-9, {
    message: "must have at most two decimal places",
  });

/** A calendar date as YYYY-MM-DD. */
export const dateSchema = z.iso.date();

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** Trimmed text that is empty-to-null, for optional free-text fields. */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value ? value : null));
