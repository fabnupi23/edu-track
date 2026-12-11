import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { StudentDashboard } from "../api/types";
import { apiError, fakeApi } from "../test/fake-api";
import { ana, anaSession, settings, teacherSession } from "../test/fixtures";
import { renderApp } from "../test/render";

const emptyStudentDashboard: StudentDashboard = {
  role: "STUDENT",
  courses: [],
  upcoming: [],
  recent: [],
};
const base = {
  "GET /settings": () => ({ body: settings }),
  "GET /dashboard": () => ({ body: emptyStudentDashboard }),
};

describe("authentication", () => {
  it("sends visitors without a session to sign in, keeping where they were going", async () => {
    const { fetchImpl } = fakeApi(base);
    renderApp("/courses?termId=x", fetchImpl);
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("signs in and returns to the requested page", async () => {
    const user = userEvent.setup();
    const { fetchImpl, callsTo } = fakeApi({
      ...base,
      "POST /auth/login": () => ({ body: anaSession }),
      "GET /courses": () => ({ body: [] }),
    });
    renderApp("/login?next=%2Fcourses", fetchImpl);
    await user.type(await screen.findByLabelText("Email"), ana.email);
    await user.type(screen.getByLabelText("Password"), "a-long-passphrase");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "My courses" })).toBeInTheDocument();
    expect(callsTo("POST", "/auth/login")[0]?.body).toEqual({
      email: ana.email,
      password: "a-long-passphrase",
    });
    // Every API call after sign-in carries the in-memory access token.
    expect(callsTo("GET", "/courses")[0]?.headers.Authorization).toBe(
      `Bearer ${anaSession.accessToken}`,
    );
  });

  it("shows the API's message for wrong credentials", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = fakeApi({
      "POST /auth/login": () => apiError(401, "unauthorized", "Invalid email or password"),
    });
    renderApp("/login", fetchImpl);
    await user.type(await screen.findByLabelText("Email"), "x@school.test");
    await user.type(screen.getByLabelText("Password"), "wrong-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid email or password");
  });

  it("activates an account with the token from the link fragment", async () => {
    const user = userEvent.setup();
    const { fetchImpl, callsTo } = fakeApi({
      ...base,
      "POST /auth/activate": () => ({ body: anaSession }),
    });
    renderApp("/activate#token=one-time-token", fetchImpl);
    const password = await screen.findByLabelText(/^New password/);
    await user.type(password, "short");
    expect(screen.getByText("Use at least 12 characters")).toBeInTheDocument();
    await user.clear(password);
    await user.type(password, "a-long-passphrase");
    await user.type(screen.getByLabelText(/^Repeat/), "a-long-passphrase!");
    expect(screen.getByText("The passwords do not match")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Activate and sign in" })).toBeDisabled();
    await user.type(screen.getByLabelText(/^Repeat/), "{Backspace}");
    await user.click(screen.getByRole("button", { name: "Activate and sign in" }));
    expect(await screen.findByRole("heading", { name: "Hello, Ana" })).toBeInTheDocument();
    expect(callsTo("POST", "/auth/activate")[0]?.body).toEqual({
      token: "one-time-token",
      password: "a-long-passphrase",
    });
  });

  it("explains expired activation links and links without a token", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = fakeApi({
      "POST /auth/activate": () =>
        apiError(401, "unauthorized", "Invalid or expired activation token"),
    });
    const first = renderApp("/activate", fetchImpl);
    expect(await screen.findByText(/needs the activation link/)).toBeInTheDocument();
    first.unmount();

    renderApp("/activate#token=old", fetchImpl);
    await user.type(await screen.findByLabelText(/^New password/), "a-long-passphrase");
    await user.type(screen.getByLabelText(/^Repeat/), "a-long-passphrase");
    await user.click(screen.getByRole("button", { name: "Activate and sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("invalid or has expired");
  });

  it("changes the password and signs out", async () => {
    const user = userEvent.setup();
    const { fetchImpl, callsTo } = fakeApi(
      {
        ...base,
        "POST /auth/change-password": (body) =>
          (body as { currentPassword: string }).currentPassword === "old-passphrase-1"
            ? { body: anaSession }
            : apiError(401, "unauthorized", "Current password is incorrect"),
      },
      { session: anaSession },
    );
    renderApp("/account", fetchImpl);
    await user.type(await screen.findByLabelText("Current password"), "wrong-passphrase");
    await user.type(screen.getByLabelText(/^New password/), "new-passphrase-2");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Current password is incorrect");

    await user.clear(screen.getByLabelText("Current password"));
    await user.type(screen.getByLabelText("Current password"), "old-passphrase-1");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText(/Password changed/)).toBeInTheDocument();
    expect(callsTo("POST", "/auth/change-password")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(callsTo("POST", "/auth/logout")).toHaveLength(1);
  });
});

describe("navigation", () => {
  it("shows each role its own menu and hides admin pages from others", async () => {
    const { fetchImpl } = fakeApi(
      {
        ...base,
        "GET /dashboard": () => ({
          body: { role: "TEACHER", courses: [], atRisk: [], upcoming: [] },
        }),
      },
      { session: teacherSession },
    );
    renderApp("/admin/users", fetchImpl);
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["Dashboard", "My courses"]);
    expect(await screen.findByText("Test School")).toBeInTheDocument();
  });

  it("remembers an explicit theme choice", async () => {
    const user = userEvent.setup();
    const { fetchImpl } = fakeApi(base, { session: anaSession });
    renderApp("/", fetchImpl);
    await user.selectOptions(await screen.findByRole("combobox", { name: "Theme" }), "dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("edutrack-theme")).toBe("dark");
    await user.selectOptions(screen.getByRole("combobox", { name: "Theme" }), "system");
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem("edutrack-theme")).toBeNull();
  });
});
