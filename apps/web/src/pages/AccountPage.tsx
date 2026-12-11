import { type FormEvent, useState } from "react";
import { useAuth, useMe } from "../auth/useAuth";
import { Card, ErrorMessage, Field, Notice, PageHeader } from "../components/ui";
import { roleLabel } from "../lib/format";

export function AccountPage() {
  const me = useMe();
  const { changePassword } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await changePassword(current, next);
      setDone(true);
      setCurrent("");
      setNext("");
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Your account"
        subtitle={`${me.name} · ${me.email} · ${roleLabel[me.role]}`}
      />
      <Card title="Change password">
        {done ? (
          <Notice tone="success">Password changed. Every other session was signed out.</Notice>
        ) : null}
        {error ? <ErrorMessage error={error} /> : null}
        <form onSubmit={(e) => void submit(e)} className="form narrow">
          <Field label="Current password">
            {(props) => (
              <input
                {...props}
                type="password"
                autoComplete="current-password"
                required
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
              />
            )}
          </Field>
          <Field label="New password" hint="At least 12 characters.">
            {(props) => (
              <input
                {...props}
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                value={next}
                onChange={(e) => setNext(e.target.value)}
              />
            )}
          </Field>
          <button type="submit" className="button primary" disabled={busy}>
            Change password
          </button>
        </form>
      </Card>
    </>
  );
}
