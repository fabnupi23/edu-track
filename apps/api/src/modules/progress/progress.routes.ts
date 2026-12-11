import { Router } from "express";
import { z } from "zod";
import { currentUser } from "../../http/middleware/authenticate.js";
import { idParamsSchema, uuidSchema } from "../../lib/schemas.js";
import { parse } from "../../lib/validation.js";
import type { ProgressService } from "./progress.service.js";

const progressQuery = z.object({ enrollmentId: uuidSchema.optional() });

/** Mounted at /courses. */
export function progressRouter(progress: ProgressService): Router {
  const router = Router();
  router.get("/:id/progress", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const { enrollmentId } = parse(progressQuery, req.query);
    res.json(await progress.progress(currentUser(req), id, enrollmentId));
  });
  return router;
}

/** Mounted at /students. */
export function studentsRouter(progress: ProgressService): Router {
  const router = Router();
  router.get("/:id/report-card", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.set("Cache-Control", "no-store").json(await progress.reportCard(currentUser(req), id));
  });
  return router;
}
