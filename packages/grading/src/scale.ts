import { Ratio } from "./ratio.js";

/** How percentages are reported: e.g. the Colombian 0.0-5.0 scale with 3.0 to pass. */
export interface GradeScale {
  /** Top of the scale in tenths: 50 means 5.0. */
  maxTenths: number;
  /** Lowest passing percentage (two decimals allowed), e.g. 60. */
  passingPercent: number;
}

export const DEFAULT_SCALE: GradeScale = { maxTenths: 50, passingPercent: 60 };

/** Converts a percentage (two decimals) to the scale with one decimal, rounding half-up. */
export function toScale(percent: number, scale: GradeScale): number {
  const centiPercent = Math.round(percent * 100);
  if (centiPercent < 0 || centiPercent > 10_000) {
    throw new RangeError("Percent must be between 0 and 100");
  }
  return Ratio.of(centiPercent * scale.maxTenths, 10_000).roundScaled(1) / 10;
}

/**
 * Pass/fail is decided on the reported (rounded) percentage, so a student who sees 60.00 %
 * never sees "failed" next to it.
 */
export function isPassing(percent: number, scale: GradeScale): boolean {
  return Math.round(percent * 100) >= Math.round(scale.passingPercent * 100);
}
