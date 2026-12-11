import type { Activity, AuthUser, Cell, Course, Gradebook, Settings } from "../api/types";
import { sessionFor } from "./fake-api";

export const COURSE_ID = "c0000000-0000-4000-8000-000000000001";
export const TERM_ID = "70000000-0000-4000-8000-000000000001";
export const EXAMS = "ca000000-0000-4000-8000-000000000001";
export const HOMEWORK = "ca000000-0000-4000-8000-000000000002";
export const MIDTERM = "a0000000-0000-4000-8000-000000000001";
export const ESSAY = "a0000000-0000-4000-8000-000000000002";
export const ENROLL_ANA = "e0000000-0000-4000-8000-000000000001";
export const ENROLL_BEN = "e0000000-0000-4000-8000-000000000002";

export const admin: AuthUser = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "admin@school.test",
  name: "Laura Admin",
  role: "ADMIN",
};
export const teacher: AuthUser = {
  id: "22222222-2222-4222-8222-222222222222",
  email: "carlos@school.test",
  name: "Carlos Teacher",
  role: "TEACHER",
};
export const ana: AuthUser = {
  id: "33333333-3333-4333-8333-333333333333",
  email: "ana@school.test",
  name: "Ana Student",
  role: "STUDENT",
};
export const ben: AuthUser = {
  id: "44444444-4444-4444-8444-444444444444",
  email: "ben@school.test",
  name: "Ben Student",
  role: "STUDENT",
};
export const adminSession = sessionFor(admin);
export const teacherSession = sessionFor(teacher);
export const anaSession = sessionFor(ana);

export const settings: Settings = {
  institutionName: "Test School",
  scaleMax: 5,
  passingPercent: 60,
};

export const course = (overrides: Partial<Course> = {}): Course => ({
  id: COURSE_ID,
  section: "A",
  capacity: 30,
  enrolledCount: 2,
  subject: {
    id: "5a000000-0000-4000-8000-000000000001",
    code: "CS101",
    name: "Programming",
    credits: 4,
  },
  term: { id: TERM_ID, name: "2026-1", status: "OPEN" },
  teacher: { id: teacher.id, name: teacher.name },
  ...overrides,
});

export const activity = (overrides: Partial<Activity> = {}): Activity => ({
  id: MIDTERM,
  categoryId: EXAMS,
  title: "Midterm",
  description: null,
  dueAt: "2026-03-10T15:00:00.000Z",
  maxPoints: 50,
  status: "PUBLISHED",
  gradesReleasedAt: null,
  gradedCount: 0,
  ...overrides,
});

export const cell = (overrides: Partial<Cell> = {}): Cell => ({
  activityId: MIDTERM,
  enrollmentId: ENROLL_ANA,
  points: 40,
  excused: false,
  feedback: null,
  version: 1,
  updatedAt: "2026-03-02T12:00:00.000Z",
  ...overrides,
});

/** Midterm (50 pts, released) and Essay (10 pts, hidden); Ana has 40 on the midterm. */
export const gradebook = (overrides: Partial<Gradebook> = {}): Gradebook => ({
  termStatus: "OPEN",
  categories: [
    { id: EXAMS, name: "Exams", weight: 60 },
    { id: HOMEWORK, name: "Homework", weight: 40 },
  ],
  activities: [
    activity({ gradesReleasedAt: "2026-03-01T00:00:00.000Z", gradedCount: 1 }),
    activity({ id: ESSAY, categoryId: HOMEWORK, title: "Essay", maxPoints: 10, dueAt: null }),
  ],
  students: [
    {
      enrollmentId: ENROLL_ANA,
      status: "ACTIVE",
      student: { id: ana.id, name: ana.name, studentCode: "S-ANA" },
      current: 80,
      projected: 48,
      currentScale: 4,
      passing: true,
    },
    {
      enrollmentId: ENROLL_BEN,
      status: "ACTIVE",
      student: { id: ben.id, name: ben.name, studentCode: "S-BEN" },
      current: null,
      projected: 0,
      currentScale: null,
      passing: null,
    },
  ],
  cells: [cell()],
  ...overrides,
});
