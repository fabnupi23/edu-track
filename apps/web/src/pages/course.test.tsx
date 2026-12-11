import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Category, CourseReport, Enrollment, HistoryEntry, Progress } from "../api/types";
import { apiError, fakeApi, type Handler } from "../test/fake-api";
import {
  COURSE_ID,
  ENROLL_ANA,
  ENROLL_BEN,
  ESSAY,
  EXAMS,
  HOMEWORK,
  MIDTERM,
  activity,
  adminSession,
  ana,
  anaSession,
  ben,
  course,
  settings,
  teacher,
  teacherSession,
} from "../test/fixtures";
import { renderApp } from "../test/render";

const categories: Category[] = [
  { id: EXAMS, name: "Exams", weight: 60, position: 0, activityCount: 1 },
  { id: HOMEWORK, name: "Homework", weight: 40, position: 1, activityCount: 0 },
];

function api(routes: Record<string, Handler>, session = teacherSession, c = course()) {
  return fakeApi(
    {
      "GET /settings": () => ({ body: settings }),
      [`GET /courses/${COURSE_ID}`]: () => ({ body: c }),
      [`GET /courses/${COURSE_ID}/categories`]: () => ({ body: categories }),
      ...routes,
    },
    { session },
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("activities tab", () => {
  it("creates an activity and moves it through publish and release", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    let list = [
      activity({ status: "DRAFT", gradedCount: 0 }),
      activity({ id: ESSAY, title: "Essay", categoryId: HOMEWORK, gradedCount: 3 }),
    ];
    const { fetchImpl, callsTo } = api({
      [`GET /courses/${COURSE_ID}/activities`]: () => ({ body: list }),
      [`POST /courses/${COURSE_ID}/activities`]: (body) => {
        list = [
          ...list,
          activity({
            id: "a0000000-0000-4000-8000-000000000009",
            ...(body as object),
            status: "DRAFT",
          }),
        ];
        return { status: 201, body: list.at(-1) };
      },
      [`POST /courses/${COURSE_ID}/activities/${MIDTERM}/publish`]: () => {
        list = [{ ...list[0]!, status: "PUBLISHED" }, ...list.slice(1)];
        return { body: list[0] };
      },
      [`POST /courses/${COURSE_ID}/activities/${ESSAY}/release`]: () =>
        apiError(409, "conflict", "Grades are already released"),
    });
    renderApp(`/courses/${COURSE_ID}?tab=activities`, fetchImpl);

    await user.click(await screen.findByRole("button", { name: "New activity" }));
    const form = screen.getByRole("heading", { name: "New activity" }).closest("section")!;
    await user.type(within(form).getByLabelText("Title"), "Quiz 1");
    await user.selectOptions(within(form).getByLabelText("Category"), HOMEWORK);
    await user.clear(within(form).getByLabelText("Maximum points"));
    await user.type(within(form).getByLabelText("Maximum points"), "20");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("rowheader", { name: "Quiz 1" })).toBeInTheDocument();
    expect(callsTo("POST", `/courses/${COURSE_ID}/activities`)[0]?.body).toEqual({
      title: "Quiz 1",
      categoryId: HOMEWORK,
      maxPoints: 20,
      dueAt: null,
      description: null,
    });

    const midtermRow = screen.getByRole("rowheader", { name: "Midterm" }).closest("tr")!;
    await user.click(within(midtermRow).getByRole("button", { name: "Publish" }));
    expect(await within(midtermRow).findByText("Published, grades hidden")).toBeInTheDocument();

    // Graded activities cannot be unpublished; release errors are shown on the row.
    const essayRow = screen.getByRole("rowheader", { name: "Essay" }).closest("tr")!;
    expect(within(essayRow).queryByRole("button", { name: "Unpublish" })).not.toBeInTheDocument();
    await user.click(within(essayRow).getByRole("button", { name: "Release grades" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Grades are already released");
  });

  it("edits an activity with its due date in local time", async () => {
    const user = userEvent.setup();
    const { fetchImpl, callsTo } = api({
      [`GET /courses/${COURSE_ID}/activities`]: () => ({ body: [activity()] }),
      [`PATCH /courses/${COURSE_ID}/activities/${MIDTERM}`]: () => ({ body: activity() }),
    });
    renderApp(`/courses/${COURSE_ID}?tab=activities`, fetchImpl);
    await user.click(await screen.findByRole("button", { name: "Edit" }));
    const due = screen.getByLabelText(/^Due/);
    await user.clear(due);
    await user.type(due, "2026-04-01T09:30");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Edit" });
    expect(callsTo("PATCH", `/courses/${COURSE_ID}/activities/${MIDTERM}`)[0]?.body).toMatchObject({
      dueAt: new Date(2026, 3, 1, 9, 30).toISOString(),
    });
  });

  it("is read-only for closed terms and needs a scheme first", async () => {
    const closed = api(
      { [`GET /courses/${COURSE_ID}/activities`]: () => ({ body: [activity()] }) },
      teacherSession,
      course({ term: { ...course().term, status: "CLOSED" } }),
    );
    const first = renderApp(`/courses/${COURSE_ID}?tab=activities`, closed.fetchImpl);
    expect(await screen.findByRole("rowheader", { name: "Midterm" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New activity" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Actions" })).not.toBeInTheDocument();
    first.unmount();

    const noScheme = fakeApi(
      {
        "GET /settings": () => ({ body: settings }),
        [`GET /courses/${COURSE_ID}`]: () => ({ body: course() }),
        [`GET /courses/${COURSE_ID}/categories`]: () => ({ body: [] }),
        [`GET /courses/${COURSE_ID}/activities`]: () => ({ body: [] }),
      },
      { session: teacherSession },
    );
    renderApp(`/courses/${COURSE_ID}?tab=activities`, noScheme.fetchImpl);
    expect(await screen.findByText(/Define the grading scheme first/)).toBeInTheDocument();
  });
});

describe("grading scheme tab", () => {
  it("edits categories and shows the running total", async () => {
    const user = userEvent.setup();
    const { fetchImpl, callsTo } = api({
      [`PUT /courses/${COURSE_ID}/categories`]: () => ({ body: categories }),
    });
    renderApp(`/courses/${COURSE_ID}?tab=scheme`, fetchImpl);
    const weight2 = await screen.findByLabelText("Category 2 weight");
    expect(screen.getByText("100 %")).toBeInTheDocument();
    // A category with activities cannot be removed.
    expect(screen.getAllByRole("button", { name: "Remove" })[0]).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Add category" }));
    await user.type(screen.getByLabelText("Category 3 name"), "Project");
    await user.clear(weight2);
    await user.type(weight2, "20");
    expect(screen.getByText("80 %")).toBeInTheDocument();
    expect(screen.getByText(/must be 100 % to close the term/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Category 3 weight"));
    await user.type(screen.getByLabelText("Category 3 weight"), "20");
    expect(screen.getByText("100 %")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save scheme" }));
    expect(await screen.findByText("Grading scheme saved.")).toBeInTheDocument();
    expect(callsTo("PUT", `/courses/${COURSE_ID}/categories`)[0]?.body).toEqual({
      categories: [
        { id: EXAMS, name: "Exams", weight: 60 },
        { id: HOMEWORK, name: "Homework", weight: 20 },
        { name: "Project", weight: 20 },
      ],
    });
  });

  it("shows validation errors and the read-only view", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = api({
      [`PUT /courses/${COURSE_ID}/categories`]: () =>
        apiError(400, "validation_error", "Request validation failed", {
          details: [{ path: "categories.0.name", message: "duplicate" }],
        }),
    });
    const first = renderApp(`/courses/${COURSE_ID}?tab=scheme`, fetchImpl);
    await user.click(await screen.findByRole("button", { name: "Save scheme" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("categories.0.name duplicate");
    first.unmount();

    const closed = api(
      {},
      teacherSession,
      course({ term: { ...course().term, status: "CLOSED" } }),
    );
    renderApp(`/courses/${COURSE_ID}?tab=scheme`, closed.fetchImpl);
    expect(await screen.findByRole("rowheader", { name: "Exams" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save scheme" })).not.toBeInTheDocument();
  });
});

describe("students tab", () => {
  const enrollments: Enrollment[] = [
    {
      id: ENROLL_ANA,
      status: "ACTIVE",
      enrolledAt: "2026-02-01T10:00:00Z",
      withdrawnAt: null,
      student: { id: ana.id, name: ana.name, email: ana.email, studentCode: "S-ANA" },
    },
    {
      id: ENROLL_BEN,
      status: "WITHDRAWN",
      enrolledAt: "2026-02-01T10:00:00Z",
      withdrawnAt: "2026-02-10T10:00:00Z",
      student: { id: ben.id, name: ben.name, email: ben.email, studentCode: "S-BEN" },
    },
  ];
  const carla = {
    id: "55555555-5555-4555-8555-555555555555",
    email: "carla@school.test",
    name: "Carla Student",
    role: "STUDENT",
    status: "active",
    studentCode: "S-CARLA",
    department: null,
    createdAt: "2026-01-01T00:00:00Z",
    activatedAt: "2026-01-02T00:00:00Z",
  };

  it("lets administrators search, enroll and withdraw students", async () => {
    const user = userEvent.setup();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { fetchImpl, callsTo, calls } = api(
      {
        [`GET /courses/${COURSE_ID}/enrollments`]: () => ({ body: enrollments }),
        "GET /users\\?.*": () => ({
          body: {
            items: [{ ...carla, id: ana.id, name: ana.name }, carla],
            total: 2,
            page: 1,
            pageSize: 8,
          },
        }),
        [`POST /courses/${COURSE_ID}/enrollments`]: () => ({ status: 201, body: enrollments[0] }),
        [`POST /courses/${COURSE_ID}/enrollments/${ENROLL_ANA}/withdraw`]: () => ({
          body: enrollments[0],
        }),
      },
      adminSession,
    );
    renderApp(`/courses/${COURSE_ID}?tab=students`, fetchImpl);
    expect(await screen.findByText("1 of 30 places taken.")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Search students/), "car");
    expect(calls.some((c) => c.path.includes("q=car"))).toBe(true);
    const picker = screen.getByRole("heading", { name: "Enroll a student" }).closest("section")!;
    // Already-enrolled students are marked instead of offered.
    expect(within(picker).getByText("Enrolled")).toBeInTheDocument();
    await user.click(within(picker).getByRole("button", { name: "Enroll" }));
    expect(callsTo("POST", `/courses/${COURSE_ID}/enrollments`)[0]?.body).toEqual({
      studentId: carla.id,
    });

    const anaRow = screen.getByRole("rowheader", { name: ana.name }).closest("tr")!;
    await user.click(within(anaRow).getByRole("button", { name: "Withdraw" }));
    expect(
      callsTo("POST", `/courses/${COURSE_ID}/enrollments/${ENROLL_ANA}/withdraw`),
    ).toHaveLength(1);
    expect(
      within(screen.getByRole("rowheader", { name: ben.name }).closest("tr")!).getByText(
        "Withdrawn",
      ),
    ).toBeInTheDocument();
  });

  it("is a plain list for teachers and links to each student's progress", async () => {
    const user = userEvent.setup();
    const progress: Progress = {
      enrollment: { id: ENROLL_ANA, status: "ACTIVE" },
      student: { id: ana.id, name: ana.name, studentCode: "S-ANA" },
      categories: [
        { id: EXAMS, name: "Exams", weight: 60, percent: 80 },
        { id: HOMEWORK, name: "Homework", weight: 40, percent: null },
      ],
      activities: [
        {
          id: MIDTERM,
          title: "Midterm",
          categoryId: EXAMS,
          dueAt: null,
          maxPoints: 50,
          released: true,
          points: 40,
          excused: false,
          feedback: "Good work",
        },
        {
          id: ESSAY,
          title: "Essay",
          categoryId: HOMEWORK,
          dueAt: null,
          maxPoints: 10,
          released: false,
          points: null,
          excused: false,
          feedback: null,
        },
      ],
      current: { percent: 80, scale: 4, passed: true },
      completion: { graded: 1, total: 2 },
      final: { percent: 48, scale: 2.4, passed: false },
    };
    const { fetchImpl } = api({
      [`GET /courses/${COURSE_ID}/enrollments`]: () => ({ body: enrollments }),
      [`GET /courses/${COURSE_ID}/progress\\?enrollmentId=${ENROLL_ANA}`]: () => ({
        body: progress,
      }),
    });
    renderApp(`/courses/${COURSE_ID}?tab=students`, fetchImpl);
    expect(await screen.findByRole("rowheader", { name: ana.name })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Withdraw" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: ana.name }));
    expect(await screen.findByText(/This is what the student sees/)).toBeInTheDocument();
    expect(screen.getByText("Good work")).toBeInTheDocument();
    expect(screen.getByText("Not released")).toBeInTheDocument();
    expect(screen.getByText("Below passing")).toBeInTheDocument();
    expect(screen.getByRole("meter", { name: "Exams: 80 %" })).toBeInTheDocument();
    expect(screen.getByText("Nothing graded")).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Back to students" }));
    expect(await screen.findByRole("rowheader", { name: ana.name })).toBeInTheDocument();
  });
});

describe("report tab", () => {
  const report: CourseReport = {
    students: 3,
    passingPercent: 60,
    summary: { count: 2, mean: 61, median: 61, min: 42, max: 80 },
    distribution: Array.from({ length: 10 }, (_, i) => ({
      from: i * 10,
      to: i * 10 + 10,
      count: i === 4 || i === 8 ? 1 : 0,
    })),
    passing: 1,
    failing: 1,
    ungraded: 1,
    atRisk: [{ enrollmentId: ENROLL_BEN, name: ben.name, current: 42, gradedWeight: 60 }],
    activities: [
      {
        id: MIDTERM,
        title: "Midterm",
        maxPoints: 50,
        released: true,
        graded: 2,
        summary: { count: 2, mean: 61, median: 61, min: 42, max: 80 },
      },
    ],
  };

  it("summarises the course, charts the distribution and downloads the CSV", async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn(() => "blob:csv");
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    const { fetchImpl, callsTo } = api({
      [`GET /courses/${COURSE_ID}/report`]: () => ({ body: report }),
      [`GET /courses/${COURSE_ID}/gradebook.csv`]: () => ({ body: "csv" }),
    });
    renderApp(`/courses/${COURSE_ID}?tab=report`, fetchImpl);
    expect(await screen.findByText("1 without graded work")).toBeInTheDocument();
    expect(screen.getByText("Median 61 %")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: ben.name })).toHaveAttribute(
      "href",
      `/courses/${COURSE_ID}?tab=students&enrollment=${ENROLL_BEN}`,
    );

    const chart = screen.getByRole("img", { name: "Students by current grade (%)" });
    const bar = within(chart).getByRole("img", { name: "40–50 %: 1 student" });
    await user.hover(bar);
    expect(screen.getByRole("status", { name: "" })).toBeDefined();
    expect(screen.getByText("Pass 60 %")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show as table" }));
    expect(screen.getByRole("cell", { name: "90–100 %" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Download gradebook (CSV)" }));
    await vi.waitFor(() => expect(click).toHaveBeenCalled());
    expect(callsTo("GET", `/courses/${COURSE_ID}/gradebook.csv`)).toHaveLength(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:csv");
  });

  it("handles courses without grades", async () => {
    const { fetchImpl } = api({
      [`GET /courses/${COURSE_ID}/report`]: () => ({
        body: {
          ...report,
          summary: { count: 0, mean: null, median: null, min: null, max: null },
          atRisk: [],
          activities: [],
        },
      }),
    });
    renderApp(`/courses/${COURSE_ID}?tab=report`, fetchImpl);
    expect(await screen.findByText("No graded work yet.")).toBeInTheDocument();
    expect(screen.getByText(/Nobody is below passing/)).toBeInTheDocument();
    expect(screen.getByText("No published activities.")).toBeInTheDocument();
  });
});

describe("change history tab", () => {
  it("lists who changed what and why", async () => {
    const history: HistoryEntry[] = [
      {
        id: "h2",
        activityId: MIDTERM,
        activityTitle: "Midterm",
        enrollmentId: ENROLL_ANA,
        studentName: ana.name,
        oldPoints: 40,
        newPoints: 45,
        oldExcused: false,
        newExcused: false,
        reason: "Regraded",
        changedBy: { id: teacher.id, name: teacher.name },
        changedAt: "2026-03-02T12:00:00Z",
      },
      {
        id: "h1",
        activityId: ESSAY,
        activityTitle: "Essay",
        enrollmentId: ENROLL_BEN,
        studentName: ben.name,
        oldPoints: null,
        newPoints: null,
        oldExcused: null,
        newExcused: true,
        reason: null,
        changedBy: { id: teacher.id, name: teacher.name },
        changedAt: "2026-03-01T12:00:00Z",
      },
    ];
    const { fetchImpl } = api({
      [`GET /courses/${COURSE_ID}/grade-history`]: () => ({ body: history }),
    });
    renderApp(`/courses/${COURSE_ID}?tab=history`, fetchImpl);
    expect(await screen.findByText("40 → 45")).toBeInTheDocument();
    expect(screen.getByText("new → EX")).toBeInTheDocument();
    expect(screen.getByText("Regraded")).toBeInTheDocument();
  });

  it("explains an empty history and switches tabs with the keyboard", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = api({
      [`GET /courses/${COURSE_ID}/grade-history`]: () => ({ body: [] }),
      [`GET /courses/${COURSE_ID}/report`]: () =>
        apiError(500, "internal_error", "Internal server error"),
    });
    renderApp(`/courses/${COURSE_ID}?tab=history`, fetchImpl);
    expect(await screen.findByText("No grades have been entered yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Change history" }));
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Report" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByRole("alert")).toHaveTextContent("Internal server error");
  });
});

describe("student course view", () => {
  it("shows only the student's own progress, without staff tabs", async () => {
    const progress: Progress = {
      enrollment: { id: ENROLL_ANA, status: "WITHDRAWN" },
      student: { id: ana.id, name: ana.name, studentCode: "S-ANA" },
      categories: [],
      activities: [],
      current: null,
      completion: { graded: 0, total: 0 },
      final: null,
    };
    const { fetchImpl } = api(
      { [`GET /courses/${COURSE_ID}/progress`]: () => ({ body: progress }) },
      anaSession,
    );
    renderApp(`/courses/${COURSE_ID}?tab=gradebook`, fetchImpl);
    expect(await screen.findByText("No graded work yet")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.getByText("Withdrawn from this course")).toBeInTheDocument();
    expect(screen.getByText("No grading scheme yet.")).toBeInTheDocument();
  });

  it("shows a not-found error for courses the student cannot see", async () => {
    const { fetchImpl } = fakeApi(
      { "GET /settings": () => ({ body: settings }) },
      { session: anaSession },
    );
    renderApp(`/courses/${COURSE_ID}`, fetchImpl);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      `No fake for GET /courses/${COURSE_ID}`,
    );
  });
});
