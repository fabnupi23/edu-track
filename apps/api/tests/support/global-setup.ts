import "dotenv/config";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import pg from "pg";

/** Recreates the test schema from the Prisma migrations once per test run. */
export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error("TEST_DATABASE_URL must be set (see .env.example)");
  }
  const database = new URL(url).pathname.slice(1);
  if (!database.endsWith("_test")) {
    // The schema is dropped below: refuse to touch anything that is not a test database.
    throw new Error(`Refusing to run tests against "${database}": name must end in "_test"`);
  }

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("DROP SCHEMA IF EXISTS public CASCADE");
    await client.query("CREATE SCHEMA public");
  } finally {
    await client.end();
  }

  // npm workspaces may hoist the CLI to the repository root, so resolve it like Node does.
  const prismaCli = createRequire(import.meta.url).resolve("prisma/build/index.js");
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
}
