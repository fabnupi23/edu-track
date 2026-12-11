import { Ratio } from "./ratio.js";

/** A category of a course's grading scheme, e.g. "Exams" weighing 4000 basis points (40 %). */
export interface GradingCategory {
  id: string;
  /** Basis points; the scheme is complete when the weights add up to 10 000. */
  weight: number;
}

export interface GradedActivity {
  id: string;
  categoryId: string;
  /** Maximum score in centi-points (hundredths); must be positive. */
  maxPoints: number;
}

export interface ActivityScore {
  activityId: string;
  /** Score in centi-points, or null when not graded yet. */
  points: number | null;
  /** Excused work is left out of the calculation entirely. */
  excused?: boolean;
}

/**
 * - `current`: only graded work counts; categories with nothing graded are left out and the
 *   remaining weights are renormalised. This is the "how am I doing so far" grade.
 * - `final`: every activity counts and missing work scores zero. This is what a closed term
 *   records.
 */
export type GradeMode = "current" | "final";

export interface CategoryResult {
  categoryId: string;
  weight: number;
  /** Centi-points earned and possible in the work that counts. */
  earned: number;
  possible: number;
  /** Percentage with two decimals, or null when no work in the category counts. */
  percent: number | null;
}

export interface CourseGrade {
  /** Weighted percentage with two decimals, or null when no work counts yet. */
  percent: number | null;
  /** Basis points of the scheme the percentage is based on (10 000 when every category counts). */
  countedWeight: number;
  categories: CategoryResult[];
  /** Activities with a score, and activities that count at all (excused work excluded). */
  graded: number;
  total: number;
}

export interface GradeInput {
  categories: readonly GradingCategory[];
  activities: readonly GradedActivity[];
  scores: readonly ActivityScore[];
  mode: GradeMode;
}

/** Rounds an exact fraction (of 1) to a percentage with two decimals, half-up. */
export function ratioToPercent(ratio: Ratio): number {
  return ratio.roundScaled(10_000) / 100;
}

/**
 * Weighted course grade. Within a category scores are pooled by points (a 50-point exam counts
 * five times a 10-point quiz); categories are then combined by weight. All arithmetic is exact
 * and the result is rounded once.
 */
export function computeCourseGrade({
  categories,
  activities,
  scores,
  mode,
}: GradeInput): CourseGrade {
  const totals = new Map<string, { earned: number; possible: number }>();
  for (const category of categories) {
    if (!Number.isInteger(category.weight) || category.weight < 0) {
      throw new RangeError(`Category ${category.id} has an invalid weight`);
    }
    totals.set(category.id, { earned: 0, possible: 0 });
  }

  const scoreByActivity = new Map(scores.map((score) => [score.activityId, score]));
  let graded = 0;
  let total = 0;
  for (const activity of activities) {
    const bucket = totals.get(activity.categoryId);
    if (!bucket) {
      throw new RangeError(`Activity ${activity.id} belongs to an unknown category`);
    }
    if (!Number.isInteger(activity.maxPoints) || activity.maxPoints <= 0) {
      throw new RangeError(`Activity ${activity.id} has an invalid maximum`);
    }
    const score = scoreByActivity.get(activity.id);
    if (score?.excused) continue;
    const points = score?.points ?? null;
    if (
      points !== null &&
      (!Number.isInteger(points) || points < 0 || points > activity.maxPoints)
    ) {
      throw new RangeError(`Score for activity ${activity.id} is out of range`);
    }
    total += 1;
    if (points !== null) graded += 1;
    if (points === null && mode === "current") continue;
    bucket.earned += points ?? 0;
    bucket.possible += activity.maxPoints;
  }

  let weighted = Ratio.ZERO;
  let countedWeight = 0;
  const results: CategoryResult[] = categories.map((category) => {
    const { earned, possible } = totals.get(category.id) ?? { earned: 0, possible: 0 };
    const counts = possible > 0;
    if (counts && category.weight > 0) {
      weighted = weighted.add(Ratio.of(earned * category.weight, possible));
      countedWeight += category.weight;
    }
    return {
      categoryId: category.id,
      weight: category.weight,
      earned,
      possible,
      percent: counts ? ratioToPercent(Ratio.of(earned, possible)) : null,
    };
  });

  return {
    percent: countedWeight > 0 ? ratioToPercent(weighted.divide(Ratio.of(countedWeight, 1))) : null,
    countedWeight,
    categories: results,
    graded,
    total,
  };
}

/** Sum of a scheme's weights in basis points; a scheme is complete at exactly 10 000. */
export function totalWeight(categories: readonly Pick<GradingCategory, "weight">[]): number {
  return categories.reduce((sum, category) => sum + category.weight, 0);
}
