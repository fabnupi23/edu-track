import { Link } from "react-router";
import { useProgress } from "../../api/queries";
import type { GradeValue, Progress } from "../../api/types";
import { Meter } from "../../components/charts";
import { Card, Empty, ErrorMessage, PassBadge, Spinner, StatTile } from "../../components/ui";
import { dateTime, formatNumber, percent, points, scale } from "../../lib/format";

/**
 * One student's standing in a course, computed from released grades only. Staff open it from the
 * roster (?enrollment=) and see exactly what the student sees; the gradebook has the full picture.
 */
export function ProgressView({
  courseId,
  enrollmentId,
  staff = false,
}: {
  courseId: string;
  enrollmentId?: string;
  staff?: boolean;
}) {
  const progress = useProgress(courseId, enrollmentId);
  if (progress.isPending) return <Spinner />;
  if (progress.isError) return <ErrorMessage error={progress.error} />;
  return <ProgressBody progress={progress.data} staff={staff} />;
}

function GradeTile({
  label,
  grade,
  hint,
}: {
  label: string;
  grade: GradeValue | null;
  hint: string;
}) {
  return (
    <StatTile
      label={label}
      value={
        grade ? (
          <>
            {scale(grade.scale)} <span className="muted small">({percent(grade.percent)})</span>
          </>
        ) : (
          "—"
        )
      }
      hint={grade ? <PassBadge passed={grade.passed} /> : hint}
    />
  );
}

function ProgressBody({ progress: p, staff }: { progress: Progress; staff: boolean }) {
  const categoryName = new Map(p.categories.map((c) => [c.id, c.name]));
  return (
    <div className="stack">
      {staff ? (
        <div className="toolbar">
          <h2>
            {p.student.name} <span className="muted small">{p.student.studentCode}</span>
          </h2>
          <Link to="?tab=students">Back to students</Link>
        </div>
      ) : null}
      {staff ? (
        <p className="muted small">
          This is what the student sees: only grades you have released count here.
        </p>
      ) : null}
      {p.enrollment.status === "WITHDRAWN" ? (
        <p className="badge">Withdrawn from this course</p>
      ) : null}

      <div className="tiles">
        <GradeTile label="Current grade" grade={p.current} hint="No graded work yet" />
        <GradeTile label="Final grade" grade={p.final} hint="Recorded when the term closes" />
        <StatTile
          label="Graded"
          value={`${p.completion.graded} / ${p.completion.total}`}
          hint="activities"
        />
      </div>

      <Card title="By category">
        {p.categories.length === 0 ? (
          <Empty>No grading scheme yet.</Empty>
        ) : (
          <ul className="meter-list">
            {p.categories.map((c) => (
              <li key={c.id} className="meter-row">
                <span className="meter-label">
                  {c.name} <span className="muted small">({formatNumber(c.weight)} %)</span>
                </span>
                {c.percent === null ? (
                  <span className="meter-empty muted small">Nothing graded</span>
                ) : (
                  <Meter value={c.percent} max={100} label={`${c.name}: ${percent(c.percent)}`} />
                )}
                <span className="meter-value">{percent(c.percent)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Activities">
        {p.activities.length === 0 ? (
          <Empty>No activities yet.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Activity</th>
                <th scope="col">Category</th>
                <th scope="col">Due</th>
                <th scope="col" className="num">
                  Score
                </th>
                <th scope="col">Feedback</th>
              </tr>
            </thead>
            <tbody>
              {p.activities.map((a) => (
                <tr key={a.id}>
                  <th scope="row">{a.title}</th>
                  <td>{categoryName.get(a.categoryId)}</td>
                  <td>{dateTime(a.dueAt)}</td>
                  <td className="num">
                    {a.released ? (
                      points(a.points, a.maxPoints, a.excused)
                    ) : (
                      <span className="muted">Not released</span>
                    )}
                  </td>
                  <td>{a.feedback ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
