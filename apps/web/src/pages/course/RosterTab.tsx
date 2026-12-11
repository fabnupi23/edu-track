import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { useApi } from "../../api/context";
import { keys, useEnrollments, useUsers } from "../../api/queries";
import type { Course, Enrollment } from "../../api/types";
import { Card, Empty, ErrorMessage, Field, Spinner } from "../../components/ui";
import { calendarDate } from "../../lib/format";

export function RosterTab({ course, canManage }: { course: Course; canManage: boolean }) {
  const enrollments = useEnrollments(course.id);
  if (enrollments.isPending) return <Spinner />;
  if (enrollments.isError) return <ErrorMessage error={enrollments.error} />;
  const active = enrollments.data.filter((e) => e.status === "ACTIVE").length;

  return (
    <div className="stack">
      <p className="muted">
        {active} of {course.capacity} places taken.
      </p>
      {canManage ? (
        <EnrollForm course={course} enrolled={enrollments.data} full={active >= course.capacity} />
      ) : null}
      {enrollments.data.length === 0 ? (
        <Empty>No students are enrolled yet.</Empty>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Student</th>
              <th scope="col">Code</th>
              <th scope="col">Email</th>
              <th scope="col">Status</th>
              {canManage ? <th scope="col">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {enrollments.data.map((e) => (
              <RosterRow key={e.id} courseId={course.id} enrollment={e} canManage={canManage} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function RosterRow({
  courseId,
  enrollment: e,
  canManage,
}: {
  courseId: string;
  enrollment: Enrollment;
  canManage: boolean;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const withdraw = useMutation({
    mutationFn: () => api.post(`/courses/${courseId}/enrollments/${e.id}/withdraw`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.courseData(courseId) });
      void queryClient.invalidateQueries({ queryKey: keys.allCourses });
    },
  });
  return (
    <tr>
      <th scope="row">
        <Link to={`?tab=students&enrollment=${e.id}`}>{e.student.name}</Link>
      </th>
      <td>{e.student.studentCode}</td>
      <td>{e.student.email}</td>
      <td>
        {e.status === "ACTIVE" ? (
          `Enrolled ${calendarDate(e.enrolledAt.slice(0, 10))}`
        ) : (
          <span className="badge">Withdrawn</span>
        )}
      </td>
      {canManage ? (
        <td>
          {e.status === "ACTIVE" ? (
            <button
              type="button"
              className="button small ghost"
              disabled={withdraw.isPending}
              onClick={() => {
                if (window.confirm(`Withdraw ${e.student.name}? Their grades are kept.`))
                  withdraw.mutate();
              }}
            >
              Withdraw
            </button>
          ) : null}
          {withdraw.isError ? <ErrorMessage error={withdraw.error} /> : null}
        </td>
      ) : null}
    </tr>
  );
}

function EnrollForm({
  course,
  enrolled,
  full,
}: {
  course: Course;
  enrolled: Enrollment[];
  full: boolean;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const params = new URLSearchParams({ role: "STUDENT", active: "true", pageSize: "8" });
  if (query.trim()) params.set("q", query.trim());
  const users = useUsers(params);
  const activeIds = new Set(enrolled.filter((e) => e.status === "ACTIVE").map((e) => e.student.id));

  const enroll = useMutation({
    mutationFn: (studentId: string) =>
      api.post<Enrollment>(`/courses/${course.id}/enrollments`, { studentId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.courseData(course.id) });
      void queryClient.invalidateQueries({ queryKey: keys.allCourses });
    },
  });

  return (
    <Card title="Enroll a student">
      {full ? <p className="muted">The course is full.</p> : null}
      <Field label="Search students" hint="By name, email or student code.">
        {(p) => (
          <input {...p} type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
      </Field>
      {enroll.isError ? <ErrorMessage error={enroll.error} /> : null}
      {users.isError ? <ErrorMessage error={users.error} /> : null}
      {users.data ? (
        <ul className="pick-list">
          {users.data.items.map((u) => (
            <li key={u.id}>
              <span>
                {u.name} <span className="muted small">{u.studentCode}</span>
              </span>
              {activeIds.has(u.id) ? (
                <span className="muted small">Enrolled</span>
              ) : (
                <button
                  type="button"
                  className="button small"
                  disabled={full || enroll.isPending}
                  onClick={() => enroll.mutate(u.id)}
                >
                  Enroll
                </button>
              )}
            </li>
          ))}
          {users.data.items.length === 0 ? <li className="muted">No matching students.</li> : null}
        </ul>
      ) : null}
    </Card>
  );
}
