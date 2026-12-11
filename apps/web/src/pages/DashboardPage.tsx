import { Link } from "react-router";
import { useDashboard } from "../api/queries";
import type { AdminDashboard, StudentDashboard, TeacherDashboard } from "../api/types";
import { useMe } from "../auth/useAuth";
import { Meter, MeterList } from "../components/charts";
import {
  Card,
  Empty,
  ErrorMessage,
  PageHeader,
  PassBadge,
  Spinner,
  StatTile,
  TermBadge,
} from "../components/ui";
import { dateTime, formatNumber, percent, points, relativeDays, scale } from "../lib/format";

export function DashboardPage() {
  const me = useMe();
  const dashboard = useDashboard();
  if (dashboard.isPending) return <Spinner />;
  if (dashboard.isError) return <ErrorMessage error={dashboard.error} />;
  const firstName = me.name.split(" ")[0] ?? me.name;
  const data = dashboard.data;
  return (
    <>
      <PageHeader title={`Hello, ${firstName}`} subtitle={subtitleFor(data.role)} />
      {data.role === "ADMIN" ? <AdminView data={data} /> : null}
      {data.role === "TEACHER" ? <TeacherView data={data} /> : null}
      {data.role === "STUDENT" ? <StudentView data={data} /> : null}
    </>
  );
}

function subtitleFor(role: "ADMIN" | "TEACHER" | "STUDENT"): string {
  if (role === "ADMIN") return "Institution overview";
  if (role === "TEACHER") return "What needs your attention in your courses";
  return "Your progress this term";
}

function AdminView({ data }: { data: AdminDashboard }) {
  return (
    <div className="stack">
      <div className="tiles">
        <StatTile label="Active students" value={data.counts.students} />
        <StatTile label="Active teachers" value={data.counts.teachers} />
        <StatTile label="Courses in open terms" value={data.counts.openCourses} />
        <StatTile
          label="Accounts not activated"
          value={data.counts.pendingAccounts}
          hint={<Link to="/admin/users">Review</Link>}
        />
      </div>
      <div className="grid-2">
        <Card title="Enrollment in current and upcoming courses">
          {data.fill.length === 0 ? (
            <Empty>No courses in draft or open terms.</Empty>
          ) : (
            <MeterList
              title="Seats taken"
              rows={data.fill.map((c) => ({
                key: c.courseId,
                label: c.label,
                value: c.enrolled,
                max: c.capacity,
                display: `${c.enrolled} / ${c.capacity}`,
                hint: c.term,
              }))}
            />
          )}
        </Card>
        <Card
          title={data.passRates ? `Pass rate by subject, ${data.passRates.term}` : "Pass rates"}
        >
          {!data.passRates || data.passRates.subjects.length === 0 ? (
            <Empty>No closed term yet.</Empty>
          ) : (
            <MeterList
              title="Students who passed"
              rows={data.passRates.subjects.map((s) => ({
                key: s.code,
                label: `${s.code} ${s.name}`,
                value: s.passed,
                max: s.total,
                display: `${formatNumber((100 * s.passed) / s.total)} %`,
                hint: `${s.passed} of ${s.total} students`,
              }))}
            />
          )}
        </Card>
      </div>
      <Card title="Terms" actions={<Link to="/admin/terms">Manage terms</Link>}>
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Term</th>
              <th scope="col">Status</th>
              <th scope="col" className="num">
                Courses
              </th>
              <th scope="col" className="num">
                Enrollments
              </th>
            </tr>
          </thead>
          <tbody>
            {data.terms.map((t) => (
              <tr key={t.id}>
                <td>{t.name}</td>
                <td>
                  <TermBadge status={t.status} />
                </td>
                <td className="num">{t.courses}</td>
                <td className="num">{t.enrollments}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

function TeacherView({ data }: { data: TeacherDashboard }) {
  return (
    <div className="stack">
      {data.courses.length === 0 ? (
        <Empty>You are not teaching any course in an open or upcoming term.</Empty>
      ) : (
        <div className="course-cards">
          {data.courses.map((c) => (
            <Link key={c.courseId} to={`/courses/${c.courseId}`} className="course-card">
              <span className="course-card-title">{c.label}</span>
              <span className="muted small">
                {c.term} · <TermBadge status={c.termStatus} />
              </span>
              <dl className="facts">
                <div>
                  <dt>Students</dt>
                  <dd>{c.students}</dd>
                </div>
                <div>
                  <dt>Average</dt>
                  <dd>{percent(c.average)}</dd>
                </div>
                <div>
                  <dt>To grade</dt>
                  <dd className={c.ungraded > 0 ? "attention" : undefined}>{c.ungraded}</dd>
                </div>
              </dl>
            </Link>
          ))}
        </div>
      )}
      <div className="grid-2">
        <Card title="Students at risk">
          {data.atRisk.length === 0 ? (
            <Empty>Nobody is below the passing grade with enough work graded.</Empty>
          ) : (
            <ul className="list">
              {data.atRisk.map((r) => (
                <li key={r.enrollmentId}>
                  <Link to={`/courses/${r.courseId}?tab=gradebook`}>{r.name}</Link>
                  <span className="muted small">{r.label}</span>
                  <span className="list-end">
                    <span className="badge badge-critical">
                      <span aria-hidden="true">!</span> {percent(r.current)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Due in the next two weeks">
          <DueList items={data.upcoming} />
        </Card>
      </div>
    </div>
  );
}

function StudentView({ data }: { data: StudentDashboard }) {
  const current = data.courses.filter((c) => c.termStatus !== "CLOSED");
  return (
    <div className="stack">
      {current.length === 0 ? (
        <Empty>You are not enrolled in any course this term.</Empty>
      ) : (
        <div className="course-cards">
          {current.map((c) => (
            <Link key={c.courseId} to={`/courses/${c.courseId}`} className="course-card">
              <span className="course-card-title">{c.label}</span>
              <span className="muted small">{c.term}</span>
              <div className="course-card-grade">
                <span className="big-number">{c.current ? scale(c.current.scale) : "—"}</span>
                <span className="muted small">
                  {c.current ? percent(c.current.percent) : "No released grades yet"}
                </span>
                {c.current ? <PassBadge passed={c.current.passed} /> : null}
              </div>
              <div className="completion">
                <Meter
                  value={c.completion.graded}
                  max={Math.max(1, c.completion.total)}
                  label={`${c.completion.graded} of ${c.completion.total} graded activities`}
                />
                <span className="muted small">
                  {c.completion.graded} of {c.completion.total} graded
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
      <div className="grid-2">
        <Card title="Due in the next two weeks">
          <DueList items={data.upcoming} />
        </Card>
        <Card title="Recently released grades">
          {data.recent.length === 0 ? (
            <Empty>No grades released yet.</Empty>
          ) : (
            <ul className="list">
              {data.recent.map((r) => (
                <li key={r.activityId}>
                  <Link to={`/courses/${r.courseId}`}>{r.title}</Link>
                  <span className="muted small">{r.label}</span>
                  <span className="list-end num">{points(r.points, r.maxPoints, r.excused)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function DueList({
  items,
}: {
  items: { courseId: string; activityId: string; title: string; label: string; dueAt: string }[];
}) {
  if (items.length === 0) return <Empty>Nothing due in the next two weeks.</Empty>;
  return (
    <ul className="list">
      {items.map((u) => (
        <li key={u.activityId}>
          <Link to={`/courses/${u.courseId}`}>{u.title}</Link>
          <span className="muted small">{u.label}</span>
          <span className="list-end small">
            <time dateTime={u.dueAt} title={dateTime(u.dueAt)}>
              {relativeDays(u.dueAt)}
            </time>
          </span>
        </li>
      ))}
    </ul>
  );
}
