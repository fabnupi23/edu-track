// Response shapes of the EduTrack API (see docs/api.md and /openapi.json).

export type Role = "ADMIN" | "TEACHER" | "STUDENT";
export type TermStatus = "DRAFT" | "OPEN" | "CLOSED";
export type EnrollmentStatus = "ACTIVE" | "WITHDRAWN";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface Session {
  user: AuthUser;
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: "pending" | "active" | "inactive";
  studentCode: string | null;
  department: string | null;
  createdAt: string;
  activatedAt: string | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Activation {
  token: string;
  expiresAt: string;
}

export interface Settings {
  institutionName: string;
  scaleMax: number;
  passingPercent: number;
}

export interface Term {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  status: TermStatus;
  closedAt: string | null;
  courseCount: number;
}

export interface Subject {
  id: string;
  code: string;
  name: string;
  description: string | null;
  credits: number;
  courseCount: number;
}

export interface Course {
  id: string;
  section: string;
  capacity: number;
  enrolledCount: number;
  subject: { id: string; code: string; name: string; credits: number };
  term: { id: string; name: string; status: TermStatus };
  teacher: { id: string; name: string };
  enrollmentStatus?: EnrollmentStatus;
}

export interface Enrollment {
  id: string;
  status: EnrollmentStatus;
  enrolledAt: string;
  withdrawnAt: string | null;
  student: { id: string; name: string; email: string; studentCode: string | null };
}

export interface Category {
  id: string;
  name: string;
  weight: number;
  position: number;
  activityCount: number;
}

export interface Activity {
  id: string;
  categoryId: string;
  title: string;
  description: string | null;
  dueAt: string | null;
  maxPoints: number;
  status: "DRAFT" | "PUBLISHED";
  gradesReleasedAt: string | null;
  gradedCount?: number;
}

export interface Cell {
  activityId: string;
  enrollmentId: string;
  points: number | null;
  excused: boolean;
  feedback: string | null;
  version: number;
  updatedAt: string;
}

export interface GradebookStudent {
  enrollmentId: string;
  status: EnrollmentStatus;
  student: { id: string; name: string; studentCode: string | null };
  current: number | null;
  projected: number | null;
  currentScale: number | null;
  passing: boolean | null;
}

export interface Gradebook {
  termStatus: TermStatus;
  categories: { id: string; name: string; weight: number }[];
  activities: Activity[];
  students: GradebookStudent[];
  cells: Cell[];
}

export interface CellChange {
  activityId: string;
  enrollmentId: string;
  points: number | null;
  excused: boolean;
  feedback: string | null;
  version: number;
}

export interface VersionConflict {
  activityId: string;
  enrollmentId: string;
  current: Cell | null;
}

export interface HistoryEntry {
  id: string;
  activityId: string;
  activityTitle: string;
  enrollmentId: string;
  studentName: string;
  oldPoints: number | null;
  newPoints: number | null;
  oldExcused: boolean | null;
  newExcused: boolean;
  reason: string | null;
  changedBy: { id: string; name: string };
  changedAt: string;
}

export interface GradeValue {
  percent: number;
  scale: number;
  passed: boolean;
}

export interface Progress {
  enrollment: { id: string; status: EnrollmentStatus };
  student: { id: string; name: string; studentCode: string | null };
  categories: { id: string; name: string; weight: number; percent: number | null }[];
  activities: {
    id: string;
    title: string;
    categoryId: string;
    dueAt: string | null;
    maxPoints: number;
    released: boolean;
    points: number | null;
    excused: boolean;
    feedback: string | null;
  }[];
  current: GradeValue | null;
  completion: { graded: number; total: number };
  final: GradeValue | null;
}

export interface ReportCard {
  institution: string;
  scale: { max: number; passingPercent: number };
  student: { id: string; name: string; email: string; studentCode: string | null };
  terms: {
    term: { id: string; name: string; status: TermStatus; startsOn: string; endsOn: string };
    courses: {
      courseId: string;
      subject: { code: string; name: string; credits: number };
      section: string;
      teacher: string;
      status: EnrollmentStatus;
      grade: GradeValue | null;
      final: boolean;
    }[];
    summary: { creditsAttempted: number; creditsEarned: number; weightedAverage: number | null };
  }[];
}

export interface Summary {
  count: number;
  mean: number | null;
  median: number | null;
  min: number | null;
  max: number | null;
}

export interface CourseReport {
  students: number;
  passingPercent: number;
  summary: Summary;
  distribution: { from: number; to: number; count: number }[];
  passing: number;
  failing: number;
  ungraded: number;
  atRisk: { enrollmentId: string; name: string; current: number; gradedWeight: number }[];
  activities: {
    id: string;
    title: string;
    maxPoints: number;
    released: boolean;
    graded: number;
    summary: Summary;
  }[];
}

export interface DueItem {
  courseId: string;
  label: string;
  activityId: string;
  title: string;
  dueAt: string;
}

export interface AdminDashboard {
  role: "ADMIN";
  counts: { students: number; teachers: number; pendingAccounts: number; openCourses: number };
  terms: { id: string; name: string; status: TermStatus; courses: number; enrollments: number }[];
  fill: { courseId: string; label: string; term: string; enrolled: number; capacity: number }[];
  passRates: {
    term: string;
    subjects: { code: string; name: string; passed: number; total: number }[];
  } | null;
}

export interface TeacherDashboard {
  role: "TEACHER";
  courses: {
    courseId: string;
    label: string;
    term: string;
    termStatus: TermStatus;
    students: number;
    ungraded: number;
    average: number | null;
  }[];
  atRisk: {
    courseId: string;
    label: string;
    enrollmentId: string;
    name: string;
    current: number;
  }[];
  upcoming: DueItem[];
}

export interface StudentDashboard {
  role: "STUDENT";
  courses: {
    courseId: string;
    label: string;
    term: string;
    termStatus: TermStatus;
    current: GradeValue | null;
    final: GradeValue | null;
    completion: { graded: number; total: number };
  }[];
  upcoming: DueItem[];
  recent: {
    courseId: string;
    label: string;
    activityId: string;
    title: string;
    points: number | null;
    excused: boolean;
    maxPoints: number;
    releasedAt: string;
  }[];
}

export type Dashboard = AdminDashboard | TeacherDashboard | StudentDashboard;
