import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { AdminDashboard, StudentDashboard, TeacherDashboard } from "../api/types";
import { apiError, fakeApi } from "../test/fake-api";
import {
  COURSE_ID,
  ENROLL_BEN,
  MIDTERM,
  adminSession,
  anaSession,
  course,
  settings,
  teacherSession,
} from "../test/fixtures";
import { renderApp } from "../test/render";

const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();

describe("dashboards", () => {
  it("gives administrators counts, seat fill, pass rates and terms, each chart with a table view", async () => {
    const user = userEvent.setup();
    const data: AdminDashboard = {
      role: "ADMIN",
      counts: { students: 24, teachers: 4, pendingAccounts: 1, openCourses: 5 },
      terms: [{ id: "t1", name: "2026-1", status: "OPEN", courses: 5, enrollments: 80 }],
      fill: [{ courseId: COURSE_ID, label: "CS101-A", term: "2026-1", enrolled: 18, capacity: 30 }],
      passRates: {
        term: "2025-2",
        subjects: [{ code: "MA101", name: "Calculus", passed: 3, total: 4 }],
      },
    };
    const { fetchImpl } = fakeApi(
      { "GET /settings": () => ({ body: settings }), "GET /dashboard": () => ({ body: data }) },
      { session: adminSession },
    );
    renderApp("/", fetchImpl);
    expect(await screen.findByRole("heading", { name: "Hello, Laura" })).toBeInTheDocument();
    expect(screen.getByText("Active students").nextSibling).toHaveTextContent("24");
    expect(screen.getByRole("meter", { name: "CS101-A: 18 / 30" })).toBeInTheDocument();
    expect(screen.getByText("75 %")).toBeInTheDocument();
    const [firstToggle] = screen.getAllByRole("button", { name: "Show as table" });
    await user.click(firstToggle!);
    expect(screen.getByRole("rowheader", { name: "CS101-A" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "80" })).toBeInTheDocument();
  });

  it("shows teachers their courses, students at risk and what is due", async () => {
    const data: TeacherDashboard = {
      role: "TEACHER",
      courses: [
        {
          courseId: COURSE_ID,
          label: "CS101-A",
          term: "2026-1",
          termStatus: "OPEN",
          students: 18,
          ungraded: 2,
          average: 71.5,
        },
      ],
      atRisk: [
        {
          courseId: COURSE_ID,
          label: "CS101-A",
          enrollmentId: ENROLL_BEN,
          name: "Ben Student",
          current: 42,
        },
      ],
      upcoming: [
        {
          courseId: COURSE_ID,
          label: "CS101-A",
          activityId: MIDTERM,
          title: "Midterm",
          dueAt: soon,
        },
      ],
    };
    const { fetchImpl } = fakeApi(
      { "GET /settings": () => ({ body: settings }), "GET /dashboard": () => ({ body: data }) },
      { session: teacherSession },
    );
    renderApp("/", fetchImpl);
    const card = await screen.findByRole("link", { name: /CS101-A/ });
    expect(card).toHaveAttribute("href", `/courses/${COURSE_ID}`);
    expect(within(card).getByText("To grade").nextSibling).toHaveTextContent("2");
    expect(within(card).getByText("71.5 %")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ben Student" })).toHaveAttribute(
      "href",
      `/courses/${COURSE_ID}?tab=gradebook`,
    );
    expect(screen.getByText("42 %")).toBeInTheDocument();
    expect(screen.getByText("in 3 days")).toBeInTheDocument();
  });

  it("shows students their grades with pass/fail in words, and released grades", async () => {
    const data: StudentDashboard = {
      role: "STUDENT",
      courses: [
        {
          courseId: COURSE_ID,
          label: "CS101-A",
          term: "2026-1",
          termStatus: "OPEN",
          current: { percent: 80, scale: 4, passed: true },
          final: { percent: 48, scale: 2.4, passed: false },
          completion: { graded: 1, total: 2 },
        },
      ],
      upcoming: [],
      recent: [
        {
          courseId: COURSE_ID,
          label: "CS101-A",
          activityId: MIDTERM,
          title: "Midterm",
          points: 40,
          excused: false,
          maxPoints: 50,
          releasedAt: "2026-03-01T00:00:00Z",
        },
      ],
    };
    const { fetchImpl } = fakeApi(
      { "GET /settings": () => ({ body: settings }), "GET /dashboard": () => ({ body: data }) },
      { session: anaSession },
    );
    renderApp("/", fetchImpl);
    const card = await screen.findByRole("link", { name: /CS101-A/ });
    expect(within(card).getByText("4.0")).toBeInTheDocument();
    expect(within(card).getByText("Passing")).toBeInTheDocument();
    expect(
      within(card).getByRole("meter", { name: "1 of 2 graded activities" }),
    ).toBeInTheDocument();
    expect(screen.getByText("40 / 50")).toBeInTheDocument();
    expect(screen.getByText("Nothing due in the next two weeks.")).toBeInTheDocument();
  });

  it("reports API failures", async () => {
    const { fetchImpl } = fakeApi(
      {
        "GET /settings": () => ({ body: settings }),
        "GET /dashboard": () => apiError(500, "internal_error", "Internal server error"),
      },
      { session: anaSession },
    );
    renderApp("/", fetchImpl);
    expect(await screen.findByRole("alert")).toHaveTextContent("Internal server error");
  });
});

describe("courses list", () => {
  it("filters by term and lets administrators create a course", async () => {
    const user = userEvent.setup();
    const term = {
      id: "70000000-0000-4000-8000-000000000001",
      name: "2026-1",
      startsOn: "2026-02-01",
      endsOn: "2026-06-30",
      status: "OPEN",
      closedAt: null,
      courseCount: 1,
    };
    const subject = {
      id: "5a000000-0000-4000-8000-000000000001",
      code: "CS101",
      name: "Programming",
      description: null,
      credits: 4,
      courseCount: 1,
    };
    const teacherUser = {
      id: teacherSession.user.id,
      email: teacherSession.user.email,
      name: teacherSession.user.name,
      role: "TEACHER",
      status: "active",
      studentCode: null,
      department: "CS",
      createdAt: "",
      activatedAt: null,
    };
    const { fetchImpl, callsTo } = fakeApi(
      {
        "GET /settings": () => ({ body: settings }),
        "GET /terms": () => ({ body: [term] }),
        "GET /subjects": () => ({ body: [subject] }),
        "GET /users\\?.*": () => ({
          body: { items: [teacherUser], total: 1, page: 1, pageSize: 100 },
        }),
        "GET /courses(\\?termId=.*)?": () => ({ body: [course()] }),
        "POST /courses": () => ({ status: 201, body: course() }),
      },
      { session: adminSession },
    );
    renderApp("/courses", fetchImpl);
    expect(await screen.findByRole("link", { name: /CS101-A/ })).toHaveAttribute(
      "href",
      `/courses/${COURSE_ID}`,
    );
    await user.selectOptions(screen.getByLabelText("Term"), term.id);
    expect(callsTo("GET", `/courses?termId=${term.id}`)).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "New course" }));
    const form = screen.getByRole("heading", { name: "New course" }).closest("section")!;
    await user.selectOptions(within(form).getByLabelText("Subject"), subject.id);
    await user.selectOptions(within(form).getByLabelText("Term"), term.id);
    await user.selectOptions(within(form).getByLabelText("Teacher"), teacherUser.id);
    await user.clear(within(form).getByLabelText("Capacity"));
    await user.type(within(form).getByLabelText("Capacity"), "25");
    await user.click(within(form).getByRole("button", { name: /Create/ }));
    expect(callsTo("POST", "/courses")[0]?.body).toMatchObject({
      subjectId: subject.id,
      termId: term.id,
      teacherId: teacherUser.id,
      capacity: 25,
    });
  });
});
