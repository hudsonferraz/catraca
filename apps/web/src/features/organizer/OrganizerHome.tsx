import { actions } from "@catraca/shared/actions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { api, POLL_MS, useConfig } from "../../lib/api";
import { type ApiEvent, useIsOrganizer } from "../../lib/data";
import { useSession } from "../../lib/session";
import { formatTime, Notice, Page, useAction } from "../../lib/ui";
import { PhaseBadge } from "../events/Rules";

export function OrganizerHome() {
  const { client, address } = useSession();
  const config = useConfig();
  const isOrg = useIsOrganizer();
  const qc = useQueryClient();
  const mine = useQuery({
    queryKey: ["orgEvents", address],
    enabled: !!address,
    refetchInterval: POLL_MS,
    queryFn: () => api<ApiEvent[]>(`/organizer/${address}/events`),
  });
  const become = useAction(async () => {
    if (!client || !config.data) throw new Error("The service is unavailable right now. Please try again.");
    await client.send(actions.becomeOrganizer(config.data.contracts));
    await qc.invalidateQueries({ queryKey: ["isOrganizer"] });
  });

  if (isOrg.isLoading) return <Page title="Organizer">Loading...</Page>;
  if (!isOrg.data) {
    return (
      <Page title="Organizer">
        <div className="card space-y-3">
          <p>
            Create events with rules nobody can change once sales open: price cap, fee, purchase limit,
            refunds.
          </p>
          <p className="muted">Demo mode: any account can become an organizer.</p>
          <button
            type="button"
            className="btn-primary"
            onClick={() => become.run()}
            disabled={become.busy || !client}
          >
            {become.busy ? "Setting up..." : "Become an organizer"}
          </button>
          {become.error && <Notice kind="error">{become.error}</Notice>}
        </div>
      </Page>
    );
  }
  return (
    <Page
      title="Your events"
      actions={
        <Link to="/organizer/new" className="btn-primary">
          Create event
        </Link>
      }
    >
      {mine.data?.length === 0 && <p className="muted">No events yet.</p>}
      <ul className="space-y-2">
        {mine.data?.map((e) => (
          <li key={e.id}>
            <Link
              to={`/organizer/events/${e.id}`}
              className="card flex items-center justify-between hover:border-indigo-400"
            >
              <div>
                <p className="font-semibold">{e.name}</p>
                <p className="muted">
                  {e.sold}/{e.supply} sold · {formatTime(e.start)}
                </p>
              </div>
              <PhaseBadge phase={e.phase} />
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}
