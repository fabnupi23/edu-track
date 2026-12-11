import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type KeyboardEvent, useMemo, useState } from "react";
import { Link } from "react-router";
import { ApiError } from "../../api/client";
import { useApi } from "../../api/context";
import { keys, useGradebook } from "../../api/queries";
import type { Activity, Cell, CellChange, Gradebook, VersionConflict } from "../../api/types";
import { Empty, ErrorMessage, Field, Notice, Spinner } from "../../components/ui";
import { formatNumber, percent } from "../../lib/format";
import { parseCell } from "../../lib/inputs";

const cellKey = (activityId: string, enrollmentId: string) => `${activityId}:${enrollmentId}`;

/** What the teacher typed, and the version of the cell when they started editing it. */
interface Draft {
  text: string;
  baseVersion: number;
}

const display = (cell: Cell | undefined) =>
  !cell ? "" : cell.excused ? "EX" : cell.points === null ? "" : formatNumber(cell.points);

export function GradebookTab({ courseId }: { courseId: string }) {
  const book = useGradebook(courseId);
  if (book.isPending) return <Spinner label="Loading the gradebook…" />;
  if (book.isError) return <ErrorMessage error={book.error} />;
  return <GradebookGrid courseId={courseId} book={book.data} />;
}

function GradebookGrid({ courseId, book }: { courseId: string; book: Gradebook }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Map<string, Draft>>(new Map());
  const [conflicts, setConflicts] = useState<Map<string, VersionConflict>>(new Map());
  const [reason, setReason] = useState("");
  const [saved, setSaved] = useState<number | null>(null);

  const cells = useMemo(
    () => new Map(book.cells.map((c) => [cellKey(c.activityId, c.enrollmentId), c])),
    [book.cells],
  );
  const activities = new Map(book.activities.map((a) => [a.id, a]));
  const editable = book.termStatus === "OPEN";

  // Effective changes: drafts that parse and differ from the stored cell.
  const changes: (CellChange & { released: boolean })[] = [];
  let invalid = 0;
  for (const [key, draft] of drafts) {
    const [activityId = "", enrollmentId = ""] = key.split(":");
    const activity = activities.get(activityId);
    if (!activity) continue;
    const parsed = parseCell(draft.text, activity.maxPoints);
    if (!parsed.ok) {
      invalid += 1;
      continue;
    }
    const current = cells.get(key);
    if (
      (current?.points ?? null) === parsed.points &&
      (current?.excused ?? false) === parsed.excused
    )
      continue;
    changes.push({
      activityId,
      enrollmentId,
      points: parsed.points,
      excused: parsed.excused,
      // The grid edits scores only; keep whatever feedback the cell already has.
      feedback: current?.feedback ?? null,
      version: draft.baseVersion,
      released: activity.gradesReleasedAt !== null,
    });
  }
  const needsReason = changes.some((c) => c.released);
  const canSave =
    changes.length > 0 &&
    invalid === 0 &&
    conflicts.size === 0 &&
    (!needsReason || reason.trim() !== "");

  const save = useMutation({
    mutationFn: () =>
      api.put<{ saved: Cell[] }>(`/courses/${courseId}/gradebook`, {
        changes: changes.map(({ released: _released, ...change }) => change),
        ...(needsReason ? { reason: reason.trim() } : {}),
      }),
    onSuccess: (result) => {
      setDrafts(new Map());
      setReason("");
      setSaved(result.saved.length);
      for (const key of [
        keys.gradebook(courseId),
        keys.report(courseId),
        keys.history(courseId),
        keys.dashboard,
      ]) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    },
    onError: (error) => {
      setSaved(null);
      if (error instanceof ApiError && error.code === "version_conflict") {
        const list = (error.data as { conflicts?: VersionConflict[] } | undefined)?.conflicts ?? [];
        setConflicts(new Map(list.map((c) => [cellKey(c.activityId, c.enrollmentId), c])));
        void queryClient.invalidateQueries({ queryKey: keys.gradebook(courseId) });
      }
    },
  });

  const edit = (key: string, text: string) => {
    setSaved(null);
    setDrafts((previous) => {
      const next = new Map(previous);
      const baseVersion = previous.get(key)?.baseVersion ?? cells.get(key)?.version ?? 0;
      next.set(key, { text, baseVersion });
      return next;
    });
  };

  const resolve = (key: string, keepMine: boolean) => {
    const conflict = conflicts.get(key);
    setDrafts((previous) => {
      const next = new Map(previous);
      const draft = next.get(key);
      if (keepMine && draft)
        next.set(key, { ...draft, baseVersion: conflict?.current?.version ?? 0 });
      else next.delete(key);
      return next;
    });
    setConflicts((previous) => {
      const next = new Map(previous);
      next.delete(key);
      return next;
    });
  };

  const onKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
    row: number,
    column: number,
    key: string,
  ) => {
    if (event.key === "Enter") {
      event.preventDefault();
      document.getElementById(`cell-${row + (event.shiftKey ? -1 : 1)}-${column}`)?.focus();
    } else if (event.key === "Escape") {
      setDrafts((previous) => {
        const next = new Map(previous);
        next.delete(key);
        return next;
      });
    }
  };

  if (book.activities.length === 0) {
    return <Empty>Publish an activity to start grading (Activities tab).</Empty>;
  }
  if (book.students.length === 0) {
    return <Empty>No students are enrolled yet.</Empty>;
  }

  const studentName = (enrollmentId: string) =>
    book.students.find((s) => s.enrollmentId === enrollmentId)?.student.name ?? "";

  return (
    <div className="stack">
      {!editable ? (
        <Notice tone="info">
          {book.termStatus === "CLOSED"
            ? "This term is closed: grades are final and read-only."
            : "Grades can be entered once the term is open."}
        </Notice>
      ) : (
        <p className="muted small">
          Type a score, <kbd>EX</kbd> to excuse, or clear the cell. <kbd>Enter</kbd> moves down,{" "}
          <kbd>Esc</kbd> undoes the cell. Nothing is saved until you press Save.
        </p>
      )}

      {conflicts.size > 0 ? (
        <div className="alert alert-warning" role="alert">
          <strong>
            Someone else changed {conflicts.size === 1 ? "a grade" : `${conflicts.size} grades`}{" "}
            while you were editing.
          </strong>{" "}
          Nothing was saved. Decide for each one:
          <ul className="conflicts">
            {[...conflicts.entries()].map(([key, c]) => {
              const activity = activities.get(c.activityId);
              return (
                <li key={key}>
                  {studentName(c.enrollmentId)} · {activity?.title}: now{" "}
                  <strong>{display(c.current ?? undefined) || "empty"}</strong>, yours{" "}
                  <strong>{drafts.get(key)?.text || "empty"}</strong>
                  <button type="button" className="button small" onClick={() => resolve(key, true)}>
                    Keep mine
                  </button>
                  <button
                    type="button"
                    className="button small ghost"
                    onClick={() => resolve(key, false)}
                  >
                    Use theirs
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {save.isError &&
      !(save.error instanceof ApiError && save.error.code === "version_conflict") ? (
        <ErrorMessage error={save.error} />
      ) : null}
      {saved !== null ? (
        <Notice tone="success">Saved {saved === 1 ? "1 grade" : `${saved} grades`}.</Notice>
      ) : null}

      <div className="gradebook-scroll">
        <table className="table gradebook">
          <thead>
            <tr>
              <th scope="col" className="sticky-col">
                Student
              </th>
              {book.activities.map((a) => (
                <ActivityHeader
                  key={a.id}
                  activity={a}
                  category={book.categories.find((c) => c.id === a.categoryId)?.name}
                />
              ))}
              <th scope="col" className="num">
                Current
              </th>
              <th scope="col" className="num">
                <abbr title="If missing work scored zero">Projected</abbr>
              </th>
            </tr>
          </thead>
          <tbody>
            {book.students.map((s, row) => {
              const withdrawn = s.status === "WITHDRAWN";
              return (
                <tr key={s.enrollmentId} className={withdrawn ? "withdrawn" : undefined}>
                  <th scope="row" className="sticky-col">
                    <Link to={`?tab=students&enrollment=${s.enrollmentId}`}>{s.student.name}</Link>
                    <span className="muted small"> {s.student.studentCode}</span>
                    {withdrawn ? <span className="badge">Withdrawn</span> : null}
                  </th>
                  {book.activities.map((a, column) => {
                    const key = cellKey(a.id, s.enrollmentId);
                    const draft = drafts.get(key);
                    const parsed = draft ? parseCell(draft.text, a.maxPoints) : null;
                    const stored = cells.get(key);
                    const dirty = draft !== undefined && draft.text !== display(stored);
                    const classes = [
                      "grade-input",
                      dirty ? "dirty" : "",
                      parsed && !parsed.ok ? "invalid" : "",
                      conflicts.has(key) ? "conflict" : "",
                    ].join(" ");
                    return (
                      <td key={a.id} className="grade-cell">
                        <input
                          id={`cell-${row}-${column}`}
                          className={classes}
                          inputMode="decimal"
                          autoComplete="off"
                          aria-label={`${s.student.name}, ${a.title} (out of ${formatNumber(a.maxPoints)})`}
                          aria-invalid={parsed && !parsed.ok ? true : undefined}
                          title={
                            parsed && !parsed.ok ? parsed.error : (stored?.feedback ?? undefined)
                          }
                          value={draft?.text ?? display(stored)}
                          disabled={!editable || withdrawn}
                          onChange={(e) => edit(key, e.target.value)}
                          onKeyDown={(e) => onKeyDown(e, row, column, key)}
                        />
                      </td>
                    );
                  })}
                  <td className="num">
                    {percent(s.current)}
                    {s.passing === false ? (
                      <span className="flag" title="Below the passing grade">
                        <span aria-hidden="true"> !</span>
                        <span className="visually-hidden"> (below passing)</span>
                      </span>
                    ) : null}
                  </td>
                  <td className="num muted">{percent(s.projected)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editable ? (
        <div className="save-bar">
          {needsReason ? (
            <Field
              label="Reason for changing released grades"
              hint="Students can already see these grades; the reason is kept in the change history."
            >
              {(props) => (
                <input
                  {...props}
                  maxLength={300}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
          ) : null}
          <span className="muted small" role="status">
            {invalid > 0
              ? `${invalid} ${invalid === 1 ? "cell needs" : "cells need"} fixing`
              : changes.length === 0
                ? "No unsaved changes"
                : `${changes.length} unsaved ${changes.length === 1 ? "change" : "changes"}`}
          </span>
          <button
            type="button"
            className="button ghost"
            disabled={drafts.size === 0}
            onClick={() => {
              setDrafts(new Map());
              setConflicts(new Map());
            }}
          >
            Discard
          </button>
          <button
            type="button"
            className="button primary"
            disabled={!canSave || save.isPending}
            onClick={() => save.mutate()}
          >
            {save.isPending ? "Saving…" : changes.length > 0 ? `Save ${changes.length}` : "Save"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ActivityHeader({
  activity,
  category,
}: {
  activity: Activity;
  category: string | undefined;
}) {
  return (
    <th scope="col" className="activity-col">
      <span className="activity-title">{activity.title}</span>
      <span className="muted small">
        /{formatNumber(activity.maxPoints)} · {category}
      </span>
      {activity.gradesReleasedAt ? (
        <span className="badge badge-released">Released</span>
      ) : (
        <span className="badge">Hidden from students</span>
      )}
    </th>
  );
}
