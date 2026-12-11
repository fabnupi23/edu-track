import "dotenv/config";
import { createLogger } from "../lib/logger.js";
import { createPrismaClient } from "../lib/prisma.js";
import { demoEmail, seed } from "./demo-data.js";

/** Usage: DEMO_PASSWORD=... npm run db:seed (every demo account gets that password). */
const logger = createLogger("info");
const url = process.env.DATABASE_URL;
const password = process.env.DEMO_PASSWORD ?? "";

async function main(): Promise<void> {
  if (!url) throw new Error("DATABASE_URL must be set");
  if (password.length < 12) throw new Error("DEMO_PASSWORD must be set (12+ characters)");
  const prisma = createPrismaClient(url);
  try {
    await seed(prisma, password);
    logger.info(
      { accounts: ["admin", "carlos", "maria", "valentina", "mateo"].map(demoEmail) },
      "demo data loaded; every demo account uses DEMO_PASSWORD",
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  logger.error({ err: error }, "seeding failed");
  process.exit(1);
});
