import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import type { Env } from "./config/env.js";
import { authenticate, requireRole } from "./http/middleware/authenticate.js";
import { errorHandler, notFoundHandler } from "./http/middleware/error-handler.js";
import { requestLogging } from "./http/middleware/request-logging.js";
import { buildOpenApiDocument } from "./http/openapi.js";
import type { Logger } from "./lib/logger.js";
import type { PrismaClient } from "./lib/prisma.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { AuthService } from "./modules/auth/auth.service.js";
import { coursesRouter } from "./modules/courses/courses.routes.js";
import { CoursesService } from "./modules/courses/courses.service.js";
import { DashboardService, dashboardRouter } from "./modules/dashboard/dashboard.js";
import { ActivitiesService } from "./modules/gradebook/activities.service.js";
import { gradebookRouter } from "./modules/gradebook/gradebook.routes.js";
import { GradesService } from "./modules/gradebook/grades.service.js";
import { SchemeService } from "./modules/gradebook/scheme.service.js";
import { progressRouter, studentsRouter } from "./modules/progress/progress.routes.js";
import { ProgressService } from "./modules/progress/progress.service.js";
import { ReportsService, reportsRouter } from "./modules/reports/reports.js";
import { SettingsService, settingsRouter } from "./modules/settings/settings.js";
import { SubjectsService, subjectsRouter } from "./modules/subjects/subjects.js";
import { TermsService, termsRouter } from "./modules/terms/terms.js";
import { usersRouter } from "./modules/users/users.routes.js";
import { UsersService } from "./modules/users/users.service.js";
import { VERSION } from "./version.js";

export interface AppDependencies {
  env: Env;
  prisma: PrismaClient;
  logger: Logger;
  /** Injectable clock (dashboards' "upcoming" windows); defaults to the system time. */
  clock?: () => Date;
}

export interface Services {
  auth: AuthService;
  users: UsersService;
  settings: SettingsService;
  terms: TermsService;
  subjects: SubjectsService;
  courses: CoursesService;
  scheme: SchemeService;
  activities: ActivitiesService;
  grades: GradesService;
  progress: ProgressService;
  reports: ReportsService;
  dashboard: DashboardService;
}

export function createServices({
  env,
  prisma,
  clock = () => new Date(),
}: AppDependencies): Services {
  const auth = new AuthService(prisma, env);
  const settings = new SettingsService(prisma);
  return {
    auth,
    users: new UsersService(prisma, auth),
    settings,
    terms: new TermsService(prisma, settings),
    subjects: new SubjectsService(prisma),
    courses: new CoursesService(prisma),
    scheme: new SchemeService(prisma),
    activities: new ActivitiesService(prisma),
    grades: new GradesService(prisma, settings),
    progress: new ProgressService(prisma, settings),
    reports: new ReportsService(prisma, settings),
    dashboard: new DashboardService(prisma, settings, clock),
  };
}

/** Application factory: all collaborators are injected, which keeps tests isolated. */
export function createApp(deps: AppDependencies, services = createServices(deps)): Express {
  const { env, prisma, logger } = deps;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", env.TRUST_PROXY);
  app.set("query parser", "simple");

  app.use(requestLogging(logger));
  app.use(helmet());
  if (env.CORS_ORIGINS.length > 0) {
    app.use(
      cors({ origin: env.CORS_ORIGINS, credentials: true, exposedHeaders: ["X-Request-ID"] }),
    );
  }
  // Gradebook batches (up to 500 cells) are the largest bodies.
  app.use(express.json({ limit: "256kb" }));
  app.use(cookieParser());

  const requireAuth = authenticate(services.auth);
  const adminOnly = requireRole("ADMIN");

  app.get("/health", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: "ok", database: "ok", version: VERSION });
    } catch (error) {
      logger.error({ err: error }, "health check failed");
      res.status(503).json({ status: "degraded", database: "unavailable", version: VERSION });
    }
  });

  const openApi = buildOpenApiDocument(VERSION);
  app.get("/openapi.json", (_req, res) => {
    res.json(openApi);
  });
  app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApi));

  const v1 = express.Router();
  // Nothing behind /api/v1 may be cached by browsers or proxies: it is all personal data.
  v1.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  v1.use("/auth", authRouter(services.auth, requireAuth, env));
  v1.use(requireAuth);
  v1.use("/users", adminOnly, usersRouter(services.users));
  v1.use("/settings", settingsRouter(services.settings, adminOnly));
  v1.use("/terms", termsRouter(services.terms, adminOnly));
  v1.use("/subjects", subjectsRouter(services.subjects, adminOnly));
  v1.use("/courses", coursesRouter(services.courses, adminOnly));
  v1.use("/courses", gradebookRouter(services.scheme, services.activities, services.grades));
  v1.use("/courses", progressRouter(services.progress));
  v1.use("/courses", reportsRouter(services.reports));
  v1.use("/students", studentsRouter(services.progress));
  v1.use("/dashboard", dashboardRouter(services.dashboard));
  app.use("/api/v1", v1);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return app;
}
