import { type Browser, type Page, expect, test } from "@playwright/test";

/**
 * End-to-end journeys against the built app (vite preview with the production CSP), the
 * compiled API and a freshly seeded database (see global-setup.ts).
 */

const password = process.env.DEMO_PASSWORD ?? "";
const demoEmail = (key: string) => `${key}@edutrack.demo`;
/** "Paula Cárdenas" -> "paula": demo accounts use the first name without accents. */
const keyOf = (name: string) =>
  (name.split(" ")[0] ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Content-Security-Policy violations and uncaught errors seen by a page. (Failed requests such
 * as the expected 401 of the first session refresh are logged too, but are not problems.)
 */
function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /Content Security Policy|Refused to/i.test(message.text())) {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function signIn(browser: Browser, email: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = watchConsole(page);
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: /^Hello, / })).toBeVisible();
  return { page, context, errors };
}

test("a teacher grades late work and releases it; the student then sees the grade", async ({
  browser,
}) => {
  const teacher = await signIn(browser, demoEmail("carlos"));
  const { page } = teacher;

  // The dashboard points at the work still to grade.
  const card = page.getByRole("link", { name: /CS201-A/ });
  await expect(card).toContainText("To grade2");
  await card.click();
  await expect(page.getByRole("heading", { name: "CS201-A Data Structures" })).toBeVisible();

  // Fill in the two empty "Assignment 2" cells.
  const cells = page.getByRole("textbox", { name: /, Assignment 2 \(out of 50\)$/ });
  await expect(cells.first()).toBeVisible();
  const empty: string[] = [];
  for (const cell of await cells.all()) {
    if ((await cell.inputValue()) === "") empty.push((await cell.getAttribute("aria-label")) ?? "");
  }
  expect(empty).toHaveLength(2);
  const [firstLabel = "", secondLabel = ""] = empty;
  await page.getByRole("textbox", { name: firstLabel, exact: true }).fill("41");
  await page.getByRole("textbox", { name: secondLabel, exact: true }).fill("EX");
  await expect(page.getByText("2 unsaved changes")).toBeVisible();
  await page.getByRole("button", { name: "Save 2" }).click();
  await expect(page.getByText("Saved 2 grades.")).toBeVisible();

  // The change history records who entered them.
  await page.getByRole("tab", { name: "Change history" }).click();
  const studentName = firstLabel.split(",")[0] ?? "";
  const entry = page
    .getByRole("row")
    .filter({ hasText: studentName })
    .filter({ hasText: "Assignment 2" });
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("new → 41");
  await expect(entry).toContainText("Carlos Rojas");

  // Release the assignment to students.
  await page.getByRole("tab", { name: "Activities" }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  const row = page.getByRole("row", { name: /Assignment 2/ });
  await row.getByRole("button", { name: "Release grades" }).click();
  await expect(row.getByText("Grades released")).toBeVisible();

  // The CSV export downloads through the authenticated client.
  await page.getByRole("tab", { name: "Report" }).click();
  await expect(page.getByRole("img", { name: "Students by current grade (%)" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download gradebook (CSV)" }).click();
  expect((await download).suggestedFilename()).toMatch(/^gradebook-CS201-A-.*\.csv$/);
  expect(teacher.errors).toEqual([]);
  await teacher.context.close();

  // The student now sees the released grade.
  const student = await signIn(browser, demoEmail(keyOf(studentName)));
  const recent = student.page.locator("section", {
    has: student.page.getByRole("heading", { name: "Recently released grades" }),
  });
  await expect(recent.getByRole("listitem").filter({ hasText: "Assignment 2" })).toContainText(
    "41 / 50",
  );
  await student.page.getByRole("link", { name: /CS201-A/ }).click();
  await expect(student.page.getByRole("row", { name: /Assignment 2/ })).toContainText("41 / 50");
  await expect(student.page.getByRole("tab")).toHaveCount(0);
  expect(student.errors).toEqual([]);
  await student.context.close();
});

test("an administrator creates an account and the person activates it", async ({ browser }) => {
  const admin = await signIn(browser, demoEmail("admin"));
  const { page } = admin;
  await page.getByRole("link", { name: "People" }).click();
  await page.getByRole("button", { name: "New account" }).click();
  const form = page.locator("section", { has: page.getByRole("heading", { name: "New account" }) });
  await form.getByLabel("Full name").fill("Elena Prieto");
  await form.getByLabel("Email").fill("elena@edutrack.demo");
  await form.getByLabel("Student code").fill("U-ELENA");
  await form.getByRole("button", { name: "Create and get link" }).click();
  const link = await page.getByRole("textbox", { name: "Activation link" }).inputValue();
  expect(link).toMatch(/\/activate#token=/);
  expect(admin.errors).toEqual([]);
  await admin.context.close();

  const context = await browser.newContext();
  const newcomer = await context.newPage();
  const errors = watchConsole(newcomer);
  await newcomer.goto(link);
  await newcomer.getByLabel(/^New password/).fill("elena-long-passphrase");
  await newcomer.getByLabel(/^Repeat/).fill("elena-long-passphrase");
  await newcomer.getByRole("button", { name: "Activate and sign in" }).click();
  await expect(newcomer.getByRole("heading", { name: "Hello, Elena" })).toBeVisible();
  // The token is gone from the address bar.
  expect(newcomer.url()).not.toContain("token");

  // The link works only once.
  await newcomer.getByRole("button", { name: "Sign out" }).click();
  await newcomer.goto(link);
  await newcomer.getByLabel(/^New password/).fill("another-long-passphrase");
  await newcomer.getByLabel(/^Repeat/).fill("another-long-passphrase");
  await newcomer.getByRole("button", { name: "Activate and sign in" }).click();
  await expect(newcomer.getByRole("alert")).toContainText("invalid or has expired");
  expect(errors).toEqual([]);
  await context.close();
});

test("a student opens a printable report card with the closed term's final grades", async ({
  browser,
}) => {
  const student = await signIn(browser, demoEmail("valentina"));
  await student.page.getByRole("link", { name: "Report card" }).click();
  await expect(student.page.getByRole("heading", { name: "Report card" })).toBeVisible();
  await expect(student.page.getByText(/^Credits earned \d+ of \d+$/).first()).toBeVisible();
  await expect(student.page.getByRole("button", { name: "Print" })).toBeVisible();
  expect(student.errors).toEqual([]);
  await student.context.close();
});
