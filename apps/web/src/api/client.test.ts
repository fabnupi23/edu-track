import { describe, expect, it, vi } from "vitest";
import { anaSession } from "../test/fixtures";
import { ApiClient, ApiError, errorMessage } from "./client";

const json = (status: number, body?: unknown) =>
  new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("ApiClient", () => {
  it("sends the in-memory access token and parses JSON", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json(200, { ok: true }));
    const client = new ApiClient("/api/v1", fetchImpl);
    client.setSession(anaSession);
    await expect(client.get("/courses")).resolves.toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("/api/v1/courses");
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${anaSession.accessToken}`,
    );
    expect(init?.credentials).toBe("same-origin");
  });

  it("refreshes once on 401 and retries the request", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(401, { error: { code: "unauthorized", message: "expired" } }))
      .mockResolvedValueOnce(json(200, { ...anaSession, accessToken: "token-2" }))
      .mockResolvedValueOnce(json(200, [1, 2]));
    const client = new ApiClient("/api/v1", fetchImpl);
    client.setSession(anaSession);
    await expect(client.get("/courses")).resolves.toEqual([1, 2]);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "/api/v1/courses",
      "/api/v1/auth/refresh",
      "/api/v1/courses",
    ]);
    const retry = fetchImpl.mock.calls[2]![1]!;
    expect((retry.headers as Record<string, string>).Authorization).toBe("Bearer token-2");
  });

  it("shares a single refresh between concurrent 401 responses", async () => {
    let refreshes = 0;
    const fetchImpl = vi.fn<typeof fetch>((input, init): Promise<Response> => {
      if (typeof input === "string" && input.endsWith("/auth/refresh")) {
        refreshes += 1;
        return Promise.resolve(json(200, { ...anaSession, accessToken: "fresh" }));
      }
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      return Promise.resolve(auth === "Bearer fresh" ? json(200, {}) : json(401, {}));
    });
    const client = new ApiClient("/api/v1", fetchImpl);
    client.setSession(anaSession);
    await Promise.all([client.get("/a"), client.get("/b"), client.get("/c")]);
    expect(refreshes).toBe(1);
  });

  it("signs out when the refresh fails and surfaces the 401", async () => {
    const listener = vi.fn();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(401, { error: { code: "unauthorized", message: "expired" } }))
      .mockResolvedValueOnce(json(401, {}))
      .mockResolvedValue(json(401, {}));
    const client = new ApiClient("/api/v1", fetchImpl);
    client.onSessionChange(listener);
    await expect(client.get("/courses")).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
    });
    expect(listener).toHaveBeenLastCalledWith(null);
  });

  it("treats network failures during refresh as signed out", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("offline"));
    const client = new ApiClient("/api/v1", fetchImpl);
    await expect(client.refresh()).resolves.toBeNull();
  });

  it("does not try to refresh for auth endpoints", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        json(401, { error: { code: "unauthorized", message: "Invalid credentials" } }),
      );
    const client = new ApiClient("/api/v1", fetchImpl);
    await expect(client.post("/auth/login", {})).rejects.toBeInstanceOf(ApiError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("handles 204, errors without a JSON body and logout", async () => {
    const listener = vi.fn();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(204))
      .mockResolvedValueOnce(new Response("<html>bad gateway</html>", { status: 502 }))
      .mockResolvedValueOnce(json(204));
    const client = new ApiClient("/api/v1", fetchImpl);
    client.onSessionChange(listener);
    await expect(client.post("/terms/t1/open")).resolves.toBeUndefined();
    await expect(client.get("/terms")).rejects.toMatchObject({
      status: 502,
      code: "http_error",
      message: "Request failed (502)",
    });
    await client.logout();
    expect(listener).toHaveBeenCalledWith(null);
  });
});

describe("errorMessage", () => {
  it("formats API errors with their first detail", () => {
    const error = new ApiError(400, "validation_error", "Request validation failed", [
      { path: "title", message: "is required" },
    ]);
    expect(errorMessage(error)).toBe("Request validation failed: title is required");
    expect(errorMessage(new ApiError(409, "version_conflict", "Stale")).length).toBeGreaterThan(0);
    expect(errorMessage(new Error("boom"))).toMatch(/Something went wrong/);
  });
});

describe("ApiClient EduTrack additions", () => {
  it("carries machine-readable error data (e.g. version conflicts)", async () => {
    const conflicts = [{ activityId: "a", enrollmentId: "e", current: null }];
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        json(409, { error: { code: "version_conflict", message: "Stale", data: { conflicts } } }),
      );
    const client = new ApiClient("/api/v1", fetchImpl);
    await expect(client.put("/courses/c/gradebook", {})).rejects.toMatchObject({
      status: 409,
      code: "version_conflict",
      data: { conflicts },
    });
  });

  it("joins every validation detail into the message", () => {
    const error = new ApiError(400, "validation_error", "Request validation failed", [
      { path: "name", message: "is required" },
      { path: "weight", message: "must be at most 100" },
    ]);
    expect(errorMessage(error)).toBe(
      "Request validation failed: name is required; weight must be at most 100",
    );
  });

  it("downloads files with the access token and reports failures", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response("a,b\r\n", { status: 200, headers: { "Content-Type": "text/csv" } }),
      )
      .mockResolvedValueOnce(
        json(404, { error: { code: "not_found", message: "Course not found" } }),
      );
    const client = new ApiClient("/api/v1", fetchImpl);
    client.setSession(anaSession);
    const blob = await client.download("/courses/c/gradebook.csv");
    expect(await blob.text()).toBe("a,b\r\n");
    const [, init] = fetchImpl.mock.calls[0]!;
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${anaSession.accessToken}`,
    );
    await expect(client.download("/courses/x/gradebook.csv")).rejects.toMatchObject({
      status: 404,
    });
  });

  it("sends PATCH and DELETE", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(200, { id: "s" }))
      .mockResolvedValueOnce(json(204));
    const client = new ApiClient("/api/v1", fetchImpl);
    await expect(client.patch("/subjects/s", { name: "X" })).resolves.toEqual({ id: "s" });
    await expect(client.delete("/subjects/s")).resolves.toBeUndefined();
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["PATCH", "DELETE"]);
  });
});
