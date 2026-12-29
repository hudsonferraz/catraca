import { actions, ticketLabel } from "@catraca/shared/actions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { api, POLL_MS, useConfig } from "../../lib/api";
import type { ApiEvent } from "../../lib/data";
import { PhaseCountdown } from "../../lib/demo";
import { useSession } from "../../lib/session";
import { formatTime, Notice, Page, usd, useAction } from "../../lib/ui";
import { PhaseBadge, Rules } from "../events/Rules";
import { Scanners } from "./Scanners";

type DashboardData = {
  event: ApiEvent;
  sold: number;
  remaining: number;
  refunded: number;
  proceedsHeld: string;
  resaleCount: number;
  resaleVolume: string;
  feesEarned: string;
  openListings: number;
  admissions: number;
  duplicates: { tokenId: string; scanner: string; time: number; keptTime: number }[];
  scanners: { address: string }[];
};

function Stat({ label, value, id }: { label: string; value: string | number; id: string }) {
  return (
    <div className="card">
      <p className="muted">{label}</p>
      <p className="text-2xl font-bold" data-testid={`stat-${id}`}>
        {value}
      </p>
    </div>
  );
}

export function Dashboard() {
  const { id } = useParams();
  const { address, client } = useSession();
  const config = useConfig();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const d = useQuery({
    queryKey: ["dashboard", id, address],
    enabled: !!id && !!address,
    refetchInterval: POLL_MS,
    queryFn: () => api<DashboardData>(`/organizer/${address}/events/${id}/dashboard`),
  });
  const cancel = useAction(async () => {
    if (!client || !config.data || !id) throw new Error("Please try again.");
    await client.send(actions.cancelEvent(config.data.contracts, BigInt(id)));
    setConfirming(false);
    await qc.invalidateQueries();
  });
  const withdraw = useAction(async () => {
    if (!client || !config.data || !id) throw new Error("Please try again.");
    await client.send(actions.withdraw(config.data.contracts, BigInt(id)));
    await qc.invalidateQueries();
  });

  if (d.isLoading) return <Page title="Dashboard">Loading...</Page>;
  if (!d.data) return <Page title="Dashboard">{d.error ? (d.error as Error).message : "Not found."}</Page>;
  const x = d.data;
  const e = x.event;
  const canCancel = e.phase === "Draft" || e.phase === "OnSale";

  return (
    <Page title={e.name} actions={<PhaseBadge phase={e.phase} />}>
      <p className="muted">
        Updates every few seconds ·{" "}
        <Link to={`/e/${e.id}`} className="underline">
          Public page
        </Link>
      </p>
      <PhaseCountdown e={e} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat id="sold" label="Sold" value={x.sold} />
        <Stat id="remaining" label="Remaining" value={x.remaining} />
        <Stat id="proceeds" label="Revenue held" value={usd(x.proceedsHeld)} />
        <Stat id="resales" label="Resales" value={x.resaleCount} />
        <Stat id="volume" label="Resale volume" value={usd(x.resaleVolume)} />
        <Stat id="fees" label="Fees earned" value={usd(x.feesEarned)} />
        <Stat id="listings" label="Open listings" value={x.openListings} />
        <Stat id="admissions" label="Admissions" value={x.admissions} />
      </div>

      <div className="card space-y-2">
        <h2 className="text-lg font-semibold">Flagged duplicate scans</h2>
        {x.duplicates.length === 0 ? (
          <p className="muted">None.</p>
        ) : (
          <ul className="space-y-1 text-sm" data-testid="duplicates">
            {x.duplicates.map((dup) => (
              <li key={`${dup.tokenId}-${dup.time}`}>
                Ticket {ticketLabel(dup.tokenId)}: scanned again {formatTime(dup.time)} (admitted{" "}
                {formatTime(dup.keptTime)})
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card">
        <Scanners eventId={e.id} scanners={x.scanners} />
      </div>

      <div className="card space-y-3">
        <h2 className="text-lg font-semibold">Rules</h2>
        <Rules e={e} />
      </div>

      <div className="card space-y-3">
        <h2 className="text-lg font-semibold">Money</h2>
        <p className="muted">
          Ticket revenue is held by the ticket rules until 24 hours after the event ends, so refunds are
          always covered.
        </p>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => withdraw.run()}
          disabled={withdraw.busy || !client || e.withdrawn || e.cancelled}
        >
          {e.withdrawn ? "Withdrawn" : withdraw.busy ? "Withdrawing..." : "Withdraw revenue"}
        </button>
        {withdraw.done && <Notice kind="success">Revenue sent to your balance.</Notice>}
        {withdraw.error && <Notice kind="error">{withdraw.error}</Notice>}
      </div>

      {canCancel && (
        <div className="card space-y-3">
          <h2 className="text-lg font-semibold">Cancel event</h2>
          <p className="muted">
            Every ticket holder is refunded the face value automatically. This cannot be undone.
          </p>
          {!confirming ? (
            <button type="button" className="btn-danger" onClick={() => setConfirming(true)}>
              Cancel event
            </button>
          ) : (
            <div role="dialog" aria-label="Confirm cancellation" className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-danger"
                onClick={() => cancel.run()}
                disabled={cancel.busy || !client}
              >
                {cancel.busy ? "Cancelling..." : "Yes, cancel and refund everyone"}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setConfirming(false)}>
                Keep event
              </button>
            </div>
          )}
          {cancel.error && <Notice kind="error">{cancel.error}</Notice>}
        </div>
      )}
      {e.cancelled && (
        <Notice kind="info">
          Cancelled. {x.refunded} of {x.sold} tickets refunded so far.
        </Notice>
      )}
    </Page>
  );
}
