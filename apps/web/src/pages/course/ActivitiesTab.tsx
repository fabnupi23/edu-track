import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useApi } from "../../api/context";
import { keys, useActivities, useCategories } from "../../api/queries";
import type { Activity, Category } from "../../api/types";
import { Card, Empty, ErrorMessage, Field, Spinner } from "../../components/ui";
import { dateTime, formatNumber } from "../../lib/format";
import { toLocalInput } from "../../lib/inputs";

export function ActivitiesTab({ courseId, readOnly }: { courseId: string; readOnly: boolean }) {
  const activities = useActivities(courseId);
  const categories = useCategories(courseId);
  const [editing, setEditing] = useState<Activity | "new" | null>(null);

  if (activities.isPending || categories.isPending) return <Spinner />;
  if (activities.isError) return <ErrorMessage error={activities.error} />;
  if (categories.isError) return <ErrorMessage error={categories.error} />;

  return (
    <div className="stack">
      {!readOnly && editing === null ? (
        categories.data.length === 0 ? (
          <Empty>Define the grading scheme first: every activity belongs to a category.</Empty>
        ) : (
          <div>
            <button type="button" className="button primary" onClick={() => setEditing("new")}>
              New activity
            </button>
          </div>
        )
      ) : null}
      {editing !== null ? (
        <ActivityForm
          courseId={courseId}
          categories={categories.data}
          activity={editing === "new" ? null : editing}
          onDone={() => setEditing(null)}
        />
      ) : null}
      {activities.data.length === 0 ? (
        <Empty>No activities yet.</Empty>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Activity</th>
              <th scope="col">Category</th>
              <th scope="col">Due</th>
              <th scope="col" className="num">
                Points
              </th>
              <th scope="col" className="num">
                Graded
              </th>
              <th scope="col">Status</th>
              {!readOnly ? <th scope="col">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {activities.data.map((a) => (
              <ActivityRow
                key={a.id}
                courseId={courseId}
                activity={a}
                category={categories.data.find((c) => c.id === a.categoryId)?.name ?? ""}
                readOnly={readOnly}
                onEdit={() => setEditing(a)}
              />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function ActivityRow({
  courseId,
  activity: a,
  category,
  readOnly,
  onEdit,
}: {
  courseId: string;
  activity: Activity;
  category: string;
  readOnly: boolean;
  onEdit: () => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const action = useMutation({
    mutationFn: (kind: "publish" | "unpublish" | "release" | "delete") =>
      kind === "delete"
        ? api.delete(`/courses/${courseId}/activities/${a.id}`)
        : api.post(`/courses/${courseId}/activities/${a.id}/${kind}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.courseData(courseId) });
      void queryClient.invalidateQueries({ queryKey: keys.dashboard });
    },
  });
  const graded = a.gradedCount ?? 0;
  const status =
    a.status === "DRAFT"
      ? "Draft"
      : a.gradesReleasedAt
        ? "Grades released"
        : "Published, grades hidden";

  return (
    <>
      <tr>
        <th scope="row">{a.title}</th>
        <td>{category}</td>
        <td>{dateTime(a.dueAt)}</td>
        <td className="num">{formatNumber(a.maxPoints)}</td>
        <td className="num">{graded}</td>
        <td>
          <span className={`badge${a.gradesReleasedAt ? " badge-released" : ""}`}>{status}</span>
        </td>
        {!readOnly ? (
          <td className="actions">
            <button type="button" className="button small ghost" onClick={onEdit}>
              Edit
            </button>
            {a.status === "DRAFT" ? (
              <>
                <button
                  type="button"
                  className="button small"
                  disabled={action.isPending}
                  onClick={() => action.mutate("publish")}
                >
                  Publish
                </button>
                <button
                  type="button"
                  className="button small danger"
                  disabled={action.isPending}
                  onClick={() => {
                    if (window.confirm(`Delete “${a.title}”?`)) action.mutate("delete");
                  }}
                >
                  Delete
                </button>
              </>
            ) : (
              <>
                {!a.gradesReleasedAt ? (
                  <button
                    type="button"
                    className="button small"
                    disabled={action.isPending}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Release the grades of “${a.title}” to students? This cannot be undone.`,
                        )
                      )
                        action.mutate("release");
                    }}
                  >
                    Release grades
                  </button>
                ) : null}
                {graded === 0 ? (
                  <button
                    type="button"
                    className="button small ghost"
                    disabled={action.isPending}
                    onClick={() => action.mutate("unpublish")}
                  >
                    Unpublish
                  </button>
                ) : null}
              </>
            )}
          </td>
        ) : null}
      </tr>
      {action.isError ? (
        <tr>
          <td colSpan={7}>
            <ErrorMessage error={action.error} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function ActivityForm({
  courseId,
  categories,
  activity,
  onDone,
}: {
  courseId: string;
  categories: Category[];
  activity: Activity | null;
  onDone: () => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    title: activity?.title ?? "",
    categoryId: activity?.categoryId ?? categories[0]?.id ?? "",
    maxPoints: activity ? String(activity.maxPoints) : "10",
    dueAt: toLocalInput(activity?.dueAt ?? null),
    description: activity?.description ?? "",
  });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        title: form.title,
        categoryId: form.categoryId,
        maxPoints: Number(form.maxPoints),
        dueAt: form.dueAt ? new Date(form.dueAt).toISOString() : null,
        description: form.description.trim() || null,
      };
      return activity
        ? api.patch<Activity>(`/courses/${courseId}/activities/${activity.id}`, body)
        : api.post<Activity>(`/courses/${courseId}/activities`, body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.courseData(courseId) });
      onDone();
    },
  });
  const set = (field: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [field]: e.target.value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Card title={activity ? `Edit “${activity.title}”` : "New activity"}>
      <form className="form-grid" onSubmit={submit}>
        <Field label="Title">
          {(p) => (
            <input {...p} required maxLength={120} value={form.title} onChange={set("title")} />
          )}
        </Field>
        <Field label="Category">
          {(p) => (
            <select {...p} value={form.categoryId} onChange={set("categoryId")}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({formatNumber(c.weight)} %)
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Maximum points">
          {(p) => (
            <input
              {...p}
              type="number"
              required
              min={0.01}
              max={10000}
              step={0.01}
              value={form.maxPoints}
              onChange={set("maxPoints")}
            />
          )}
        </Field>
        <Field label="Due" hint="Optional, in your local time.">
          {(p) => <input {...p} type="datetime-local" value={form.dueAt} onChange={set("dueAt")} />}
        </Field>
        <Field label="Description">
          {(p) => (
            <textarea
              {...p}
              rows={3}
              maxLength={2000}
              value={form.description}
              onChange={set("description")}
            />
          )}
        </Field>
        {save.isError ? <ErrorMessage error={save.error} /> : null}
        <div className="form-actions">
          <button type="button" className="button ghost" onClick={onDone}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Card>
  );
}
