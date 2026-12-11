import { Router, type RequestHandler } from "express";
import { currentUser } from "../../http/middleware/authenticate.js";
import { idParamsSchema } from "../../lib/schemas.js";
import { parse } from "../../lib/validation.js";
import {
  createCourseSchema,
  enrollSchema,
  enrollmentParamsSchema,
  listCoursesSchema,
  updateCourseSchema,
} from "./courses.schemas.js";
import type { CoursesService } from "./courses.service.js";

export function coursesRouter(courses: CoursesService, adminOnly: RequestHandler): Router {
  const router = Router();

  router.get("/", async (req, res) => {
    const { termId } = parse(listCoursesSchema, req.query);
    res.json(await courses.list(currentUser(req), termId ? { termId } : {}));
  });

  router.post("/", adminOnly, async (req, res) => {
    res.status(201).json(await courses.create(parse(createCourseSchema, req.body)));
  });

  router.get("/:id", async (req, res) => {
    res.json(await courses.get(currentUser(req), parse(idParamsSchema, req.params).id));
  });

  router.patch("/:id", adminOnly, async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await courses.update(currentUser(req), id, parse(updateCourseSchema, req.body)));
  });

  router.delete("/:id", adminOnly, async (req, res) => {
    await courses.remove(currentUser(req), parse(idParamsSchema, req.params).id);
    res.status(204).end();
  });

  // Teachers see their own roster; only administrators change it.
  router.get("/:id/enrollments", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await courses.enrollments(currentUser(req), id));
  });

  router.post("/:id/enrollments", adminOnly, async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    const { studentId } = parse(enrollSchema, req.body);
    res.status(201).json(await courses.enroll(currentUser(req), id, studentId));
  });

  router.post("/:id/enrollments/:enrollmentId/withdraw", adminOnly, async (req, res) => {
    const { id, enrollmentId } = parse(enrollmentParamsSchema, req.params);
    res.json(await courses.withdraw(currentUser(req), id, enrollmentId));
  });

  return router;
}
