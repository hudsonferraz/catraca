import type { ApiEvent } from "../../lib/data";
import { formatTime, PHASE_LABEL, usd } from "../../lib/ui";

/** The rules the ledger enforces, shown exactly as stored on-chain. */
export function Rules({ e }: { e: ApiEvent }) {
  const rows: [string, string][] = [
    ["Status", PHASE_LABEL[e.phase] ?? e.phase],
    ["Face value", usd(e.faceValue)],
    ["Maximum resale markup", `${e.markupCapBps / 100}%`],
    ["Maximum resale price", usd(e.maxResalePrice)],
    ["Organizer resale fee", `${e.resaleFeeBps / 100}%`],
    ["Purchase limit", `${e.limitPerAccount} per account`],
    ["Tickets", `${e.sold} sold of ${e.supply} (${e.remaining} left)`],
    ["Sales open", formatTime(e.saleStart)],
    ["Doors open (resale closes)", formatTime(e.doorsOpen)],
    ["Starts", formatTime(e.start)],
    ["Ends", formatTime(e.end)],
  ];
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2" data-testid="rules">
      {rows.map(([k, v]) => (
        <div
          key={k}
          className="flex justify-between gap-4 border-b border-slate-100 py-1 dark:border-slate-800"
        >
          <dt className="muted">{k}</dt>
          <dd className="text-right font-medium" data-rule={k}>
            {v}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function PhaseBadge({ phase }: { phase: ApiEvent["phase"] }) {
  const color =
    phase === "OnSale"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
      : phase === "Cancelled"
        ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200"
        : "bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200";
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${color}`}>
      {PHASE_LABEL[phase] ?? phase}
    </span>
  );
}
