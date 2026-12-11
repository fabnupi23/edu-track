export interface Summary {
  count: number;
  mean: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Descriptive statistics of a list of percentages, rounded to two decimals for display. */
export function summarize(values: readonly number[]): Summary {
  if (values.length === 0) {
    return { count: 0, mean: null, median: null, min: null, max: null };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[middle] as number)
      : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2;
  return {
    count: sorted.length,
    mean: round2(sorted.reduce((sum, value) => sum + value, 0) / sorted.length),
    median: round2(median),
    min: sorted[0] as number,
    max: sorted[sorted.length - 1] as number,
  };
}

export interface Bin {
  /** Inclusive lower bound and exclusive upper bound (the last bin includes 100). */
  from: number;
  to: number;
  count: number;
}

/** Counts percentages (0-100) into equal-width bins; `width` must divide 100. */
export function histogram(values: readonly number[], width = 10): Bin[] {
  if (!Number.isInteger(width) || width <= 0 || 100 % width !== 0) {
    throw new RangeError("Bin width must be a positive divisor of 100");
  }
  const bins: Bin[] = [];
  for (let from = 0; from < 100; from += width) {
    bins.push({ from, to: from + width, count: 0 });
  }
  for (const value of values) {
    if (value < 0 || value > 100) throw new RangeError("Percent must be between 0 and 100");
    const index = Math.min(Math.floor(value / width), bins.length - 1);
    (bins[index] as Bin).count += 1;
  }
  return bins;
}
