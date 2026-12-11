import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useApi } from "../api/context";
import { keys, useCourses, useSubjects, useTerms, useUsers } from "../api/queries";
import type { Course } from "../api/types";
import { useMe } from "../auth/useAuth";
import { Meter } from "../components/charts";
import { Card, Empty, ErrorMessage, Field, PageHeader, Spinner, TermBadge } from "../components/ui";

export function CoursesPage() {
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const termId = params.get("term") ?? undefined;
  const terms = useTerms();
  const courses = useCourses(termId);
  const [creating, setCreating] = useState(false);

  return (
    <>
      <PageHeader
        title={me.role === "ADMIN" ? "Courses" : "My courses"}
        actions={
          me.role === "ADMIN" ? (
            <button type="button" className="button primary" onClick={() => setCreating((v) => !v)}>
              {creating ? "Cancel" : "New course"}
            </button>
          ) : null
        }
      />
      {creating ? <NewCourseForm onDone={() => setCreating(false)} /> : null}
      <div className="toolbar">
        <label className="inline-field">
          Term
          <select
            value={termId ?? ""}
            onChange={(e) => setParams(e.target.value ? { term: e.target.value } : {})}
          >
            <option value="">All terms</option>
            {terms.data?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {courses.isPending ? <Spinner /> : null}
      {courses.isError ? <ErrorMessage error={courses.error} /> : null}
      {courses.data ? (
        courses.data.length === 0 ? (
          <Empty>No courses here.</Empty>
        ) : (
          <CourseTable courses={courses.data} showStatus={me.role === "STUDENT"} />
        )
      ) : null}
    </>
  );
}

function CourseTable({ courses, showStatus }: { courses: Course[]; showStatus: boolean }) {
  return (
    <Card>
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Course</th>
            <th scope="col">Term</th>
            <th scope="col">Teacher</th>
            <th scope="col">Seats</th>
            {showStatus ? <th scope="col">Enrollment</th> : null}
          </tr>
        </thead>
        <tbody>
          {courses.map((c) => (
            <tr key={c.id}>
              <td>
                <Link to={`/courses/${c.id}`}>
                  {c.subject.code}-{c.section} {c.subject.name}
                </Link>
              </td>
              <td>
                {c.term.name} <TermBadge status={c.term.status} />
              </td>
              <td>{c.teacher.name}</td>
              <td className="seats">
                <Meter
                  value={c.enrolledCount}
                  max={c.capacity}
                  label={`${c.enrolledCount} of ${c.capacity} seats taken`}
                />
                <span className="num small">
                  {c.enrolledCount} / {c.capacity}
                </span>
              </td>
              {showStatus ? (
                <td>{c.enrollmentStatus === "WITHDRAWN" ? "Withdrawn" : "Enrolled"}</td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function NewCourseForm({ onDone }: { onDone: () => void }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const subjects = useSubjects();
  const terms = useTerms();
  const teachers = useUsers(
    new URLSearchParams({ role: "TEACHER", active: "true", pageSize: "100" }),
  );
  const [form, setForm] = useState({
    subjectId: "",
    termId: "",
    teacherId: "",
    section: "A",
    capacity: "30",
  });
  const create = useMutation({
    mutationFn: () => api.post<Course>("/courses", { ...form, capacity: Number(form.capacity) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.allCourses });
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
    <Card title="New course">
      {create.isError ? <ErrorMessage error={create.error} /> : null}
      <form className="form grid-form" onSubmit={submit}>
        <Field label="Subject">
          {(props) => (
            <select {...props} required value={form.subjectId} onChange={set("subjectId")}>
              <option value="">Choose…</option>
              {subjects.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} {s.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Term">
          {(props) => (
            <select {...props} required value={form.termId} onChange={set("termId")}>
              <option value="">Choose…</option>
              {terms.data
                ?.filter((t) => t.status !== "CLOSED")
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
            </select>
          )}
        </Field>
        <Field label="Teacher">
          {(props) => (
            <select {...props} required value={form.teacherId} onChange={set("teacherId")}>
              <option value="">Choose…</option>
              {teachers.data?.items.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Section">
          {(props) => (
            <input
              {...props}
              required
              maxLength={8}
              value={form.section}
              onChange={set("section")}
            />
          )}
        </Field>
        <Field label="Capacity">
          {(props) => (
            <input
              {...props}
              type="number"
              min={1}
              max={1000}
              required
              value={form.capacity}
              onChange={set("capacity")}
            />
          )}
        </Field>
        <div className="form-actions">
          <button type="submit" className="button primary" disabled={create.isPending}>
            Create course
          </button>
        </div>
      </form>
    </Card>
  );
}
