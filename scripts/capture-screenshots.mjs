// Captures the README screenshots from a running stack whose database was freshly seeded with
// `npm run db:seed` (the gradebook shot types into cells but never saves).
// Usage (DEMO_PASSWORD is read from the environment or apps/api/.env):
//   BASE_URL=http://localhost:4173 node scripts/capture-screenshots.mjs
// PW_CHANNEL=msedge uses an installed Edge instead of a downloaded Chromium.
import { config as loadDotenv } from "dotenv";
import { chromium } from "@playwright/test";

loadDotenv({ path: "apps/api/.env", quiet: true });
const baseURL = process.env.BASE_URL ?? "http://localhost:4173";
const password = process.env.DEMO_PASSWORD;
if (!password) throw new Error("Set DEMO_PASSWORD to the password used by the seed script.");
const out = (name) => `docs/screenshots/${name}.png`;

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL || undefined,
  args: ["--lang=en-US"],
});
const contextOptions = {
  baseURL,
  locale: "en-US",
  timezoneId: "America/Bogota",
  viewport: { width: 1280, height: 860 },
  deviceScaleFactor: 1,
};

async function signIn(key, options = {}) {
  const context = await browser.newContext({ ...contextOptions, ...options });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(`${key}@edutrack.demo`);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("heading", { name: /^Hello, / }).waitFor();
  return { context, page };
}

/** Waits until no spinner is left, then lets charts and fonts paint. */
async function settle(page) {
  await page
    .locator(".spinner")
    .first()
    .waitFor({ state: "detached", timeout: 15_000 })
    .catch(() => {});
  await page.waitForTimeout(400);
}

// ---- Sign-in page.
{
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByRole("heading", { name: "Sign in" }).waitFor();
  await page.screenshot({ path: out("sign-in") });
  await context.close();
}

// ---- Administrator: institution overview, then the "term not ready" explanation.
{
  const { context, page } = await signIn("admin");
  await settle(page);
  await page.screenshot({ path: out("admin-dashboard"), fullPage: true });

  await page.getByRole("link", { name: "Terms", exact: true }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Close term" }).click();
  await page.getByRole("alert").waitFor();
  await page.screenshot({ path: out("term-not-ready") });

  await page.getByRole("link", { name: "People", exact: true }).click();
  await page.getByRole("button", { name: "New account" }).click();
  const form = page.locator("section", { has: page.getByRole("heading", { name: "New account" }) });
  await form.getByLabel("Full name").fill("Elena Prieto");
  await form.getByLabel("Email").fill("elena.prieto@edutrack.demo");
  await form.getByLabel("Student code").fill("U-ELENA");
  await form.getByRole("button", { name: "Create and get link" }).click();
  await page.getByRole("textbox", { name: "Activation link" }).waitFor();
  await settle(page);
  await page.screenshot({ path: out("activation-link") });
  await context.close();
}

// ---- Teacher: dashboard, gradebook with unsaved edits, course report.
{
  const { context, page } = await signIn("carlos");
  await settle(page);
  await page.screenshot({ path: out("teacher-dashboard"), fullPage: true });

  await page.getByRole("link", { name: /CS201-A/ }).click();
  const cells = page.getByRole("textbox", { name: /, Assignment 2 \(out of 50\)$/ });
  await cells.first().waitFor();
  for (const cell of await cells.all()) {
    if ((await cell.inputValue()) === "") {
      await cell.fill("38");
      break;
    }
  }
  const quiz = page.getByRole("textbox", { name: /, Quiz 1 \(out of 20\)$/ }).nth(2);
  await quiz.fill("17.5");
  await page.getByLabel("Reason for changing released grades").fill("Re-marked question 4");
  await page.screenshot({ path: out("gradebook") });

  await page.getByRole("button", { name: "Discard" }).click();
  await page.getByRole("tab", { name: "Report" }).click();
  await page.getByRole("img", { name: "Students by current grade (%)" }).waitFor();
  await page.locator(".bar-group").nth(7).hover();
  await page.screenshot({ path: out("course-report"), fullPage: true });
  await context.close();
}

// ---- Student: dashboard, course progress and report card; one dark-mode view.
{
  const { context, page } = await signIn("valentina");
  await settle(page);
  await page.screenshot({ path: out("student-dashboard"), fullPage: true });

  await page.getByRole("link", { name: /CS201-A/ }).click();
  await page.getByRole("heading", { name: "By category" }).waitFor();
  await settle(page);
  await page.screenshot({ path: out("student-progress"), fullPage: true });

  await page.getByRole("link", { name: "Report card" }).click();
  await page.getByRole("heading", { name: "Report card" }).waitFor();
  await settle(page);
  await page.screenshot({ path: out("report-card"), fullPage: true });
  await context.close();
}
{
  const { context, page } = await signIn("carlos", { colorScheme: "dark" });
  await page.getByRole("link", { name: /CS201-A/ }).click();
  await page.getByRole("tab", { name: "Report" }).click();
  await page.getByRole("img", { name: "Students by current grade (%)" }).waitFor();
  await settle(page);
  await page.screenshot({ path: out("course-report-dark"), fullPage: true });
  await context.close();
}

await browser.close();
console.log("Screenshots written to docs/screenshots/");
