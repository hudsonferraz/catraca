import { CatracaActionError } from "@catraca/shared/account/client";
import { formatUsd } from "@catraca/shared/money";
import { type ReactNode, useEffect, useState } from "react";

export function usd(amount: bigint | string | number): string {
  return `$${formatUsd(BigInt(amount))}`;
}

export function errorText(e: unknown): string {
  if (e instanceof CatracaActionError) return e.message;
  if (e instanceof DOMException && e.name === "NotAllowedError") return "Passkey request was cancelled.";
  if (e instanceof Error) return e.message;
  return "Something went wrong. Please try again.";
}

export function Notice({ kind, children }: { kind: "error" | "success" | "info"; children: ReactNode }) {
  const styles = {
    error:
      "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200",
    success:
      "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
    info: "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200",
  }[kind];
  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      className={`rounded-lg border px-3 py-2 text-sm ${styles}`}
    >
      {children}
    </div>
  );
}

/** Runs an async action with busy and error state. */
export function useAction<A extends unknown[]>(fn: (...args: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const run = async (...args: A) => {
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await fn(...args);
      setDone(true);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error, done, setError };
}

export function Page({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{title}</h1>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function useNow(intervalMs = 1_000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function formatTime(unix: number | string): string {
  return new Date(Number(unix) * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export const PHASE_LABEL: Record<string, string> = {
  Draft: "Sales not open yet",
  OnSale: "On sale",
  DoorsOpen: "Doors open",
  Ended: "Ended",
  Settled: "Ended",
  Cancelled: "Cancelled",
};
