import { useQuery } from "@tanstack/react-query";
import { useApi } from "./context";
import type {
  Activity,
  Category,
  Course,
  CourseReport,
  Dashboard,
  Enrollment,
  Gradebook,
  HistoryEntry,
  Page,
  Progress,
  ReportCard,
  Settings,
  Subject,
  Term,
  User,
} from "./types";

/** Query keys in one place, so mutations invalidate exactly what they change. */
export const keys = {
  settings: ["settings"] as const,
  terms: ["terms"] as const,
  subjects: ["subjects"] as const,
  dashboard: ["dashboard"] as const,
  courses: (termId?: string) => ["courses", termId ?? "all"] as const,
  allCourses: ["courses"] as const,
  course: (id: string) => ["course", id] as const,
  courseData: (id: string) => ["course", id] as const,
  categories: (id: string) => ["course", id, "categories"] as const,
  activities: (id: string) => ["course", id, "activities"] as const,
  enrollments: (id: string) => ["course", id, "enrollments"] as const,
  gradebook: (id: string) => ["course", id, "gradebook"] as const,
  history: (id: string) => ["course", id, "history"] as const,
  report: (id: string) => ["course", id, "report"] as const,
  progress: (id: string, enrollmentId?: string) =>
    ["course", id, "progress", enrollmentId ?? "me"] as const,
  reportCard: (studentId: string) => ["report-card", studentId] as const,
  users: (params: string) => ["users", params] as const,
  allUsers: ["users"] as const,
};

export function useSettings() {
  const api = useApi();
  return useQuery({
    queryKey: keys.settings,
    queryFn: () => api.get<Settings>("/settings"),
    staleTime: 300_000,
  });
}

export function useTerms() {
  const api = useApi();
  return useQuery({ queryKey: keys.terms, queryFn: () => api.get<Term[]>("/terms") });
}

export function useSubjects() {
  const api = useApi();
  return useQuery({ queryKey: keys.subjects, queryFn: () => api.get<Subject[]>("/subjects") });
}

export function useDashboard() {
  const api = useApi();
  return useQuery({ queryKey: keys.dashboard, queryFn: () => api.get<Dashboard>("/dashboard") });
}

export function useCourses(termId?: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.courses(termId),
    queryFn: () => api.get<Course[]>(`/courses${termId ? `?termId=${termId}` : ""}`),
  });
}

export function useCourse(id: string) {
  const api = useApi();
  return useQuery({ queryKey: keys.course(id), queryFn: () => api.get<Course>(`/courses/${id}`) });
}

export function useCategories(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.categories(id),
    queryFn: () => api.get<Category[]>(`/courses/${id}/categories`),
  });
}

export function useActivities(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.activities(id),
    queryFn: () => api.get<Activity[]>(`/courses/${id}/activities`),
  });
}

export function useEnrollments(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.enrollments(id),
    queryFn: () => api.get<Enrollment[]>(`/courses/${id}/enrollments`),
  });
}

export function useGradebook(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.gradebook(id),
    queryFn: () => api.get<Gradebook>(`/courses/${id}/gradebook`),
  });
}

export function useHistory(id: string, enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: keys.history(id),
    queryFn: () => api.get<HistoryEntry[]>(`/courses/${id}/grade-history`),
    enabled,
  });
}

export function useReport(id: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.report(id),
    queryFn: () => api.get<CourseReport>(`/courses/${id}/report`),
  });
}

export function useProgress(id: string, enrollmentId?: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.progress(id, enrollmentId),
    queryFn: () =>
      api.get<Progress>(
        `/courses/${id}/progress${enrollmentId ? `?enrollmentId=${enrollmentId}` : ""}`,
      ),
  });
}

export function useReportCard(studentId: string) {
  const api = useApi();
  return useQuery({
    queryKey: keys.reportCard(studentId),
    queryFn: () => api.get<ReportCard>(`/students/${studentId}/report-card`),
  });
}

export function useUsers(params: URLSearchParams) {
  const api = useApi();
  const query = params.toString();
  return useQuery({
    queryKey: keys.users(query),
    queryFn: () => api.get<Page<User>>(`/users${query ? `?${query}` : ""}`),
    placeholderData: (previous) => previous,
  });
}
