import { useParams, useSearchParams } from "react-router";
import { useCourse } from "../api/queries";
import { useMe } from "../auth/useAuth";
import { ErrorMessage, PageHeader, Spinner, Tabs, TermBadge } from "../components/ui";
import { ActivitiesTab } from "./course/ActivitiesTab";
import { GradebookTab } from "./course/GradebookTab";
import { HistoryTab } from "./course/HistoryTab";
import { ProgressView } from "./course/ProgressView";
import { ReportTab } from "./course/ReportTab";
import { RosterTab } from "./course/RosterTab";
import { SchemeTab } from "./course/SchemeTab";

const STAFF_TABS = [
  { id: "gradebook", label: "Gradebook" },
  { id: "activities", label: "Activities" },
  { id: "scheme", label: "Grading scheme" },
  { id: "students", label: "Students" },
  { id: "report", label: "Report" },
  { id: "history", label: "Change history" },
];

export function CoursePage() {
  const { courseId = "" } = useParams();
  const me = useMe();
  const course = useCourse(courseId);
  const [params, setParams] = useSearchParams();

  if (course.isPending) return <Spinner />;
  if (course.isError) return <ErrorMessage error={course.error} />;
  const c = course.data;
  const header = (
    <PageHeader
      title={`${c.subject.code}-${c.section} ${c.subject.name}`}
      subtitle={
        <>
          {c.term.name} <TermBadge status={c.term.status} /> · {c.teacher.name} ·{" "}
          {c.subject.credits} credits
        </>
      }
    />
  );

  if (me.role === "STUDENT") {
    return (
      <>
        {header}
        <ProgressView courseId={courseId} />
      </>
    );
  }

  const requested = params.get("tab");
  const active = STAFF_TABS.some((t) => t.id === requested) ? (requested as string) : "gradebook";
  const enrollmentId = params.get("enrollment") ?? undefined;
  const readOnly = c.term.status === "CLOSED";

  return (
    <>
      {header}
      <Tabs tabs={STAFF_TABS} active={active} onChange={(id) => setParams({ tab: id })} />
      <div
        role="tabpanel"
        id={`panel-${active}`}
        aria-labelledby={`tab-${active}`}
        className="tab-panel"
      >
        {active === "gradebook" ? <GradebookTab courseId={courseId} /> : null}
        {active === "activities" ? <ActivitiesTab courseId={courseId} readOnly={readOnly} /> : null}
        {active === "scheme" ? <SchemeTab courseId={courseId} readOnly={readOnly} /> : null}
        {active === "students" ? (
          enrollmentId ? (
            <ProgressView courseId={courseId} enrollmentId={enrollmentId} staff />
          ) : (
            <RosterTab course={c} canManage={me.role === "ADMIN" && !readOnly} />
          )
        ) : null}
        {active === "report" ? <ReportTab course={c} /> : null}
        {active === "history" ? <HistoryTab courseId={courseId} /> : null}
      </div>
    </>
  );
}
