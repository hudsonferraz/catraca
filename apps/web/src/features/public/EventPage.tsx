import { ticketLabel } from "@catraca/shared/actions";
import { useParams } from "react-router";
import { useEvent, useResales } from "../../lib/data";
import { formatTime, Page, usd } from "../../lib/ui";
import { PhaseBadge, Rules } from "../events/Rules";

/** Public, sign-in-free page: rules and full resale history with a per-sale cap check (FR-028, SC-007). */
export function EventPage() {
  const { id } = useParams();
  const event = useEvent(id);
  const resales = useResales(id);
  if (event.isLoading) return <Page title="Event">Loading...</Page>;
  const e = event.data;
  if (!e) return <Page title="Event">Event not found.</Page>;
  const all = resales.data ?? [];
  const allWithin = all.every((r) => r.withinCap);
  return (
    <Page title={e.name} actions={<PhaseBadge phase={e.phase} />}>
      <p className="muted">{e.venue}</p>
      <div className="card space-y-3">
        <h2 className="text-lg font-semibold">Rules (enforced by the ticket contract)</h2>
        <Rules e={e} />
      </div>
      <div className="card space-y-3">
        <h2 className="text-lg font-semibold">Resale history</h2>
        <p className="text-sm" data-testid="cap-summary">
          {all.length === 0
            ? "No resales yet."
            : allWithin
              ? `All ${all.length} resales were at or below the ${usd(e.maxResalePrice)} cap.`
              : "Some resales exceeded the cap."}
        </p>
        {all.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="resale-table">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800">
                  <th className="py-1">Ticket</th>
                  <th>Price</th>
                  <th>Organizer fee</th>
                  <th>Max allowed</th>
                  <th>Within cap</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {all.map((r) => (
                  <tr
                    key={`${r.tokenId}-${r.time}`}
                    className="border-b border-slate-100 dark:border-slate-800"
                  >
                    <td className="py-1">{ticketLabel(r.tokenId)}</td>
                    <td>{usd(r.price)}</td>
                    <td>{usd(r.fee)}</td>
                    <td>{usd(r.maxAllowed)}</td>
                    <td>{r.withinCap ? "✓ yes" : "✗ no"}</td>
                    <td>{formatTime(r.time)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="muted">
        Every figure here comes from the public ledger. Anyone can check it with{" "}
        <code>bun run audit {e.id}</code>.
      </p>
    </Page>
  );
}
