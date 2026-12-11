import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCALE,
  Ratio,
  basisPointsToPercent,
  fromCentiPoints,
  histogram,
  isPassing,
  percentToBasisPoints,
  summarize,
  toCentiPoints,
  toScale,
} from "../src/index.js";

describe("fixed-point units", () => {
  it("converts points with up to two decimals exactly", () => {
    expect(toCentiPoints(4.25)).toBe(425);
    expect(toCentiPoints(0.1 + 0.2)).toBe(30);
    expect(toCentiPoints(-0)).toBe(0);
    expect(fromCentiPoints(425)).toBe(4.25);
  });

  it("rejects values that are not representable", () => {
    expect(() => toCentiPoints(1.005)).toThrow(/two decimal/);
    expect(() => toCentiPoints(Number.NaN)).toThrow(/finite/);
    expect(() => toCentiPoints(Number.POSITIVE_INFINITY)).toThrow(/finite/);
    expect(() => percentToBasisPoints(33.333)).toThrow(/Weight/);
  });

  it("converts weights to basis points and back", () => {
    expect(percentToBasisPoints(35.5)).toBe(3550);
    expect(percentToBasisPoints(100)).toBe(10_000);
    expect(basisPointsToPercent(3550)).toBe(35.5);
  });
});

describe("Ratio", () => {
  it("reduces, adds, multiplies and divides exactly", () => {
    const third = Ratio.of(1, 3);
    expect(third.add(third).add(third)).toEqual(Ratio.of(1, 1));
    expect(Ratio.of(2, 4)).toEqual(Ratio.of(1, 2));
    expect(third.multiply(Ratio.of(3, 2))).toEqual(Ratio.of(1, 2));
    expect(third.divide(Ratio.of(2, 3))).toEqual(Ratio.of(1, 2));
    expect(Ratio.ZERO.add(third)).toEqual(third);
  });

  it("rounds half-up", () => {
    expect(Ratio.of(1, 2).roundScaled(1)).toBe(1);
    expect(Ratio.of(1, 3).roundScaled(1)).toBe(0);
    expect(Ratio.of(5, 8).roundScaled(100)).toBe(63);
  });

  it("rejects invalid fractions", () => {
    expect(() => Ratio.of(1, 0)).toThrow(/positive/);
    expect(() => Ratio.of(-1, 2)).toThrow(/non-negative/);
    expect(() => Ratio.of(1, 2).divide(Ratio.ZERO)).toThrow(/zero/);
  });
});

describe("grade scale", () => {
  it("converts to the 0.0-5.0 scale with one decimal, half-up", () => {
    expect(toScale(100, DEFAULT_SCALE)).toBe(5);
    expect(toScale(0, DEFAULT_SCALE)).toBe(0);
    expect(toScale(60, DEFAULT_SCALE)).toBe(3);
    expect(toScale(81, DEFAULT_SCALE)).toBe(4.1); // 4.05 -> 4.1
    expect(toScale(80.99, DEFAULT_SCALE)).toBe(4);
    expect(toScale(81, { maxTenths: 100, passingPercent: 50 })).toBe(8.1);
    expect(() => toScale(100.01, DEFAULT_SCALE)).toThrow(RangeError);
    expect(() => toScale(-1, DEFAULT_SCALE)).toThrow(RangeError);
  });

  it("decides pass/fail on the reported percentage", () => {
    expect(isPassing(60, DEFAULT_SCALE)).toBe(true);
    expect(isPassing(59.99, DEFAULT_SCALE)).toBe(false);
    expect(isPassing(70.5, { maxTenths: 50, passingPercent: 70.5 })).toBe(true);
  });
});

describe("statistics", () => {
  it("summarises percentages", () => {
    expect(summarize([])).toEqual({ count: 0, mean: null, median: null, min: null, max: null });
    expect(summarize([90, 50, 70])).toEqual({ count: 3, mean: 70, median: 70, min: 50, max: 90 });
    expect(summarize([10, 20, 30, 41])).toMatchObject({ mean: 25.25, median: 25 });
    expect(summarize([33.33, 33.33, 33.34]).mean).toBe(33.33);
  });

  it("bins percentages, with 100 in the top bin", () => {
    const bins = histogram([0, 9.99, 10, 55, 99.99, 100]);
    expect(bins).toHaveLength(10);
    expect(bins.map((bin) => bin.count)).toEqual([2, 1, 0, 0, 0, 1, 0, 0, 0, 2]);
    expect(bins[9]).toEqual({ from: 90, to: 100, count: 2 });
    expect(histogram([50], 25).map((bin) => bin.count)).toEqual([0, 0, 1, 0]);
  });

  it("rejects invalid bins and values", () => {
    expect(() => histogram([], 7)).toThrow(/divisor/);
    expect(() => histogram([101])).toThrow(/between/);
  });
});
