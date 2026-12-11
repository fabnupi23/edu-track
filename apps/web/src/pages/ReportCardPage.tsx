import { useParams } from "react-router";
import { useReportCard } from "../api/queries";
import { useMe } from "../auth/useAuth";
import { Empty, ErrorMessage, PageHeader, PassBadge, Spinner, TermBadge } from "../components/ui";
import { calendarDate, formatNumber, percent, scale } from "../lib/format";

/** Printable report card: one table per term, final grades for closed terms, current otherwise. */
export function ReportCardPage() {
  const me = useMe();
  const { studentId } = useParams();
  const card = useReportCard(studentId ?? me.id);

  if (card.isPending) return <Spinner />;
  if (card.isError) return <ErrorMessage error={card.error} />;
  const c = card.data;

  return (
    <article className="report-card">
      <PageHeader
        title="Report card"
        subtitle={
          <>
            {c.institution} · {c.student.name}
            {c.student.studentCode ? ` (${c.student.studentCode})` : ""}
          </>
        }
        actions={
          <button type="button" className="button no-print" onClick={() => window.print()}>
            Print
          </button>
        }
      />
      <p className="muted small">
        Grades on a 0–{formatNumber(c.scale.max)} scale; passing is{" "}
        {formatNumber(c.scale.passingPercent)} %. Open terms show the current grade from released
        work and may still change.
      </p>
      {c.terms.length === 0 ? <Empty>No enrollments yet.</Empty> : null}
      {c.terms.map((t) => (
        <section key={t.term.id} className="card report-term">
          <h2>
            {t.term.name} <TermBadge status={t.term.status} />{" "}
            <span className="muted small">
              {calendarDate(t.term.startsOn)} – {calendarDate(t.term.endsOn)}
            </span>
          </h2>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Course</th>
                <th scope="col">Teacher</th>
                <th scope="col" className="num">
                  Credits
                </th>
                <th scope="col" className="num">
                  Grade
                </th>
                <th scope="col" className="num">
                  %
                </th>
                <th scope="col">Result</th>
              </tr>
            </thead>
            <tbody>
              {t.courses.map((course) => (
                <tr key={course.courseId}>
                  <th scope="row">
                    {course.subject.code}-{course.section} {course.subject.name}
                    {course.status === "WITHDRAWN" ? (
                      <span className="badge">Withdrawn</span>
                    ) : null}
                  </th>
                  <td>{course.teacher}</td>
                  <td className="num">{course.subject.credits}</td>
                  <td className="num">{scale(course.grade?.scale)}</td>
                  <td className="num">{percent(course.grade?.percent)}</td>
                  <td>
                    {course.grade ? (
                      <>
                        <PassBadge passed={course.grade.passed} />
                        {!course.final ? <span className="muted small"> in progress</span> : null}
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={2}>
                  Credits earned {t.summary.creditsEarned} of {t.summary.creditsAttempted}
                </th>
                <td />
                <td className="num" colSpan={2}>
                  {t.summary.weightedAverage === null
                    ? "—"
                    : `Average ${scale(t.summary.weightedAverage)}`}
                </td>
                <td />
              </tr>
            </tfoot>
          </table>
        </section>
      ))}
    </article>
  );
}
