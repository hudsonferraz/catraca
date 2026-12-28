import { useState } from "react";
import { Navigate, useLocation } from "react-router";
import { useSession } from "../../lib/session";
import { Notice, Page, useAction } from "../../lib/ui";

export function SignIn() {
  const session = useSession();
  const location = useLocation();
  const [name, setName] = useState("");
  const create = useAction(() => session.signUp(name));
  const existing = useAction(() => session.signIn());
  const next = (location.state as { next?: string } | null)?.next ?? "/money";

  if (session.passkey) return <Navigate to={next} replace />;

  return (
    <Page title="Sign in">
      <div className="card space-y-4">
        <p className="muted">
          Catraca uses a passkey - your fingerprint, face or device PIN. No password and nothing to install.
        </p>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void create.run();
          }}
        >
          <label className="label" htmlFor="name">
            Your name (only stored on this device)
          </label>
          <input
            id="name"
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ana"
          />
          <button type="submit" className="btn-primary w-full" disabled={create.busy}>
            {create.busy ? "Waiting for passkey..." : "Create a passkey"}
          </button>
        </form>
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className="h-px flex-1 bg-slate-300 dark:bg-slate-700" />
          or
          <span className="h-px flex-1 bg-slate-300 dark:bg-slate-700" />
        </div>
        <button
          type="button"
          className="btn-secondary w-full"
          onClick={() => existing.run()}
          disabled={existing.busy}
        >
          Sign in with my passkey
        </button>
        {(create.error || existing.error) && <Notice kind="error">{create.error ?? existing.error}</Notice>}
      </div>
    </Page>
  );
}

/** Wrap screens that need an account. */
export function RequireSession({ children }: { children: React.ReactNode }) {
  const { passkey } = useSession();
  const location = useLocation();
  if (!passkey) return <Navigate to="/signin" replace state={{ next: location.pathname }} />;
  return <>{children}</>;
}
