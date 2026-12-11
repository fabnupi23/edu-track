/**
 * Fixed-point units. Points are stored as integer hundredths ("centi-points") and weights as
 * integer basis points (10 000 = 100 %), so no grade is ever the result of floating-point
 * accumulation. Conversions from user input reject values that are not exactly representable.
 */

/** Hundredths per point: 4.25 points are stored as 425. */
export const POINT_SCALE = 100;
/** Basis points in a whole: a weight of 35.5 % is stored as 3550. */
export const FULL_WEIGHT = 10_000;

const EPSILON = 1e-9;

function toFixedInteger(value: number, factor: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number`);
  }
  const scaled = value * factor;
  const rounded = Math.round(scaled);
  if (Math.abs(scaled - rounded) > EPSILON * Math.max(1, Math.abs(scaled))) {
    throw new RangeError(`${label} must have at most two decimal places`);
  }
  // Normalise -0 to 0.
  return rounded === 0 ? 0 : rounded;
}

/** 4.25 -> 425. Throws a RangeError for more than two decimals. */
export function toCentiPoints(points: number): number {
  return toFixedInteger(points, POINT_SCALE, "Points");
}

export function fromCentiPoints(centi: number): number {
  return centi / POINT_SCALE;
}

/** 35.5 (%) -> 3550 basis points. Throws a RangeError for more than two decimals. */
export function percentToBasisPoints(percent: number): number {
  return toFixedInteger(percent, 100, "Weight");
}

export function basisPointsToPercent(basisPoints: number): number {
  return basisPoints / 100;
}
