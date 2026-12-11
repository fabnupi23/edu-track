import { describe, expect, it } from "vitest";
import {
  calendarDate,
  dateTime,
  formatNumber,
  percent,
  points,
  relativeDays,
  scale,
} from "./format";
import { activationLink, parseCell, toLocalInput, totalBasisPoints } from "./inputs";
import { safeNext } from "./redirect";
import { applyTheme, readTheme } from "./theme";
import { niceTicks } from "./ticks";

describe("parseCell", () => {
  it("accepts empty, EX and numbers up to the maximum with two decimals", () => {
    expect(parseCell("", 10)).toEqual({ ok: true, points: null, excused: false });
    expect(parseCell("  ex ", 10)).toEqual({ ok: true, points: null, excused: true });
    expect(parseCell("Excused", 10)).toEqual({ ok: true, points: null, excused: true });
    expect(parseCell("7.25", 10)).toEqual({ ok: true, points: 7.25, excused: false });
    expect(parseCell("7,5", 10)).toEqual({ ok: true, points: 7.5, excused: false });
    expect(parseCell("10", 10)).toEqual({ ok: true, points: 10, excused: false });
  });

  it("rejects values the API would reject", () => {
    expect(parseCell("10.01", 10)).toEqual({ ok: false, error: "At most 10" });
    expect(parseCell("-1", 10).ok).toBe(false);
    expect(parseCell("1.234", 10).ok).toBe(false);
    expect(parseCell("abc", 10).ok).toBe(false);
  });
});

describe("form helpers", () => {
  it("adds weights exactly in basis points", () => {
    expect(totalBasisPoints(["33.33", "33.33", "33.34"])).toBe(10_000);
    expect(totalBasisPoints(["0.1", "0.2", ""])).toBe(30);
  });

  it("converts instants to datetime-local values", () => {
    expect(toLocalInput(null)).toBe("");
    const iso = new Date(2026, 2, 9, 8, 5).toISOString();
    expect(toLocalInput(iso)).toBe("2026-03-09T08:05");
  });

  it("puts the activation token in the URL fragment", () => {
    expect(activationLink("a+b/c", "https://edu.example")).toBe(
      "https://edu.example/activate#token=a%2Bb%2Fc",
    );
  });

  it("only allows same-site redirects", () => {
    expect(safeNext("/courses/1?tab=report")).toBe("/courses/1?tab=report");
    expect(safeNext("//evil.example")).toBe("/");
    expect(safeNext("/\\evil.example")).toBe("/");
    expect(safeNext("https://evil.example")).toBe("/");
    expect(safeNext("/login")).toBe("/");
    expect(safeNext(null)).toBe("/");
  });
});

describe("formatting", () => {
  it("formats numbers, percentages, scale values and points", () => {
    expect(formatNumber(4.256)).toBe("4.26");
    expect(percent(84.5)).toBe("84.5 %");
    expect(percent(null)).toBe("—");
    expect(scale(4)).toBe("4.0");
    expect(scale(undefined)).toBe("—");
    expect(points(40, 50)).toBe("40 / 50");
    expect(points(null, 50)).toBe("—");
    expect(points(null, 50, true)).toBe("Excused");
  });

  it("formats dates and relative days", () => {
    expect(calendarDate("2026-03-02")).toBe("2 Mar 2026");
    expect(dateTime(null)).toBe("No due date");
    expect(dateTime("2026-03-02T12:00:00Z")).toMatch(/2 Mar/);
    const now = Date.parse("2026-03-02T12:00:00Z");
    expect(relativeDays("2026-03-02T13:00:00Z", now)).toBe("today");
    expect(relativeDays("2026-03-03T12:00:00Z", now)).toBe("tomorrow");
    expect(relativeDays("2026-03-01T12:00:00Z", now)).toBe("yesterday");
    expect(relativeDays("2026-03-05T12:00:00Z", now)).toBe("in 3 days");
    expect(relativeDays("2026-02-27T12:00:00Z", now)).toBe("3 days ago");
  });
});

describe("charts and theme", () => {
  it("picks round axis ticks that cover the maximum", () => {
    expect(niceTicks(1)).toEqual([0, 1]);
    expect(niceTicks(7)).toEqual([0, 2, 4, 6, 8]);
    expect(niceTicks(37)).toEqual([0, 10, 20, 30, 40]);
  });

  it("stores only explicit theme choices", () => {
    expect(readTheme()).toBe("system");
    localStorage.setItem("edutrack-theme", "dark");
    expect(readTheme()).toBe("dark");
    applyTheme("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    applyTheme("system");
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});
