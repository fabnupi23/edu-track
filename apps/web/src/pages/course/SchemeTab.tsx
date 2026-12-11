import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useApi } from "../../api/context";
import { keys, useCategories } from "../../api/queries";
import type { Category } from "../../api/types";
import { Empty, ErrorMessage, Notice, Spinner } from "../../components/ui";
import { formatNumber } from "../../lib/format";
import { totalBasisPoints } from "../../lib/inputs";

interface Row {
  key: string;
  id?: string;
  name: string;
  weight: string;
  activityCount: number;
}

let nextKey = 0;
const newKey = () => `new-${(nextKey += 1)}`;

export function SchemeTab({ courseId, readOnly }: { courseId: string; readOnly: boolean }) {
  const categories = useCategories(courseId);
  // Lives here: the form remounts with fresh server data after a save.
  const [saved, setSaved] = useState(false);
  if (categories.isPending) return <Spinner />;
  if (categories.isError) return <ErrorMessage error={categories.error} />;
  return (
    <SchemeForm
      key={categories.dataUpdatedAt}
      courseId={courseId}
      categories={categories.data}
      readOnly={readOnly}
      saved={saved}
      setSaved={setSaved}
    />
  );
}

function SchemeForm({
  courseId,
  categories,
  readOnly,
  saved,
  setSaved,
}: {
  courseId: string;
  categories: Category[];
  readOnly: boolean;
  saved: boolean;
  setSaved: (saved: boolean) => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Row[]>(() =>
    categories.map((c) => ({
      key: c.id,
      id: c.id,
      name: c.name,
      weight: String(c.weight),
      activityCount: c.activityCount,
    })),
  );
  const total = totalBasisPoints(rows.map((r) => r.weight));

  const save = useMutation({
    mutationFn: () =>
      api.put<Category[]>(`/courses/${courseId}/categories`, {
        categories: rows.map((r) => ({
          ...(r.id ? { id: r.id } : {}),
          name: r.name,
          weight: Number(r.weight),
        })),
      }),
    onSuccess: () => {
      setSaved(true);
      void queryClient.invalidateQueries({ queryKey: keys.courseData(courseId) });
    },
  });

  const update = (key: string, patch: Partial<Row>) => {
    setSaved(false);
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };

  if (readOnly) {
    return categories.length === 0 ? (
      <Empty>This course has no grading scheme.</Empty>
    ) : (
      <table className="table compact">
        <tbody>
          {categories.map((c) => (
            <tr key={c.id}>
              <th scope="row">{c.name}</th>
              <td className="num">{formatNumber(c.weight)} %</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <form className="stack" onSubmit={submit}>
      <p className="muted small">
        Each category weighs a share of the course grade. While grades are still coming in, a
        student’s current grade only counts the categories that have graded work; the weights must
        add up to 100 % before the term can close.
      </p>
      <table className="table scheme">
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col" className="num">
              Weight (%)
            </th>
            <th scope="col" className="num">
              Activities
            </th>
            <th scope="col">
              <span className="visually-hidden">Remove</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, index) => (
            <tr key={r.key}>
              <td>
                <input
                  aria-label={`Category ${index + 1} name`}
                  required
                  maxLength={60}
                  value={r.name}
                  onChange={(e) => update(r.key, { name: e.target.value })}
                />
              </td>
              <td className="num">
                <input
                  aria-label={`Category ${index + 1} weight`}
                  className="weight-input"
                  type="number"
                  required
                  min={0}
                  max={100}
                  step={0.01}
                  value={r.weight}
                  onChange={(e) => update(r.key, { weight: e.target.value })}
                />
              </td>
              <td className="num">{r.activityCount}</td>
              <td>
                <button
                  type="button"
                  className="button small ghost"
                  disabled={r.activityCount > 0}
                  title={r.activityCount > 0 ? "Move or delete its activities first" : undefined}
                  onClick={() => {
                    setSaved(false);
                    setRows((list) => list.filter((x) => x.key !== r.key));
                  }}
                >
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Total</th>
            <td className="num">
              <strong>{formatNumber(total / 100)} %</strong>
              {total !== 10_000 ? (
                <span className="field-error"> must be 100 % to close the term</span>
              ) : null}
            </td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
      {save.isError ? <ErrorMessage error={save.error} /> : null}
      {saved ? <Notice tone="success">Grading scheme saved.</Notice> : null}
      <div className="form-actions">
        <button
          type="button"
          className="button ghost"
          disabled={rows.length >= 12}
          onClick={() =>
            setRows((list) => [...list, { key: newKey(), name: "", weight: "0", activityCount: 0 }])
          }
        >
          Add category
        </button>
        <button type="submit" className="button primary" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save scheme"}
        </button>
      </div>
    </form>
  );
}
