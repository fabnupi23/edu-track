import type { GradeScale } from "@edutrack/grading";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { Db, PrismaClient } from "../../lib/prisma.js";
import { parse } from "../../lib/validation.js";

export interface SettingsDto {
  institutionName: string;
  /** Top of the reporting scale, e.g. 5 for 0.0-5.0. */
  scaleMax: number;
  /** Lowest passing percentage. */
  passingPercent: number;
}

export const updateSettingsSchema = z.object({
  institutionName: z.string().trim().min(1).max(120),
  scaleMax: z
    .number()
    .min(1)
    .max(100)
    .refine((v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9, {
      message: "must have at most one decimal place",
    }),
  passingPercent: z
    .number()
    .min(0)
    .max(100)
    .refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9, {
      message: "must have at most two decimal places",
    }),
});

interface SettingsRow {
  institutionName: string;
  scaleMaxTenths: number;
  passingCentiPercent: number;
}

const toDto = (row: SettingsRow): SettingsDto => ({
  institutionName: row.institutionName,
  scaleMax: row.scaleMaxTenths / 10,
  passingPercent: row.passingCentiPercent / 100,
});

export class SettingsService {
  constructor(private readonly prisma: PrismaClient) {}

  async get(db: Db = this.prisma): Promise<SettingsDto> {
    return toDto(await db.settings.findUniqueOrThrow({ where: { id: 1 } }));
  }

  async scale(db: Db = this.prisma): Promise<GradeScale> {
    const row = await db.settings.findUniqueOrThrow({ where: { id: 1 } });
    return { maxTenths: row.scaleMaxTenths, passingPercent: row.passingCentiPercent / 100 };
  }

  async update(input: z.infer<typeof updateSettingsSchema>): Promise<SettingsDto> {
    return toDto(
      await this.prisma.settings.update({
        where: { id: 1 },
        data: {
          institutionName: input.institutionName,
          scaleMaxTenths: Math.round(input.scaleMax * 10),
          passingCentiPercent: Math.round(input.passingPercent * 100),
        },
      }),
    );
  }
}

export function settingsRouter(settings: SettingsService, adminOnly: RequestHandler): Router {
  const router = Router();
  router.get("/", async (_req, res) => {
    res.json(await settings.get());
  });
  router.put("/", adminOnly, async (req, res) => {
    res.json(await settings.update(parse(updateSettingsSchema, req.body)));
  });
  return router;
}
