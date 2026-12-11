import { useHistory } from "../../api/queries";
import { Empty, ErrorMessage, Spinner } from "../../components/ui";
import { dateTime, formatNumber } from "../../lib/format";

const value = (points: number | null, excused: boolean | null) =>
  excused ? "EX" : points === null ? "—" : formatNumber(points);

/** The append-only audit trail of grade changes (newest first). */
export function HistoryTab({ courseId }: { courseId: string }) {
  const history = useHistory(courseId, true);
  if (history.isPending) return <Spinner />;
  if (history.isError) return <ErrorMessage error={history.error} />;
  if (history.data.length === 0) return <Empty>No grades have been entered yet.</Empty>;

  return (
    <table className="table">
      <thead>
        <tr>
          <th scope="col">When</th>
          <th scope="col">Student</th>
          <th scope="col">Activity</th>
          <th scope="col">Change</th>
          <th scope="col">By</th>
          <th scope="col">Reason</th>
        </tr>
      </thead>
      <tbody>
        {history.data.map((h) => (
          <tr key={h.id}>
            <td>{dateTime(h.changedAt)}</td>
            <td>{h.studentName}</td>
            <td>{h.activityTitle}</td>
            <td className="num">
              {h.oldExcused === null ? "new" : value(h.oldPoints, h.oldExcused)} →{" "}
              {value(h.newPoints, h.newExcused)}
            </td>
            <td>{h.changedBy.name}</td>
            <td>{h.reason ?? <span className="muted">—</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
