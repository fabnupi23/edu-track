import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Gradebook } from "../api/types";
import { apiError, fakeApi, type Handler } from "../test/fake-api";
import {
  COURSE_ID,
  ENROLL_ANA,
  ENROLL_BEN,
  ESSAY,
  MIDTERM,
  cell,
  course,
  gradebook,
  settings,
  teacherSession,
} from "../test/fixtures";
import { renderApp } from "../test/render";

function setup(book: () => Gradebook, save?: Handler) {
  return fakeApi(
    {
      "GET /settings": () => ({ body: settings }),
      [`GET /courses/${COURSE_ID}`]: () => ({ body: course() }),
      [`GET /courses/${COURSE_ID}/gradebook`]: () => ({ body: book() }),
      ...(save ? { [`PUT /courses/${COURSE_ID}/gradebook`]: save } : {}),
    },
    { session: teacherSession },
  );
}

const input = (student: string, activity: string) =>
  screen.getByRole("textbox", { name: new RegExp(`^${student}, ${activity}`) });

describe("gradebook", () => {
  it("shows scores, grades and release state", async () => {
    const { fetchImpl } = setup(() => gradebook());
    renderApp(`/courses/${COURSE_ID}`, fetchImpl);
    expect(await screen.findByRole("heading", { name: "CS101-A Programming" })).toBeInTheDocument();
    expect(
      await screen.findByRole("textbox", { name: /^Ana Student, Midterm \(out of 50\)/ }),
    ).toHaveValue("40");
    expect(input("Ben Student", "Midterm")).toHaveValue("");
    expect(screen.getByText("Released")).toBeInTheDocument();
    expect(screen.getByText("Hidden from students")).toBeInTheDocument();
    const anaRow = screen.getByRole("rowheader", { name: /Ana Student/ }).closest("tr")!;
    expect(within(anaRow).getByText("80 %")).toBeInTheDocument();
    expect(within(anaRow).getByText("48 %")).toBeInTheDocument();
    expect(screen.getByText("No unsaved changes")).toBeInTheDocument();
  });

  it("saves only changed cells with the versions they were read at", async () => {
    const user = userEvent.setup();
    let book = gradebook();
    const { fetchImpl, callsTo } = setup(
      () => book,
      () => {
        book = gradebook({
          cells: [
            cell(),
            cell({ activityId: ESSAY, enrollmentId: ENROLL_BEN, points: null, excused: true }),
          ],
        });
        return { body: { saved: [cell()] } };
      },
    );
    renderApp(`/courses/${COURSE_ID}?tab=gradebook`, fetchImpl);
    await screen.findByRole("textbox", { name: /^Ana Student, Essay/ });

    // Typing a value and restoring it is not a change.
    await user.type(input("Ana Student", "Essay"), "7");
    await user.clear(input("Ana Student", "Essay"));
    await user.type(input("Ana Student", "Essay"), "8.5");
    await user.type(input("Ben Student", "Essay"), "ex");
    // Enter moves down the column.
    await user.click(input("Ana Student", "Midterm"));
    await user.keyboard("{Enter}");
    expect(input("Ben Student", "Midterm")).toHaveFocus();
    expect(screen.getByText("2 unsaved changes")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save 2" }));
    expect(await screen.findByText("Saved 1 grade.")).toBeInTheDocument();
    expect(callsTo("PUT", `/courses/${COURSE_ID}/gradebook`)[0]?.body).toEqual({
      changes: [
        {
          activityId: ESSAY,
          enrollmentId: ENROLL_ANA,
          points: 8.5,
          excused: false,
          feedback: null,
          version: 0,
        },
        {
          activityId: ESSAY,
          enrollmentId: ENROLL_BEN,
          points: null,
          excused: true,
          feedback: null,
          version: 0,
        },
      ],
    });
    expect(await screen.findByText("No unsaved changes")).toBeInTheDocument();
    expect(input("Ben Student", "Essay")).toHaveValue("EX");
  });

  it("blocks invalid cells and lets Escape undo a cell", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = setup(() => gradebook());
    renderApp(`/courses/${COURSE_ID}`, fetchImpl);
    await user.type(await screen.findByRole("textbox", { name: /^Ben Student, Midterm/ }), "51");
    expect(input("Ben Student", "Midterm")).toHaveAttribute("aria-invalid", "true");
    expect(input("Ben Student", "Midterm")).toHaveAttribute("title", "At most 50");
    expect(screen.getByText("1 cell needs fixing")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(input("Ben Student", "Midterm")).toHaveValue("");
    expect(screen.getByText("No unsaved changes")).toBeInTheDocument();
  });

  it("asks for a reason before changing a grade students can already see", async () => {
    const user = userEvent.setup();
    const { fetchImpl, callsTo } = setup(
      () => gradebook(),
      () => ({ body: { saved: [cell({ points: 45, version: 2 })] } }),
    );
    renderApp(`/courses/${COURSE_ID}`, fetchImpl);
    const midterm = await screen.findByRole("textbox", { name: /^Ana Student, Midterm/ });
    await user.clear(midterm);
    await user.type(midterm, "45");
    expect(screen.getByRole("button", { name: "Save 1" })).toBeDisabled();
    await user.type(
      screen.getByLabelText("Reason for changing released grades"),
      "Regraded question 3",
    );
    await user.click(screen.getByRole("button", { name: "Save 1" }));
    expect(await screen.findByText("Saved 1 grade.")).toBeInTheDocument();
    expect(callsTo("PUT", `/courses/${COURSE_ID}/gradebook`)[0]?.body).toEqual({
      changes: [
        {
          activityId: MIDTERM,
          enrollmentId: ENROLL_ANA,
          points: 45,
          excused: false,
          feedback: null,
          version: 1,
        },
      ],
      reason: "Regraded question 3",
    });
  });

  it("resolves a concurrent edit: nothing is saved until the teacher decides", async () => {
    const user = userEvent.setup();
    let book = gradebook();
    let attempt = 0;
    const theirs = cell({ points: 30, version: 2 });
    const { fetchImpl, callsTo } = setup(
      () => book,
      () => {
        attempt += 1;
        if (attempt === 1) {
          book = gradebook({ cells: [theirs] });
          return apiError(409, "version_conflict", "Some grades were changed by someone else", {
            data: {
              conflicts: [{ activityId: MIDTERM, enrollmentId: ENROLL_ANA, current: theirs }],
            },
          });
        }
        return {
          body: {
            saved: [
              cell({ points: 44, version: 3 }),
              cell({ enrollmentId: ENROLL_BEN, points: 20 }),
            ],
          },
        };
      },
    );
    renderApp(`/courses/${COURSE_ID}`, fetchImpl);
    const midterm = await screen.findByRole("textbox", { name: /^Ana Student, Midterm/ });
    await user.clear(midterm);
    await user.type(midterm, "44");
    await user.type(input("Ben Student", "Midterm"), "20");
    await user.type(screen.getByLabelText("Reason for changing released grades"), "Typo");
    await user.click(screen.getByRole("button", { name: "Save 2" }));

    const banner = await screen.findByRole("alert");
    expect(banner).toHaveTextContent("Someone else changed a grade while you were editing");
    expect(banner).toHaveTextContent("Ana Student · Midterm: now 30, yours 44");
    // The draft stays on screen while the conflict is open, and saving is blocked.
    expect(input("Ana Student", "Midterm")).toHaveValue("44");
    expect(screen.getByRole("button", { name: "Save 2" })).toBeDisabled();

    await user.click(within(banner).getByRole("button", { name: "Keep mine" }));
    await user.click(screen.getByRole("button", { name: "Save 2" }));
    expect(await screen.findByText("Saved 2 grades.")).toBeInTheDocument();
    const retry = callsTo("PUT", `/courses/${COURSE_ID}/gradebook`)[1]?.body as {
      changes: { version: number }[];
    };
    expect(retry.changes.map((c) => c.version)).toEqual([2, 0]);
  });

  it("can take the other person's value instead", async () => {
    const user = userEvent.setup();
    let book = gradebook();
    const theirs = cell({ points: 30, version: 2 });
    const { fetchImpl } = setup(
      () => book,
      () => {
        book = gradebook({ cells: [theirs] });
        return apiError(409, "version_conflict", "Conflict", {
          data: { conflicts: [{ activityId: MIDTERM, enrollmentId: ENROLL_ANA, current: theirs }] },
        });
      },
    );
    renderApp(`/courses/${COURSE_ID}`, fetchImpl);
    const midterm = await screen.findByRole("textbox", { name: /^Ana Student, Midterm/ });
    await user.clear(midterm);
    await user.type(midterm, "44");
    await user.type(screen.getByLabelText("Reason for changing released grades"), "Typo");
    await user.click(screen.getByRole("button", { name: "Save 1" }));
    await user.click(
      within(await screen.findByRole("alert")).getByRole("button", { name: "Use theirs" }),
    );
    expect(input("Ana Student", "Midterm")).toHaveValue("30");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("No unsaved changes")).toBeInTheDocument();
  });

  it("shows other save errors and supports discarding all edits", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = setup(
      () => gradebook(),
      () => apiError(409, "term_closed", "The term is closed"),
    );
    renderApp(`/courses/${COURSE_ID}`, fetchImpl);
    await user.type(await screen.findByRole("textbox", { name: /^Ben Student, Essay/ }), "5");
    await user.click(screen.getByRole("button", { name: "Save 1" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The term is closed");
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(input("Ben Student", "Essay")).toHaveValue("");
  });

  it("is read-only in a closed term and explains empty gradebooks", async () => {
    const closed = setup(() => gradebook({ termStatus: "CLOSED" }));
    const first = renderApp(`/courses/${COURSE_ID}`, closed.fetchImpl);
    expect(await screen.findByText(/grades are final and read-only/)).toBeInTheDocument();
    expect(input("Ana Student", "Midterm")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    first.unmount();

    const empty = setup(() => gradebook({ activities: [] }));
    const second = renderApp(`/courses/${COURSE_ID}`, empty.fetchImpl);
    expect(await screen.findByText(/Publish an activity to start grading/)).toBeInTheDocument();
    second.unmount();

    const noStudents = setup(() => gradebook({ students: [] }));
    renderApp(`/courses/${COURSE_ID}`, noStudents.fetchImpl);
    expect(await screen.findByText("No students are enrolled yet.")).toBeInTheDocument();
  });

  it("greys out withdrawn students and flags those below passing", async () => {
    const book = gradebook();
    book.students[0] = { ...book.students[0]!, passing: false, current: 40 };
    book.students[1] = { ...book.students[1]!, status: "WITHDRAWN" };
    const { fetchImpl } = setup(() => book);
    renderApp(`/courses/${COURSE_ID}`, fetchImpl);
    expect(await screen.findByText("(below passing)")).toBeInTheDocument();
    expect(screen.getByText("Withdrawn")).toBeInTheDocument();
    expect(input("Ben Student", "Midterm")).toBeDisabled();
  });
});
