import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useApi } from "../../api/context";
import { keys, useUsers } from "../../api/queries";
import type { Activation, Role, User } from "../../api/types";
import { useMe } from "../../auth/useAuth";
import { Card, Empty, ErrorMessage, Field, PageHeader, Spinner } from "../../components/ui";
import { calendarDate, roleLabel } from "../../lib/format";
import { activationLink } from "../../lib/inputs";

const STATUS_LABEL = {
  pending: "Invitation pending",
  active: "Active",
  inactive: "Deactivated",
} as const;

export function UsersPage() {
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [issued, setIssued] = useState<{ user: User; activation: Activation } | null>(null);
  const users = useUsers(params);
  const page = Number(params.get("page") ?? "1");

  const setFilter = (name: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    next.delete("page");
    setParams(next);
  };
  const goTo = (n: number) => {
    const next = new URLSearchParams(params);
    next.set("page", String(n));
    setParams(next);
  };

  return (
    <>
      <PageHeader
        title="People"
        subtitle="Accounts are created here; each person sets their own password through a one-time link."
        actions={
          !creating ? (
            <button type="button" className="button primary" onClick={() => setCreating(true)}>
              New account
            </button>
          ) : null
        }
      />
      {issued ? <ActivationNotice issued={issued} onClose={() => setIssued(null)} /> : null}
      {creating ? (
        <NewUserForm
          onDone={(result) => {
            setCreating(false);
            if (result) setIssued(result);
          }}
        />
      ) : null}

      <div className="filters" role="search">
        <Field label="Search">
          {(p) => (
            <input
              {...p}
              type="search"
              defaultValue={params.get("q") ?? ""}
              onChange={(e) => setFilter("q", e.target.value)}
            />
          )}
        </Field>
        <Field label="Role">
          {(p) => (
            <select
              {...p}
              value={params.get("role") ?? ""}
              onChange={(e) => setFilter("role", e.target.value)}
            >
              <option value="">All</option>
              <option value="STUDENT">Students</option>
              <option value="TEACHER">Teachers</option>
              <option value="ADMIN">Administrators</option>
            </select>
          )}
        </Field>
        <Field label="Status">
          {(p) => (
            <select
              {...p}
              value={params.get("active") ?? ""}
              onChange={(e) => setFilter("active", e.target.value)}
            >
              <option value="">All</option>
              <option value="true">Active or pending</option>
              <option value="false">Deactivated</option>
            </select>
          )}
        </Field>
      </div>

      {users.isPending ? <Spinner /> : null}
      {users.isError ? <ErrorMessage error={users.error} /> : null}
      {users.data ? (
        users.data.items.length === 0 ? (
          <Empty>No matching people.</Empty>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col">Code / department</th>
                  <th scope="col">Status</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.data.items.map((u) => (
                  <UserRow key={u.id} user={u} self={u.id === me.id} onIssued={setIssued} />
                ))}
              </tbody>
            </table>
            <nav className="pagination" aria-label="Pages">
              <button
                type="button"
                className="button small ghost"
                disabled={page <= 1}
                onClick={() => goTo(page - 1)}
              >
                Previous
              </button>
              <span className="muted small">
                Page {page} of {Math.max(1, Math.ceil(users.data.total / users.data.pageSize))} ·{" "}
                {users.data.total} people
              </span>
              <button
                type="button"
                className="button small ghost"
                disabled={page * users.data.pageSize >= users.data.total}
                onClick={() => goTo(page + 1)}
              >
                Next
              </button>
            </nav>
          </>
        )
      ) : null}
    </>
  );
}

function UserRow({
  user: u,
  self,
  onIssued,
}: {
  user: User;
  self: boolean;
  onIssued: (v: { user: User; activation: Activation }) => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: keys.allUsers });
    void queryClient.invalidateQueries({ queryKey: keys.dashboard });
  };
  const toggle = useMutation({
    mutationFn: () => api.patch<User>(`/users/${u.id}`, { active: u.status === "inactive" }),
    onSuccess: refresh,
  });
  const reissue = useMutation({
    mutationFn: () => api.post<Activation>(`/users/${u.id}/activation`),
    onSuccess: (activation) => {
      onIssued({ user: u, activation });
      refresh();
    },
  });
  return (
    <tr>
      <th scope="row">
        {u.role === "STUDENT" ? <Link to={`/students/${u.id}/report-card`}>{u.name}</Link> : u.name}
      </th>
      <td>{u.email}</td>
      <td>{roleLabel[u.role]}</td>
      <td>{u.studentCode ?? u.department ?? ""}</td>
      <td>
        <span className={`badge badge-user-${u.status}`}>{STATUS_LABEL[u.status]}</span>
        {u.activatedAt ? (
          <span className="muted small"> since {calendarDate(u.activatedAt.slice(0, 10))}</span>
        ) : null}
      </td>
      <td className="actions">
        {u.status !== "inactive" ? (
          <button
            type="button"
            className="button small ghost"
            disabled={reissue.isPending}
            onClick={() => {
              const what =
                u.status === "pending" ? "a new invitation link" : "a password reset link";
              if (window.confirm(`Create ${what} for ${u.name}? Earlier links stop working.`))
                reissue.mutate();
            }}
          >
            {u.status === "pending" ? "New link" : "Reset link"}
          </button>
        ) : null}
        {!self ? (
          <button
            type="button"
            className={`button small${u.status === "inactive" ? "" : " danger"}`}
            disabled={toggle.isPending}
            onClick={() => {
              if (
                u.status === "inactive" ||
                window.confirm(`Deactivate ${u.name}? They are signed out everywhere.`)
              )
                toggle.mutate();
            }}
          >
            {u.status === "inactive" ? "Reactivate" : "Deactivate"}
          </button>
        ) : null}
        {toggle.isError ? <ErrorMessage error={toggle.error} /> : null}
        {reissue.isError ? <ErrorMessage error={reissue.error} /> : null}
      </td>
    </tr>
  );
}

function ActivationNotice({
  issued,
  onClose,
}: {
  issued: { user: User; activation: Activation };
  onClose: () => void;
}) {
  const link = activationLink(issued.activation.token);
  const [copied, setCopied] = useState(false);
  return (
    <div className="alert alert-success" role="status">
      <p>
        <strong>Activation link for {issued.user.name}</strong> — shown only once. Send it to{" "}
        {issued.user.email} through a channel you trust; it works once and expires{" "}
        {new Date(issued.activation.expiresAt).toLocaleString("en-GB")}.
      </p>
      <div className="copy-row">
        <input
          aria-label="Activation link"
          readOnly
          value={link}
          onFocus={(e) => e.target.select()}
        />
        <button
          type="button"
          className="button small"
          onClick={() => {
            void navigator.clipboard?.writeText(link).then(() => setCopied(true));
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button type="button" className="button small ghost" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}

function NewUserForm({
  onDone,
}: {
  onDone: (result: { user: User; activation: Activation } | null) => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: "",
    email: "",
    role: "STUDENT" as Role,
    studentCode: "",
    department: "",
  });
  const create = useMutation({
    mutationFn: () =>
      api.post<{ user: User; activation: Activation }>("/users", {
        name: form.name,
        email: form.email,
        role: form.role,
        ...(form.role === "STUDENT" ? { studentCode: form.studentCode } : {}),
        ...(form.role === "TEACHER" && form.department.trim()
          ? { department: form.department }
          : {}),
      }),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: keys.allUsers });
      void queryClient.invalidateQueries({ queryKey: keys.dashboard });
      onDone(result);
    },
  });
  const set = (field: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [field]: e.target.value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate();
  };
  return (
    <Card title="New account">
      <form className="form-grid" onSubmit={submit}>
        <Field label="Full name">
          {(p) => (
            <input {...p} required maxLength={100} value={form.name} onChange={set("name")} />
          )}
        </Field>
        <Field label="Email">
          {(p) => <input {...p} type="email" required value={form.email} onChange={set("email")} />}
        </Field>
        <Field label="Role">
          {(p) => (
            <select {...p} value={form.role} onChange={set("role")}>
              <option value="STUDENT">Student</option>
              <option value="TEACHER">Teacher</option>
              <option value="ADMIN">Administrator</option>
            </select>
          )}
        </Field>
        {form.role === "STUDENT" ? (
          <Field label="Student code" hint="3–20 letters, digits or hyphens.">
            {(p) => (
              <input
                {...p}
                required
                pattern="[A-Za-z0-9\-]{3,20}"
                value={form.studentCode}
                onChange={set("studentCode")}
              />
            )}
          </Field>
        ) : null}
        {form.role === "TEACHER" ? (
          <Field label="Department">
            {(p) => (
              <input {...p} maxLength={80} value={form.department} onChange={set("department")} />
            )}
          </Field>
        ) : null}
        {create.isError ? <ErrorMessage error={create.error} /> : null}
        <div className="form-actions">
          <button type="button" className="button ghost" onClick={() => onDone(null)}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Create and get link"}
          </button>
        </div>
      </form>
    </Card>
  );
}
