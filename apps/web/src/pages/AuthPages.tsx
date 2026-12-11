import { type FormEvent, useState } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router";
import { ApiError } from "../api/client";
import { useAuth } from "../auth/useAuth";
import { ErrorMessage, Field, Notice, Spinner } from "../components/ui";
import { safeNext } from "../lib/redirect";

const MIN_PASSWORD = 12;

function AuthShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="auth" id="main">
      <div className="auth-card">
        <div className="auth-brand">
          <img src="/favicon.svg" alt="" width={40} height={40} />
          <span>EduTrack</span>
        </div>
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}

export function LoginPage() {
  const { state, login } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(params.get("next"));

  if (state.status === "loading") return <Spinner label="Restoring your session…" />;
  if (state.status === "signed-in") return <Navigate to={next} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
      void navigate(next, { replace: true });
    } catch (caught) {
      setError(caught);
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Sign in">
      {error ? <ErrorMessage error={error} /> : null}
      <form onSubmit={(e) => void submit(e)} className="form">
        <Field label="Email">
          {(props) => (
            <input
              {...props}
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </Field>
        <Field label="Password">
          {(props) => (
            <input
              {...props}
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        <button type="submit" className="button primary" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <p className="muted small">
        Accounts are created by your institution. If you received an activation link, open it to
        choose your password.
      </p>
    </AuthShell>
  );
}

/** Reads the one-time token from the URL fragment, which browsers never send to servers. */
function tokenFromHash(hash: string): string {
  return new URLSearchParams(hash.replace(/^#/, "")).get("token") ?? "";
}

export function ActivatePage() {
  const { activate } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => tokenFromHash(location.hash));
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const mismatch = confirm.length > 0 && confirm !== password;
  const tooShort = password.length > 0 && password.length < MIN_PASSWORD;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (mismatch || tooShort) return;
    setBusy(true);
    setError(null);
    try {
      await activate(token, password);
      // Drop the token from the address bar and history.
      void navigate("/", { replace: true });
    } catch (caught) {
      setError(caught);
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <AuthShell title="Activate your account">
        <Notice tone="warning">
          This page needs the activation link your institution sent you.
        </Notice>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose your password">
      {error ? (
        error instanceof ApiError && error.status === 401 ? (
          <p className="alert alert-error" role="alert">
            This activation link is invalid or has expired. Ask your administrator for a new one.
          </p>
        ) : (
          <ErrorMessage error={error} />
        )
      ) : null}
      <form onSubmit={(e) => void submit(e)} className="form">
        <Field
          label="New password"
          hint={`At least ${MIN_PASSWORD} characters. A short sentence works well.`}
          error={tooShort ? `Use at least ${MIN_PASSWORD} characters` : undefined}
        >
          {(props) => (
            <input
              {...props}
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        <Field
          label="Repeat the password"
          error={mismatch ? "The passwords do not match" : undefined}
        >
          {(props) => (
            <input
              {...props}
              type="password"
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          )}
        </Field>
        <button type="submit" className="button primary" disabled={busy || mismatch || tooShort}>
          {busy ? "Activating…" : "Activate and sign in"}
        </button>
      </form>
    </AuthShell>
  );
}
