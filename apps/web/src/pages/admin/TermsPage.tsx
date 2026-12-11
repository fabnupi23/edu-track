import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { ApiError } from "../../api/client";
import { useApi } from "../../api/context";
import { keys, useTerms } from "../../api/queries";
import type { Term } from "../../api/types";
import {
  Card,
  Empty,
  ErrorMessage,
  Field,
  PageHeader,
  Spinner,
  TermBadge,
} from "../../components/ui";
import { calendarDate } from "../../lib/format";

export function TermsPage() {
  const terms = useTerms();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <PageHeader
        title="Terms"
        subtitle="Draft → Open (grading) → Closed (final grades are recorded and nothing can change)."
        actions={
          !creating ? (
            <button type="button" className="button primary" onClick={() => setCreating(true)}>
              New term
            </button>
          ) : null
        }
      />
      {creating ? <NewTermForm onDone={() => setCreating(false)} /> : null}
      {terms.isPending ? <Spinner /> : null}
      {terms.isError ? <ErrorMessage error={terms.error} /> : null}
      {terms.data?.length === 0 ? <Empty>No terms yet.</Empty> : null}
      <div className="stack">
        {terms.data?.map((t) => (
          <TermCard key={t.id} term={t} />
        ))}
      </div>
    </>
  );
}

function TermCard({ term: t }: { term: Term }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const action = useMutation({
    mutationFn: (kind: "open" | "close" | "delete") =>
      kind === "delete" ? api.delete(`/terms/${t.id}`) : api.post(`/terms/${t.id}/${kind}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.terms });
      void queryClient.invalidateQueries({ queryKey: keys.allCourses });
      void queryClient.invalidateQueries({ queryKey: keys.dashboard });
    },
  });
  const notReady =
    action.error instanceof ApiError && action.error.code === "term_not_ready"
      ? action.error
      : null;

  return (
    <Card
      title={
        <>
          {t.name} <TermBadge status={t.status} />
        </>
      }
      actions={
        <div className="actions">
          <Link to={`/courses?term=${t.id}`} className="button small ghost">
            {t.courseCount} {t.courseCount === 1 ? "course" : "courses"}
          </Link>
          {t.status === "DRAFT" ? (
            <>
              <button
                type="button"
                className="button small"
                disabled={action.isPending}
                onClick={() => action.mutate("open")}
              >
                Open for grading
              </button>
              {t.courseCount === 0 ? (
                <button
                  type="button"
                  className="button small danger"
                  disabled={action.isPending}
                  onClick={() => {
                    if (window.confirm(`Delete ${t.name}?`)) action.mutate("delete");
                  }}
                >
                  Delete
                </button>
              ) : null}
            </>
          ) : null}
          {t.status === "OPEN" ? (
            <button
              type="button"
              className="button small"
              disabled={action.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    `Close ${t.name}? Final grades are recorded and the term becomes read-only. This cannot be undone.`,
                  )
                )
                  action.mutate("close");
              }}
            >
              {action.isPending ? "Closing…" : "Close term"}
            </button>
          ) : null}
        </div>
      }
    >
      <p className="muted">
        {calendarDate(t.startsOn)} – {calendarDate(t.endsOn)}
        {t.closedAt ? ` · closed ${new Date(t.closedAt).toLocaleDateString("en-GB")}` : ""}
      </p>
      {notReady ? (
        <div className="alert alert-warning" role="alert">
          <strong>{notReady.message}.</strong> Fix these first:
          <ul>
            {notReady.details.map((d) => (
              <li key={`${d.path}-${d.message}`}>
                <strong>{d.path}</strong>: {d.message}
              </li>
            ))}
          </ul>
        </div>
      ) : action.isError ? (
        <ErrorMessage error={action.error} />
      ) : null}
    </Card>
  );
}

function NewTermForm({ onDone }: { onDone: () => void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ name: "", startsOn: "", endsOn: "" });
  const create = useMutation({
    mutationFn: () => api.post<Term>("/terms", form),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.terms });
      onDone();
    },
  });
  const set = (field: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [field]: e.target.value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate();
  };
  return (
    <Card title="New term">
      <form className="form-grid" onSubmit={submit}>
        <Field label="Name" hint="For example 2027-1.">
          {(p) => <input {...p} required maxLength={60} value={form.name} onChange={set("name")} />}
        </Field>
        <Field label="Starts on">
          {(p) => (
            <input {...p} type="date" required value={form.startsOn} onChange={set("startsOn")} />
          )}
        </Field>
        <Field label="Ends on">
          {(p) => (
            <input {...p} type="date" required value={form.endsOn} onChange={set("endsOn")} />
          )}
        </Field>
        {create.isError ? <ErrorMessage error={create.error} /> : null}
        <div className="form-actions">
          <button type="button" className="button ghost" onClick={onDone}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={create.isPending}>
            Create
          </button>
        </div>
      </form>
    </Card>
  );
}
