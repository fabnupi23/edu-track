import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReportCard, Subject, Term, User } from "../api/types";
import { apiError, fakeApi, type Handler } from "../test/fake-api";
import {
  COURSE_ID,
  TERM_ID,
  admin,
  adminSession,
  ana,
  anaSession,
  settings,
} from "../test/fixtures";
import { renderApp } from "../test/render";

const user = (overrides: Partial<User> = {}): User => ({
  id: ana.id,
  email: ana.email,
  name: ana.name,
  role: "STUDENT",
  status: "active",
  studentCode: "S-ANA",
  department: null,
  createdAt: "2026-01-01T00:00:00Z",
  activatedAt: "2026-01-02T00:00:00Z",
  ...overrides,
});

function api(routes: Record<string, Handler>, session = adminSession) {
  return fakeApi({ "GET /settings": () => ({ body: settings }), ...routes }, { session });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("people", () => {
  it("creates an account and shows its activation link once", async () => {
    const u = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const created = user({
      id: "66666666-6666-4666-8666-666666666666",
      name: "New Student",
      email: "new@school.test",
      status: "pending",
      activatedAt: null,
      studentCode: "S-NEW",
    });
    const { fetchImpl, callsTo } = api({
      "GET /users(\\?.*)?": () => ({ body: { items: [user()], total: 1, page: 1, pageSize: 25 } }),
      "POST /users": () => ({
        status: 201,
        body: { user: created, activation: { token: "tok+en", expiresAt: "2026-03-05T12:00:00Z" } },
      }),
    });
    renderApp("/admin/users", fetchImpl);
    expect(await screen.findByRole("link", { name: ana.name })).toHaveAttribute(
      "href",
      `/students/${ana.id}/report-card`,
    );

    await u.click(screen.getByRole("button", { name: "New account" }));
    const form = screen.getByRole("heading", { name: "New account" }).closest("section")!;
    await u.type(within(form).getByLabelText("Full name"), "New Student");
    await u.type(within(form).getByLabelText("Email"), "new@school.test");
    await u.type(within(form).getByLabelText(/^Student code/), "S-NEW");
    await u.click(within(form).getByRole("button", { name: "Create and get link" }));

    const link = await screen.findByRole("textbox", { name: "Activation link" });
    expect(link).toHaveValue(`${window.location.origin}/activate#token=tok%2Ben`);
    expect(callsTo("POST", "/users")[0]?.body).toEqual({
      name: "New Student",
      email: "new@school.test",
      role: "STUDENT",
      studentCode: "S-NEW",
    });
    await u.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/activate#token=tok%2Ben`);
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("textbox", { name: "Activation link" })).not.toBeInTheDocument();
  });

  it("sends teacher departments and shows API validation errors", async () => {
    const u = userEvent.setup();
    const { fetchImpl, callsTo } = api({
      "GET /users(\\?.*)?": () => ({ body: { items: [], total: 0, page: 1, pageSize: 25 } }),
      "POST /users": () => apiError(409, "email_taken", "Email already registered"),
    });
    renderApp("/admin/users", fetchImpl);
    expect(await screen.findByText("No matching people.")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "New account" }));
    const form = screen.getByRole("heading", { name: "New account" }).closest("section")!;
    await u.type(within(form).getByLabelText("Full name"), "T");
    await u.type(within(form).getByLabelText("Email"), "t@school.test");
    await u.selectOptions(within(form).getByRole("combobox", { name: "Role" }), "TEACHER");
    await u.type(within(form).getByLabelText("Department"), "Maths");
    await u.click(within(form).getByRole("button", { name: "Create and get link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Email already registered");
    expect(callsTo("POST", "/users")[0]?.body).toEqual({
      name: "T",
      email: "t@school.test",
      role: "TEACHER",
      department: "Maths",
    });
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Full name")).not.toBeInTheDocument();
  });

  it("filters, pages, deactivates, reactivates and reissues links", async () => {
    const u = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const pending = user({
      id: "77777777-7777-4777-8777-777777777777",
      name: "Pending Teacher",
      role: "TEACHER",
      status: "pending",
      studentCode: null,
      department: "Physics",
      activatedAt: null,
    });
    const inactive = user({
      id: "88888888-8888-4888-8888-888888888888",
      name: "Gone Student",
      status: "inactive",
      studentCode: "S-GONE",
    });
    const self = user({ id: admin.id, name: admin.name, role: "ADMIN", studentCode: null });
    const { fetchImpl, calls, callsTo } = api({
      "GET /users(\\?.*)?": () => ({
        body: { items: [user(), pending, inactive, self], total: 60, page: 1, pageSize: 25 },
      }),
      [`PATCH /users/${ana.id}`]: (body) => ({
        body: { ...user(), status: (body as { active: boolean }).active ? "active" : "inactive" },
      }),
      [`PATCH /users/${inactive.id}`]: () => ({ body: { ...inactive, status: "active" } }),
      [`POST /users/${pending.id}/activation`]: () => ({
        body: { token: "again", expiresAt: "2026-03-05T12:00:00Z" },
      }),
    });
    renderApp("/admin/users", fetchImpl);
    await screen.findByText("Pending Teacher");
    expect(screen.getByText("Page 1 of 3 · 60 people")).toBeInTheDocument();
    expect(screen.getByText("Physics")).toBeInTheDocument();

    await u.selectOptions(screen.getByRole("combobox", { name: "Role" }), "TEACHER");
    await u.selectOptions(screen.getByRole("combobox", { name: "Status" }), "false");
    await u.type(screen.getByRole("searchbox", { name: "Search" }), "x");
    expect(calls.some((c) => c.path === "/users?role=TEACHER&active=false&q=x")).toBe(true);
    await u.click(screen.getByRole("button", { name: "Next" }));
    expect(calls.some((c) => c.path.endsWith("page=2"))).toBe(true);

    const anaRow = screen.getByRole("rowheader", { name: ana.name }).closest("tr")!;
    await u.click(within(anaRow).getByRole("button", { name: "Deactivate" }));
    expect(callsTo("PATCH", `/users/${ana.id}`)[0]?.body).toEqual({ active: false });
    const goneRow = screen.getByRole("rowheader", { name: "Gone Student" }).closest("tr")!;
    expect(within(goneRow).queryByRole("button", { name: /link/ })).not.toBeInTheDocument();
    await u.click(within(goneRow).getByRole("button", { name: "Reactivate" }));
    expect(callsTo("PATCH", `/users/${inactive.id}`)[0]?.body).toEqual({ active: true });

    // Administrators cannot deactivate themselves from the UI (the API refuses too).
    const selfRow = screen.getByRole("rowheader", { name: admin.name }).closest("tr")!;
    expect(within(selfRow).queryByRole("button", { name: "Deactivate" })).not.toBeInTheDocument();

    const pendingRow = screen.getByRole("rowheader", { name: "Pending Teacher" }).closest("tr")!;
    await u.click(within(pendingRow).getByRole("button", { name: "New link" }));
    expect(await screen.findByRole("textbox", { name: "Activation link" })).toHaveValue(
      `${window.location.origin}/activate#token=again`,
    );
  });
});

describe("terms", () => {
  const term = (overrides: Partial<Term> = {}): Term => ({
    id: TERM_ID,
    name: "2026-1",
    startsOn: "2026-02-01",
    endsOn: "2026-06-30",
    status: "OPEN",
    closedAt: null,
    courseCount: 2,
    ...overrides,
  });

  it("explains why a term cannot close yet", async () => {
    const u = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { fetchImpl } = api({
      "GET /terms": () => ({ body: [term()] }),
      [`POST /terms/${TERM_ID}/close`]: () =>
        apiError(409, "term_not_ready", "The term is not ready to close", {
          details: [
            { path: "CS101-A", message: "category weights add up to 80 %, not 100 %" },
            { path: "MA101-A", message: "1 published activity is not released to students yet" },
          ],
        }),
    });
    renderApp("/admin/terms", fetchImpl);
    expect(await screen.findByText("1 Feb 2026 – 30 Jun 2026")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "2 courses" })).toHaveAttribute(
      "href",
      `/courses?term=${TERM_ID}`,
    );
    await u.click(screen.getByRole("button", { name: "Close term" }));
    const alert = await screen.findByRole("alert");
    expect(
      within(alert)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "CS101-A: category weights add up to 80 %, not 100 %",
      "MA101-A: 1 published activity is not released to students yet",
    ]);
  });

  it("creates, opens and deletes draft terms", async () => {
    const u = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const draft = term({
      id: "70000000-0000-4000-8000-000000000002",
      name: "2026-2",
      status: "DRAFT",
      courseCount: 0,
    });
    let terms = [term({ status: "CLOSED", closedAt: "2026-07-01T00:00:00Z" }), draft];
    const { fetchImpl, callsTo } = api({
      "GET /terms": () => ({ body: terms }),
      "POST /terms": (body) => {
        terms = [
          ...terms,
          term({
            id: "70000000-0000-4000-8000-000000000003",
            ...(body as object),
            status: "DRAFT",
            courseCount: 0,
          }),
        ];
        return { status: 201, body: terms.at(-1) };
      },
      [`POST /terms/${draft.id}/open`]: () => ({ body: { ...draft, status: "OPEN" } }),
      [`DELETE /terms/${draft.id}`]: () => ({ status: 204 }),
    });
    renderApp("/admin/terms", fetchImpl);
    expect(await screen.findByText(/closed \d{2}\/\d{2}\/2026/)).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "New term" }));
    await u.type(screen.getByLabelText(/^Name/), "2027-1");
    await u.type(screen.getByLabelText("Starts on"), "2027-02-01");
    await u.type(screen.getByLabelText("Ends on"), "2027-06-30");
    await u.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByRole("heading", { name: /2027-1/ })).toBeInTheDocument();
    expect(callsTo("POST", "/terms")[0]?.body).toEqual({
      name: "2027-1",
      startsOn: "2027-02-01",
      endsOn: "2027-06-30",
    });

    const draftCard = screen.getByRole("heading", { name: /2026-2/ }).closest("section")!;
    await u.click(within(draftCard).getByRole("button", { name: "Open for grading" }));
    await u.click(within(draftCard).getByRole("button", { name: "Delete" }));
    expect(callsTo("POST", `/terms/${draft.id}/open`)).toHaveLength(1);
    expect(callsTo("DELETE", `/terms/${draft.id}`)).toHaveLength(1);
  });
});

describe("subjects and settings", () => {
  const subject: Subject = {
    id: "5a000000-0000-4000-8000-000000000001",
    code: "CS101",
    name: "Programming",
    description: "Intro",
    credits: 4,
    courseCount: 0,
  };

  it("creates, edits and deletes subjects", async () => {
    const u = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { fetchImpl, callsTo } = api({
      "GET /subjects": () => ({ body: [subject] }),
      "POST /subjects": () =>
        apiError(409, "subject_code_taken", "A subject with this code already exists"),
      [`PATCH /subjects/${subject.id}`]: () => ({ body: subject }),
      [`DELETE /subjects/${subject.id}`]: () => ({ status: 204 }),
    });
    renderApp("/admin/subjects", fetchImpl);
    expect(await screen.findByText("Intro")).toBeInTheDocument();

    await u.click(screen.getByRole("button", { name: "New subject" }));
    await u.type(screen.getByLabelText(/^Code/), "CS101");
    await u.type(screen.getByLabelText("Name"), "Again");
    await u.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
    await u.click(screen.getByRole("button", { name: "Cancel" }));

    await u.click(screen.getByRole("button", { name: "Edit" }));
    await u.clear(screen.getByLabelText("Credits"));
    await u.type(screen.getByLabelText("Credits"), "5");
    await u.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "New subject" });
    expect(callsTo("PATCH", `/subjects/${subject.id}`)[0]?.body).toEqual({
      code: "CS101",
      name: "Programming",
      credits: 5,
      description: "Intro",
    });

    await u.click(screen.getByRole("button", { name: "Delete" }));
    expect(callsTo("DELETE", `/subjects/${subject.id}`)).toHaveLength(1);
  });

  it("saves the grading scale", async () => {
    const u = userEvent.setup();
    const { fetchImpl, callsTo } = api({
      "PUT /settings": (body) => ({ body }),
    });
    renderApp("/admin/settings", fetchImpl);
    const passing = await screen.findByLabelText(/^Passing percentage/);
    await u.clear(passing);
    await u.type(passing, "65");
    await u.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Settings saved.")).toBeInTheDocument();
    expect(callsTo("PUT", "/settings")[0]?.body).toEqual({
      institutionName: "Test School",
      scaleMax: 5,
      passingPercent: 65,
    });
  });
});

describe("report card", () => {
  const card: ReportCard = {
    institution: "Test School",
    scale: { max: 5, passingPercent: 60 },
    student: { id: ana.id, name: ana.name, email: ana.email, studentCode: "S-ANA" },
    terms: [
      {
        term: {
          id: TERM_ID,
          name: "2025-2",
          status: "CLOSED",
          startsOn: "2025-08-01",
          endsOn: "2025-12-15",
        },
        courses: [
          {
            courseId: COURSE_ID,
            subject: { code: "CS101", name: "Programming", credits: 4 },
            section: "A",
            teacher: "Carlos Teacher",
            status: "ACTIVE",
            grade: { percent: 82.5, scale: 4.1, passed: true },
            final: true,
          },
          {
            courseId: "c2",
            subject: { code: "MA101", name: "Calculus", credits: 3 },
            section: "A",
            teacher: "Maria",
            status: "ACTIVE",
            grade: { percent: 50, scale: 2.5, passed: false },
            final: true,
          },
          {
            courseId: "c3",
            subject: { code: "HU101", name: "Writing", credits: 2 },
            section: "B",
            teacher: "Andres",
            status: "WITHDRAWN",
            grade: null,
            final: false,
          },
        ],
        summary: { creditsAttempted: 7, creditsEarned: 4, weightedAverage: 3.41 },
      },
    ],
  };

  it("prints the student's own report card", async () => {
    const u = userEvent.setup();
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    const { fetchImpl } = fakeApi(
      {
        "GET /settings": () => ({ body: settings }),
        [`GET /students/${ana.id}/report-card`]: () => ({ body: card }),
      },
      { session: anaSession },
    );
    renderApp("/report-card", fetchImpl);
    expect(await screen.findByText("Credits earned 4 of 7")).toBeInTheDocument();
    expect(screen.getByText("Average 3.4")).toBeInTheDocument();
    expect(screen.getByText("Passing")).toBeInTheDocument();
    expect(screen.getByText("Below passing")).toBeInTheDocument();
    expect(screen.getByText("Withdrawn")).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Print" }));
    expect(print).toHaveBeenCalled();
  });

  it("lets administrators open any student's report card", async () => {
    const { fetchImpl } = api({
      [`GET /students/${ana.id}/report-card`]: () => ({ body: { ...card, terms: [] } }),
    });
    renderApp(`/students/${ana.id}/report-card`, fetchImpl);
    expect(await screen.findByText("No enrollments yet.")).toBeInTheDocument();
  });
});
