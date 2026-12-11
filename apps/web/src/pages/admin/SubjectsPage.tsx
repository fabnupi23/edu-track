import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useApi } from "../../api/context";
import { keys, useSubjects } from "../../api/queries";
import type { Subject } from "../../api/types";
import { Card, Empty, ErrorMessage, Field, PageHeader, Spinner } from "../../components/ui";

export function SubjectsPage() {
  const subjects = useSubjects();
  const [editing, setEditing] = useState<Subject | "new" | null>(null);
  return (
    <>
      <PageHeader
        title="Subjects"
        subtitle="The catalogue: a subject is taught as one or more course sections each term."
        actions={
          editing === null ? (
            <button type="button" className="button primary" onClick={() => setEditing("new")}>
              New subject
            </button>
          ) : null
        }
      />
      {editing !== null ? (
        <SubjectForm
          key={editing === "new" ? "new" : editing.id}
          subject={editing === "new" ? null : editing}
          onDone={() => setEditing(null)}
        />
      ) : null}
      {subjects.isPending ? <Spinner /> : null}
      {subjects.isError ? <ErrorMessage error={subjects.error} /> : null}
      {subjects.data?.length === 0 ? <Empty>No subjects yet.</Empty> : null}
      {subjects.data && subjects.data.length > 0 ? (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Code</th>
              <th scope="col">Name</th>
              <th scope="col" className="num">
                Credits
              </th>
              <th scope="col" className="num">
                Courses
              </th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {subjects.data.map((s) => (
              <SubjectRow key={s.id} subject={s} onEdit={() => setEditing(s)} />
            ))}
          </tbody>
        </table>
      ) : null}
    </>
  );
}

function SubjectRow({ subject: s, onEdit }: { subject: Subject; onEdit: () => void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => api.delete(`/subjects/${s.id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: keys.subjects }),
  });
  return (
    <tr>
      <th scope="row">{s.code}</th>
      <td>
        {s.name}
        {s.description ? <span className="muted small block">{s.description}</span> : null}
      </td>
      <td className="num">{s.credits}</td>
      <td className="num">{s.courseCount}</td>
      <td className="actions">
        <button type="button" className="button small ghost" onClick={onEdit}>
          Edit
        </button>
        {s.courseCount === 0 ? (
          <button
            type="button"
            className="button small danger"
            disabled={remove.isPending}
            onClick={() => {
              if (window.confirm(`Delete ${s.code}?`)) remove.mutate();
            }}
          >
            Delete
          </button>
        ) : null}
        {remove.isError ? <ErrorMessage error={remove.error} /> : null}
      </td>
    </tr>
  );
}

function SubjectForm({ subject, onDone }: { subject: Subject | null; onDone: () => void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    code: subject?.code ?? "",
    name: subject?.name ?? "",
    credits: String(subject?.credits ?? 3),
    description: subject?.description ?? "",
  });
  const save = useMutation({
    mutationFn: () => {
      const body = {
        ...form,
        credits: Number(form.credits),
        description: form.description.trim() || null,
      };
      return subject
        ? api.patch<Subject>(`/subjects/${subject.id}`, body)
        : api.post<Subject>("/subjects", body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.subjects });
      void queryClient.invalidateQueries({ queryKey: keys.allCourses });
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
    <Card title={subject ? `Edit ${subject.code}` : "New subject"}>
      <form className="form-grid" onSubmit={submit}>
        <Field label="Code" hint="2–16 letters, digits or hyphens.">
          {(p) => (
            <input
              {...p}
              required
              pattern="[A-Za-z0-9\-]{2,16}"
              value={form.code}
              onChange={set("code")}
            />
          )}
        </Field>
        <Field label="Name">
          {(p) => (
            <input {...p} required maxLength={120} value={form.name} onChange={set("name")} />
          )}
        </Field>
        <Field label="Credits">
          {(p) => (
            <input
              {...p}
              type="number"
              required
              min={1}
              max={30}
              step={1}
              value={form.credits}
              onChange={set("credits")}
            />
          )}
        </Field>
        <Field label="Description">
          {(p) => (
            <textarea
              {...p}
              rows={2}
              maxLength={1000}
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
            Save
          </button>
        </div>
      </form>
    </Card>
  );
}
