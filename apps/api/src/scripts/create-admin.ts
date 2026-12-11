import "dotenv/config";
import { parseArgs } from "node:util";
import { loadEnv } from "../config/env.js";
import { createLogger } from "../lib/logger.js";
import { createPrismaClient } from "../lib/prisma.js";
import { AuthService } from "../modules/auth/auth.service.js";
import { createUserSchema } from "../modules/users/users.schemas.js";
import { UsersService } from "../modules/users/users.service.js";

/**
 * Bootstraps the first administrator of a fresh installation:
 *
 *   npm run create-admin -w apps/api -- --email registrar@school.edu --name "Registrar"
 *
 * No password is ever passed on the command line or stored in the environment: the command
 * prints a one-time activation token, which the person uses on the web app's /activate page.
 */
const logger = createLogger("info");

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { email: { type: "string" }, name: { type: "string" } },
  });
  const input = createUserSchema.parse({ email: values.email, name: values.name, role: "ADMIN" });
  const env = loadEnv();
  const prisma = createPrismaClient(env.DATABASE_URL);
  try {
    const users = new UsersService(prisma, new AuthService(prisma, env));
    const { user, activation } = await users.create(input);
    logger.info(
      { userId: user.id, email: user.email, expiresAt: activation.expiresAt },
      "administrator created",
    );
    // Printed on stdout (not through the logger, whose output may be shipped elsewhere).
    process.stdout.write(
      `\nActivation token (shown once):\n${activation.token}\n\nOpen /activate#token=<token> on the web app to choose a password.\n`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  logger.error({ err: error }, "could not create the administrator");
  process.exit(1);
});
