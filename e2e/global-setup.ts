import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import pg from "pg";

/**
 * Prepares a clean e2e database on every run: recreates the schema, applies the migrations (the
 * API never migrates on start) and loads the demo school (terms, courses, gradebooks).
 */
export default async function globalSetup(): Promise<void> {
  const url = process.env.E2E_DATABASE_URL ?? "";
  const database = new URL(url).pathname.slice(1);
  if (!database.endsWith("_e2e")) {
    // The schema is dropped below: refuse to touch anything that is not an e2e database.
    throw new Error(`Refusing to reset "${database}": the e2e database name must end in "_e2e"`);
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("DROP SCHEMA IF EXISTS public CASCADE");
    await client.query("CREATE SCHEMA public");
  } finally {
    await client.end();
  }

  const env = { ...process.env, DATABASE_URL: url };
  const prismaCli = createRequire(import.meta.url).resolve("prisma/build/index.js");
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: "apps/api",
    env,
    stdio: "pipe",
  });
  execFileSync(process.execPath, ["dist/scripts/seed.js"], { cwd: "apps/api", env, stdio: "pipe" });
}
