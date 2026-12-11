import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router";
import { type ApiClient, api } from "./api/client";
import { ApiContext } from "./api/context";
import type { Role } from "./api/types";
import { AuthProvider } from "./auth/AuthContext";
import { useAuth } from "./auth/useAuth";
import { Layout } from "./components/Layout";
import { Spinner } from "./components/ui";
import { AccountPage } from "./pages/AccountPage";
import { ActivatePage, LoginPage } from "./pages/AuthPages";
import { CoursePage } from "./pages/CoursePage";
import { CoursesPage } from "./pages/CoursesPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ReportCardPage } from "./pages/ReportCardPage";
import { SettingsPage } from "./pages/admin/SettingsPage";
import { SubjectsPage } from "./pages/admin/SubjectsPage";
import { TermsPage } from "./pages/admin/TermsPage";
import { UsersPage } from "./pages/admin/UsersPage";

export function App({
  queryClient,
  client = api,
}: {
  queryClient: QueryClient;
  client?: ApiClient;
}) {
  return (
    <QueryClientProvider client={queryClient}>
      <ApiContext.Provider value={client}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/activate" element={<ActivatePage />} />
            <Route path="/" element={<SignedIn>{<DashboardPage />}</SignedIn>} />
            <Route path="/courses" element={<SignedIn>{<CoursesPage />}</SignedIn>} />
            <Route path="/courses/:courseId" element={<SignedIn>{<CoursePage />}</SignedIn>} />
            <Route path="/account" element={<SignedIn>{<AccountPage />}</SignedIn>} />
            <Route
              path="/report-card"
              element={<SignedIn roles={["STUDENT"]}>{<ReportCardPage />}</SignedIn>}
            />
            <Route
              path="/students/:studentId/report-card"
              element={<SignedIn roles={["ADMIN"]}>{<ReportCardPage />}</SignedIn>}
            />
            <Route
              path="/admin/users"
              element={<SignedIn roles={["ADMIN"]}>{<UsersPage />}</SignedIn>}
            />
            <Route
              path="/admin/terms"
              element={<SignedIn roles={["ADMIN"]}>{<TermsPage />}</SignedIn>}
            />
            <Route
              path="/admin/subjects"
              element={<SignedIn roles={["ADMIN"]}>{<SubjectsPage />}</SignedIn>}
            />
            <Route
              path="/admin/settings"
              element={<SignedIn roles={["ADMIN"]}>{<SettingsPage />}</SignedIn>}
            />
            <Route path="*" element={<SignedIn>{<NotFound />}</SignedIn>} />
          </Routes>
        </AuthProvider>
      </ApiContext.Provider>
    </QueryClientProvider>
  );
}

/**
 * Renders its children inside the app layout, or sends the visitor to sign in. The role check is
 * for navigation only: the API enforces every permission on its own.
 */
function SignedIn({ children, roles }: { children: ReactNode; roles?: Role[] }) {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === "loading") return <Spinner label="Restoring your session…" />;
  if (state.status === "signed-out") {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={location.pathname === "/" ? "/login" : `/login?next=${next}`} replace />;
  }
  return <Layout>{roles && !roles.includes(state.user.role) ? <NotFound /> : children}</Layout>;
}

function NotFound() {
  return (
    <div className="empty-page">
      <h1>Page not found</h1>
      <p>
        <Link to="/">Back to the dashboard</Link>
      </p>
    </div>
  );
}
