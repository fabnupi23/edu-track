import { useMutation } from "@tanstack/react-query";
import { Link } from "react-router";
import { useApi } from "../../api/context";
import { useReport } from "../../api/queries";
import type { Course } from "../../api/types";
import { Histogram } from "../../components/charts";
import { Card, Empty, ErrorMessage, Spinner, StatTile } from "../../components/ui";
import { saveBlob } from "../../lib/download";
import { formatNumber, percent } from "../../lib/format";

export function ReportTab({ course }: { course: Course }) {
  const api = useApi();
  const report = useReport(course.id);
  const csv = useMutation({
    mutationFn: () => api.download(`/courses/${course.id}/gradebook.csv`),
    onSuccess: (blob) =>
      saveBlob(
        blob,
        `gradebook-${course.subject.code}-${course.section}-${course.term.name}.csv`.replace(
          /\s+/g,
          "-",
        ),
      ),
  });

  if (report.isPending) return <Spinner />;
  if (report.isError) return <ErrorMessage error={report.error} />;
  const r = report.data;

  return (
    <div className="stack">
      <div className="toolbar">
        <p className="muted small">
          Based on each student’s current grade (graded work only). Passing is{" "}
          {formatNumber(r.passingPercent)} %.
        </p>
        <button
          type="button"
          className="button"
          disabled={csv.isPending}
          onClick={() => csv.mutate()}
        >
          {csv.isPending ? "Preparing…" : "Download gradebook (CSV)"}
        </button>
      </div>
      {csv.isError ? <ErrorMessage error={csv.error} /> : null}

      <div className="tiles">
        <StatTile
          label="Students"
          value={r.students}
          hint={r.ungraded > 0 ? `${r.ungraded} without graded work` : undefined}
        />
        <StatTile
          label="Average"
          value={percent(r.summary.mean)}
          hint={`Median ${percent(r.summary.median)}`}
        />
        <StatTile label="Passing" value={r.passing} hint={`${r.failing} below passing`} />
        <StatTile
          label="Range"
          value={
            r.summary.count > 0 ? `${percent(r.summary.min)} – ${percent(r.summary.max)}` : "—"
          }
        />
      </div>

      <div className="grid-2">
        <Card>
          {r.summary.count === 0 ? (
            <Empty>No graded work yet.</Empty>
          ) : (
            <Histogram
              bins={r.distribution}
              threshold={r.passingPercent}
              title="Students by current grade (%)"
            />
          )}
        </Card>
        <Card title="At risk">
          {r.atRisk.length === 0 ? (
            <Empty>Nobody is below passing with enough graded work to tell.</Empty>
          ) : (
            <ul className="plain-list">
              {r.atRisk.map((s) => (
                <li key={s.enrollmentId}>
                  <Link to={`?tab=students&enrollment=${s.enrollmentId}`}>{s.name}</Link>{" "}
                  <span className="badge badge-critical">
                    <span aria-hidden="true">!</span> {percent(s.current)}
                  </span>{" "}
                  <span className="muted small">
                    on {formatNumber(s.gradedWeight)} % of the grade
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Activities">
        {r.activities.length === 0 ? (
          <Empty>No published activities.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Activity</th>
                <th scope="col" className="num">
                  Graded
                </th>
                <th scope="col" className="num">
                  Average
                </th>
                <th scope="col" className="num">
                  Median
                </th>
                <th scope="col" className="num">
                  Min – max
                </th>
                <th scope="col">Students see it</th>
              </tr>
            </thead>
            <tbody>
              {r.activities.map((a) => (
                <tr key={a.id}>
                  <th scope="row">
                    {a.title} <span className="muted small">/{formatNumber(a.maxPoints)}</span>
                  </th>
                  <td className="num">
                    {a.graded} / {r.students}
                  </td>
                  <td className="num">{percent(a.summary.mean)}</td>
                  <td className="num">{percent(a.summary.median)}</td>
                  <td className="num">
                    {a.summary.count > 0
                      ? `${percent(a.summary.min)} – ${percent(a.summary.max)}`
                      : "—"}
                  </td>
                  <td>{a.released ? "Yes" : "Not yet"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
