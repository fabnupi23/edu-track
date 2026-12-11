# Grading model

The arithmetic lives in [`packages/grading`](../packages/grading). This package has no I/O. The
API uses it for everything it returns, and the web app uses its types.

## Units

Every stored quantity is an integer:

| Quantity        | Stored as     | Example         |
| --------------- | ------------- | --------------- |
| Points          | centi-points  | 17.5 → `1750`   |
| Category weight | basis points  | 40 % → `4000`   |
| Final grade     | centi-percent | 84.5 % → `8450` |
| Scale           | tenths        | 5.0 → `50`      |

The API accepts and returns ordinary decimals and converts at the edge. Values need at most two
decimals for points, weights and percentages, and one decimal for the scale.

## Course grade

For each category, the scores of the activities that count are **pooled by points**: a
50-point exam weighs five times a 10-point quiz in its category. The categories are then
combined by weight:

```
category %  = Σ earned / Σ possible                    (activities that count)
course %    = Σ (category % × weight) / Σ weight       (categories that count)
```

The whole computation uses exact fractions (`Ratio`, BigInt numerator and denominator, reduced
by gcd). The result is rounded **once**, half-up, to two decimals. No float is involved, so
there is no drift between the API, the report card and the CSV.

### Modes

| Mode      | What counts                                                                      | Used for                                                                          |
| --------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `current` | graded work only; weights renormalised over the categories that have graded work | "How am I doing so far", the gradebook's _Current_ column, reports, at-risk       |
| `final`   | every activity; missing work scores 0                                            | the gradebook's _Projected_ column, and the frozen final grade when a term closes |

In both modes:

- **Excused work** (`EX`) is left out entirely, from both the numerator and the denominator.
- A category with weight 0, or with nothing that counts, contributes nothing.
- When nothing counts at all, the grade is `null` (shown as "—"), not 0.

`countedWeight` reports how much of the scheme a current grade rests on. The course report
flags a student as **at risk** only when they are below passing _and_ at least 30 % of the
grade (3 000 basis points) is decided.

### Visibility views

The API builds grading input in one of two views
(`apps/api/src/modules/grading/course-data.ts`):

- **teacher view:** every published activity, used for the gradebook, the reports and the
  term close;
- **student view:** only activities whose grades were **released**. A student's progress,
  dashboard, current grade, averages and report card are computed from this view only. This
  prevents an unreleased score from being inferred, for example from an average that changes.

## Scale and pass/fail

The institution's settings define the top of the scale (default 5.0) and the passing
percentage (default 60 %).

- `toScale` converts the rounded percentage to the scale, rounding half-up to one decimal: for
  example, 84.5 % on a 0–5.0 scale is 4.2.
- `isPassing` compares the **rounded** percentage with the passing percentage. A student who
  sees 60.00 % therefore never sees "below passing" next to it.

## Closing a term

When an administrator closes a term, the API locks the term row (`FOR UPDATE`) and checks every
course that has active students:

- its category weights add up to exactly 100 %;
- no activity is published but unreleased.

If any course fails a check, the API answers `409 term_not_ready` with one detail per problem.
Otherwise it writes one `final_grades` row per active enrollment, holding the `final`-mode
percentage, the scale value and the pass flag, all computed in the same transaction. It then
marks the term `CLOSED`.

From then on, every write to that term's courses is refused (`409 term_closed`). The report
card reads final grades from the snapshot, so later changes to the scale settings do not alter
history.

## Tests

`packages/grading/tests` contains hand-computed cases and fast-check properties:

- a result is always between 0 and 100, and within rounding of a floating-point reference;
- raising one score never lowers the grade (monotonicity);
- the `final` grade is never above the `current` grade;
- multiplying every weight by the same factor does not change the grade.

The generators are seeded by fast-check, so a failing case is reported with its counterexample
and can be replayed.
