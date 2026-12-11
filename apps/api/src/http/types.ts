import type { AuthUser } from "../modules/auth/auth.service.js";

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
  }
}

export {};
