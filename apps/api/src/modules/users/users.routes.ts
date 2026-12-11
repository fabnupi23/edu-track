import { Router } from "express";
import { currentUser } from "../../http/middleware/authenticate.js";
import { idParamsSchema } from "../../lib/schemas.js";
import { parse } from "../../lib/validation.js";
import { createUserSchema, listUsersSchema, updateUserSchema } from "./users.schemas.js";
import type { UsersService } from "./users.service.js";

/** Account management; mounted behind requireRole("ADMIN"). */
export function usersRouter(users: UsersService): Router {
  const router = Router();

  router.get("/", async (req, res) => {
    res.json(await users.list(parse(listUsersSchema, req.query)));
  });

  router.post("/", async (req, res) => {
    const result = await users.create(parse(createUserSchema, req.body));
    res.status(201).set("Cache-Control", "no-store").json(result);
  });

  router.get("/:id", async (req, res) => {
    res.json(await users.get(parse(idParamsSchema, req.params).id));
  });

  router.patch("/:id", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await users.update(currentUser(req), id, parse(updateUserSchema, req.body)));
  });

  router.post("/:id/activation", async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res
      .status(201)
      .set("Cache-Control", "no-store")
      .json(await users.reissueActivation(id));
  });

  return router;
}
