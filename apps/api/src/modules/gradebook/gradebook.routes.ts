import { Router } from "express";
import { currentUser } from "../../http/middleware/authenticate.js";
import { idParamsSchema } from "../../lib/schemas.js";
import { parse } from "../../lib/validation.js";
import type { ActivitiesService } from "./activities.service.js";
import {
  activityParamsSchema,
  createActivitySchema,
  gradeChangesSchema,
  historyQuerySchema,
  schemeSchema,
  updateActivitySchema,
} from "./gradebook.schemas.js";
import type { GradesService } from "./grades.service.js";
import type { SchemeService } from "./scheme.service.js";

/** Mounted at /courses; every handler scopes access through courseFor(). */
export function gradebookRouter(
  scheme: SchemeService,
  activities: ActivitiesService,
  grades: GradesService,
): Router {
  const router = Router();

  router.get("/:id/categories", async (req, res) => {
    res.json(await scheme.get(currentUser(req), parse(idParamsSchema, req.params).id));
  });
  router.put("/:id/categories", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await scheme.replace(currentUser(req), id, parse(schemeSchema, req.body)));
  });

  router.get("/:id/activities", async (req, res) => {
    res.json(await activities.list(currentUser(req), parse(idParamsSchema, req.params).id));
  });
  router.post("/:id/activities", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res
      .status(201)
      .json(await activities.create(currentUser(req), id, parse(createActivitySchema, req.body)));
  });
  router.patch("/:id/activities/:activityId", async (req, res) => {
    const { id, activityId } = parse(activityParamsSchema, req.params);
    const input = parse(updateActivitySchema, req.body);
    res.json(await activities.update(currentUser(req), id, activityId, input));
  });
  router.delete("/:id/activities/:activityId", async (req, res) => {
    const { id, activityId } = parse(activityParamsSchema, req.params);
    await activities.remove(currentUser(req), id, activityId);
    res.status(204).end();
  });
  for (const action of ["publish", "unpublish", "release"] as const) {
    router.post(`/:id/activities/:activityId/${action}`, async (req, res) => {
      const { id, activityId } = parse(activityParamsSchema, req.params);
      res.json(await activities[action](currentUser(req), id, activityId));
    });
  }

  router.get("/:id/gradebook", async (req, res) => {
    res.json(await grades.gradebook(currentUser(req), parse(idParamsSchema, req.params).id));
  });
  router.put("/:id/gradebook", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json({
      saved: await grades.save(currentUser(req), id, parse(gradeChangesSchema, req.body)),
    });
  });
  router.get("/:id/grade-history", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await grades.history(currentUser(req), id, parse(historyQuerySchema, req.query)));
  });

  return router;
}
