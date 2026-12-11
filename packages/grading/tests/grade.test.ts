import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  computeCourseGrade,
  totalWeight,
  type ActivityScore,
  type GradedActivity,
  type GradingCategory,
} from "../src/index.js";

// Exams 60 %, homework 40 %.
const categories: GradingCategory[] = [
  { id: "exams", weight: 6000 },
  { id: "homework", weight: 4000 },
];
const activities: GradedActivity[] = [
  { id: "midterm", categoryId: "exams", maxPoints: 5000 },
  { id: "final", categoryId: "exams", maxPoints: 5000 },
  { id: "hw1", categoryId: "homework", maxPoints: 1000 },
  { id: "hw2", categoryId: "homework", maxPoints: 1000 },
];

describe("computeCourseGrade", () => {
  it("weights categories and pools points within a category (hand-computed)", () => {
    const scores: ActivityScore[] = [
      { activityId: "midterm", points: 4000 }, // 40/50
      { activityId: "final", points: 3500 }, //   35/50 -> exams 75/100 = 75 %
      { activityId: "hw1", points: 1000 }, //     10/10
      { activityId: "hw2", points: 800 }, //       8/10 -> homework 18/20 = 90 %
    ];
    const grade = computeCourseGrade({ categories, activities, scores, mode: "final" });
    // 0.6 * 75 + 0.4 * 90 = 81
    expect(grade.percent).toBe(81);
    expect(grade.countedWeight).toBe(10_000);
    expect(grade.graded).toBe(4);
    expect(grade.total).toBe(4);
    expect(grade.categories).toEqual([
      { categoryId: "exams", weight: 6000, earned: 7500, possible: 10_000, percent: 75 },
      { categoryId: "homework", weight: 4000, earned: 1800, possible: 2000, percent: 90 },
    ]);
  });

  it("current mode ignores ungraded work and renormalises the weights", () => {
    const scores: ActivityScore[] = [{ activityId: "hw1", points: 700 }];
    const current = computeCourseGrade({ categories, activities, scores, mode: "current" });
    // Only homework counts so far: 7/10 = 70 %, based on 40 % of the scheme.
    expect(current.percent).toBe(70);
    expect(current.countedWeight).toBe(4000);
    expect(current.categories[0]?.percent).toBeNull();

    const final = computeCourseGrade({ categories, activities, scores, mode: "final" });
    // Missing work is zero: exams 0 %, homework 7/20 = 35 % -> 0.4 * 35 = 14.
    expect(final.percent).toBe(14);
    expect(final.countedWeight).toBe(10_000);
  });

  it("leaves excused work out in both modes", () => {
    const scores: ActivityScore[] = [
      { activityId: "midterm", points: null, excused: true },
      { activityId: "final", points: 4500 },
      { activityId: "hw1", points: 1000 },
      { activityId: "hw2", points: 1000 },
    ];
    for (const mode of ["current", "final"] as const) {
      const grade = computeCourseGrade({ categories, activities, scores, mode });
      // exams 45/50 = 90 %, homework 100 % -> 0.6 * 90 + 0.4 * 100 = 94
      expect(grade.percent).toBe(94);
      expect(grade.total).toBe(3);
    }
  });

  it("returns null when nothing counts yet", () => {
    const grade = computeCourseGrade({ categories, activities, scores: [], mode: "current" });
    expect(grade.percent).toBeNull();
    expect(grade.countedWeight).toBe(0);
    expect(grade.graded).toBe(0);
    expect(grade.total).toBe(4);
  });

  it("ignores categories without activities or with zero weight", () => {
    const grade = computeCourseGrade({
      categories: [
        { id: "a", weight: 5000 },
        { id: "empty", weight: 3000 },
        { id: "bonus", weight: 0 },
      ],
      activities: [
        { id: "x", categoryId: "a", maxPoints: 300 },
        { id: "y", categoryId: "bonus", maxPoints: 100 },
      ],
      scores: [
        { activityId: "x", points: 200 },
        { activityId: "y", points: 0 },
      ],
      mode: "final",
    });
    expect(grade.percent).toBe(66.67);
    expect(grade.countedWeight).toBe(5000);
    expect(grade.categories.map((c) => c.percent)).toEqual([66.67, null, 0]);
  });

  it("rounds once, half-up, from the exact value", () => {
    // 1/3 weight-free example: 1 of 3 points -> 33.333... -> 33.33; 2 of 3 -> 66.67.
    const one = { id: "c", weight: 10_000 };
    const grade = (points: number, max: number) =>
      computeCourseGrade({
        categories: [one],
        activities: [{ id: "a", categoryId: "c", maxPoints: max }],
        scores: [{ activityId: "a", points }],
        mode: "final",
      }).percent;
    expect(grade(100, 300)).toBe(33.33);
    expect(grade(200, 300)).toBe(66.67);
    // 0.125 % is exactly representable as a fraction and rounds up to 0.13.
    expect(grade(1, 800)).toBe(0.13);
    // Floating point would give 0.1 * 3 = 0.30000000000000004; exact arithmetic gives 30.
    expect(grade(30, 100)).toBe(30);
  });

  it("rejects inconsistent input", () => {
    const base = { categories, activities, mode: "final" as const };
    expect(() =>
      computeCourseGrade({ ...base, scores: [{ activityId: "hw1", points: 1001 }] }),
    ).toThrow(/out of range/);
    expect(() =>
      computeCourseGrade({ ...base, scores: [{ activityId: "hw1", points: -1 }] }),
    ).toThrow(/out of range/);
    expect(() =>
      computeCourseGrade({ ...base, scores: [{ activityId: "hw1", points: 1.5 }] }),
    ).toThrow(/out of range/);
    expect(() =>
      computeCourseGrade({
        ...base,
        activities: [{ id: "z", categoryId: "nope", maxPoints: 10 }],
        scores: [],
      }),
    ).toThrow(/unknown category/);
    expect(() =>
      computeCourseGrade({
        ...base,
        activities: [{ id: "z", categoryId: "exams", maxPoints: 0 }],
        scores: [],
      }),
    ).toThrow(/invalid maximum/);
    expect(() =>
      computeCourseGrade({
        ...base,
        categories: [{ id: "exams", weight: -5 }],
        activities: [],
        scores: [],
      }),
    ).toThrow(/invalid weight/);
  });

  it("totals scheme weights", () => {
    expect(totalWeight(categories)).toBe(10_000);
    expect(totalWeight([])).toBe(0);
  });
});

// ---------- properties ----------

interface Course {
  categories: GradingCategory[];
  activities: GradedActivity[];
  scores: ActivityScore[];
}

const courseArbitrary: fc.Arbitrary<Course> = fc
  .array(fc.integer({ min: 0, max: 10_000 }), { minLength: 1, maxLength: 5 })
  .chain((weights) => {
    const categories = weights.map((weight, i) => ({ id: `c${i}`, weight }));
    const activity = fc.record({
      category: fc.integer({ min: 0, max: categories.length - 1 }),
      max: fc.integer({ min: 1, max: 20_000 }),
      score: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: null }),
      excused: fc.integer({ min: 0, max: 4 }).map((n) => n === 0),
    });
    return fc.array(activity, { minLength: 0, maxLength: 12 }).map((items) => ({
      categories,
      activities: items.map((item, i) => ({
        id: `a${i}`,
        categoryId: `c${item.category}`,
        maxPoints: item.max,
      })),
      scores: items.map((item, i) => ({
        activityId: `a${i}`,
        points: item.score === null ? null : Math.round(item.score * item.max),
        excused: item.excused,
      })),
    }));
  });

/** Plain floating-point reference implementation of the same rules. */
function reference(course: Course, mode: "current" | "final"): number | null {
  let weighted = 0;
  let weights = 0;
  for (const category of course.categories) {
    let earned = 0;
    let possible = 0;
    course.activities.forEach((activity, i) => {
      const score = course.scores[i];
      if (activity.categoryId !== category.id || score?.excused) return;
      if ((score?.points ?? null) === null && mode === "current") return;
      earned += score?.points ?? 0;
      possible += activity.maxPoints;
    });
    if (possible > 0 && category.weight > 0) {
      weighted += (category.weight * earned) / possible;
      weights += category.weight;
    }
  }
  return weights > 0 ? (100 * weighted) / weights : null;
}

describe("computeCourseGrade properties", () => {
  it("stays within 0-100 and agrees with a floating-point reference to the rounding step", () => {
    fc.assert(
      fc.property(courseArbitrary, fc.constantFrom("current", "final"), (course, mode) => {
        const { percent } = computeCourseGrade({ ...course, mode });
        const expected = reference(course, mode);
        if (expected === null) {
          expect(percent).toBeNull();
          return;
        }
        expect(percent).not.toBeNull();
        expect(percent).toBeGreaterThanOrEqual(0);
        expect(percent).toBeLessThanOrEqual(100);
        expect(Math.abs((percent as number) - expected)).toBeLessThanOrEqual(0.005 + 1e-9);
      }),
      { numRuns: 500 },
    );
  });

  it("never decreases when a single score goes up", () => {
    fc.assert(
      fc.property(
        courseArbitrary,
        fc.nat(),
        fc.constantFrom("current", "final"),
        (course, pick, mode) => {
          const graded = course.scores
            .map((score, i) => ({ score, i }))
            .filter(({ score }) => score.points !== null && !score.excused);
          fc.pre(graded.length > 0);
          const { i } = graded[pick % graded.length] as { i: number };
          const activity = course.activities[i] as GradedActivity;
          const raised = course.scores.map((score, j) =>
            j === i ? { ...score, points: activity.maxPoints } : score,
          );
          const before = computeCourseGrade({ ...course, mode }).percent;
          // Work in a zero-weight category leaves the grade undefined; nothing to compare.
          fc.pre(before !== null);
          const after = computeCourseGrade({ ...course, scores: raised, mode }).percent;
          expect(after).toBeGreaterThanOrEqual(before);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("final is never above current (missing work can only lower the grade)", () => {
    fc.assert(
      fc.property(courseArbitrary, (course) => {
        const current = computeCourseGrade({ ...course, mode: "current" }).percent;
        const final = computeCourseGrade({ ...course, mode: "final" }).percent;
        fc.pre(current !== null && final !== null);
        expect(final).toBeLessThanOrEqual(current);
      }),
      { numRuns: 300 },
    );
  });

  it("depends only on relative weights", () => {
    fc.assert(
      fc.property(courseArbitrary, fc.integer({ min: 2, max: 7 }), (course, factor) => {
        const scaled = course.categories.map((c) => ({ ...c, weight: c.weight * factor }));
        const a = computeCourseGrade({ ...course, mode: "final" }).percent;
        const b = computeCourseGrade({ ...course, categories: scaled, mode: "final" }).percent;
        expect(b).toBe(a);
      }),
      { numRuns: 200 },
    );
  });
});
