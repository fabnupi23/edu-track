import {
  type ActivityScore,
  type CourseGrade,
  type GradeMode,
  computeCourseGrade,
} from "@edutrack/grading";
import type { Db } from "../../lib/prisma.js";
import type { ActivityStatus } from "../../generated/prisma/enums.js";

/**
 * Whose eyes the grade is computed for:
 * - `teacher`: every published activity and every grade entered so far.
 * - `student`: only activities whose grades were released. Using unreleased grades in a
 *   student's average would leak them before the teacher publishes them.
 */
export type GradeView = "teacher" | "student";

export interface CourseActivity {
  id: string;
  categoryId: string;
  title: string;
  maxPoints: number;
  dueAt: Date | null;
  status: ActivityStatus;
  gradesReleasedAt: Date | null;
}

export interface CourseGradingData {
  courseId: string;
  categories: { id: string; name: string; weight: number; position: number }[];
  activities: CourseActivity[];
  /** enrollmentId -> activityId -> score. */
  scores: Map<string, Map<string, ActivityScore>>;
}

/** Loads the grading scheme, activities and grades of several courses in four queries. */
export async function loadCourseGrading(
  db: Db,
  courseIds: readonly string[],
): Promise<Map<string, CourseGradingData>> {
  const ids = [...new Set(courseIds)];
  const [categories, activities, grades] = await Promise.all([
    db.gradeCategory.findMany({
      where: { courseId: { in: ids } },
      orderBy: [{ position: "asc" }, { name: "asc" }],
    }),
    db.activity.findMany({
      where: { courseId: { in: ids } },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
    }),
    db.grade.findMany({ where: { courseId: { in: ids } } }),
  ]);
  const result = new Map<string, CourseGradingData>(
    ids.map((id) => [id, { courseId: id, categories: [], activities: [], scores: new Map() }]),
  );
  for (const c of categories) {
    result.get(c.courseId)?.categories.push({
      id: c.id,
      name: c.name,
      weight: c.weight,
      position: c.position,
    });
  }
  for (const a of activities) {
    result.get(a.courseId)?.activities.push({
      id: a.id,
      categoryId: a.categoryId,
      title: a.title,
      maxPoints: a.maxPoints,
      dueAt: a.dueAt,
      status: a.status,
      gradesReleasedAt: a.gradesReleasedAt,
    });
  }
  for (const g of grades) {
    const course = result.get(g.courseId);
    if (!course) continue;
    let byActivity = course.scores.get(g.enrollmentId);
    if (!byActivity) {
      byActivity = new Map();
      course.scores.set(g.enrollmentId, byActivity);
    }
    byActivity.set(g.activityId, {
      activityId: g.activityId,
      points: g.points,
      excused: g.excused,
    });
  }
  return result;
}

export async function loadOneCourseGrading(db: Db, courseId: string): Promise<CourseGradingData> {
  return (await loadCourseGrading(db, [courseId])).get(courseId) as CourseGradingData;
}

/** Activities that count for the given view: published (and released, for students). */
export function countedActivities(data: CourseGradingData, view: GradeView): CourseActivity[] {
  return data.activities.filter(
    (a) => a.status === "PUBLISHED" && (view === "teacher" || a.gradesReleasedAt !== null),
  );
}

export function gradeEnrollment(
  data: CourseGradingData,
  enrollmentId: string,
  mode: GradeMode,
  view: GradeView,
): CourseGrade {
  const activities = countedActivities(data, view);
  const byActivity = data.scores.get(enrollmentId);
  return computeCourseGrade({
    categories: data.categories,
    activities,
    scores: activities.flatMap((a) => {
      const score = byActivity?.get(a.id);
      return score ? [score] : [];
    }),
    mode,
  });
}
