import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { api, useConfig } from "./api";
import { nextPhaseChange } from "./countdown";
import { apiTracker, type ServiceState, serviceState } from "./service-state";
import { useNow } from "./ui";

/** Set by the public-demo build, so the banners work even before (or without) the API answering. */
const DEMO_BUILD = import.meta.env.VITE_DEMO === "1";

type DemoHealth = { demo?: { opsToday: number; opsCap: number; fundsLow: boolean } };

/** Today's sponsorship budget on the public demo (`null` locally). */
export function useDemoBudget() {
  const config = useConfig();
  const health = useQuery({
    queryKey: ["health"],
    enabled: !!config.data?.demo,
    refetchInterval: 30_000,
    queryFn: () => api<DemoHealth>("/health"),
  });
  const d = health.data?.demo;
  return d ? { usedUp: d.opsToday >= d.opsCap, ...d } : null;
}

export function useServiceState(): ServiceState {
  const snap = useSyncExternalStore(apiTracker.subscribe, apiTracker.snapshot);
  const budget = useDemoBudget();
  // Re-evaluated every second so "waking" appears while a request is still in flight.
  useNow(1_000);
  return serviceState(snap, Date.now(), budget?.usedUp ?? false);
}

const SERVICE_TEXT: Record<Exclude<ServiceState, "ok">, string> = {
  waking: "Waking up the demo… this can take up to a minute.",
  paused: "The demo service is paused right now. Please try again later.",
  budget: "The demo has used up today's free transactions. Buying and demo money are back tomorrow.",
};

function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

/** Says the demo is on a test network. Hidden locally. */
export function DemoBanner() {
  const config = useConfig();
  const network = config.data?.demo?.network ?? (DEMO_BUILD ? "Base Sepolia" : null);
  if (!network) return null;
  return (
    <div
      className="bg-amber-100 px-4 py-1.5 text-center text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200"
      data-testid="demo-banner"
    >
      Demo on the {network} test network. The money isn't real.
    </div>
  );
}

/** Explains a slow, sleeping or out-of-budget API instead of showing raw errors. */
export function ServiceBanner() {
  const state = useServiceState();
  const config = useConfig();
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  // Only the public demo sleeps; and when the device itself is offline (the gate), the API isn't to blame.
  if (state === "ok" || !(config.data?.demo || DEMO_BUILD) || !online) return null;
  return (
    <div
      role="status"
      data-testid="service-banner"
      data-state={state}
      className="bg-slate-800 px-4 py-1.5 text-center text-xs text-white dark:bg-slate-200 dark:text-slate-900"
    >
      {SERVICE_TEXT[state]}
    </div>
  );
}

/** "Doors open in 12 min" on the public demo, where phases last minutes (FR-007). Hidden locally. */
export function PhaseCountdown({
  e,
}: {
  e: { phase: string; saleStart: number; doorsOpen: number; end: number };
}) {
  const config = useConfig();
  const now = useNow(1_000);
  const demo = config.data?.demo;
  const text = demo ? nextPhaseChange(e, now, demo.settlementSeconds) : null;
  if (!text) return null;
  return (
    <p className="text-sm font-medium text-indigo-700 dark:text-indigo-300" data-testid="countdown">
      {text}
    </p>
  );
}
