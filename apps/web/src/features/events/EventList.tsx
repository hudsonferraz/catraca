import { Link } from "react-router";
import { useEvents } from "../../lib/data";
import { formatTime, Notice, Page, usd } from "../../lib/ui";
import { PhaseBadge } from "./Rules";

export function EventList() {
  const events = useEvents();
  return (
    <Page title="Events">
      {events.isLoading && <p className="muted">Loading...</p>}
      {events.error && <Notice kind="error">The service is unavailable right now. Please try again.</Notice>}
      {events.data?.length === 0 && <p className="muted">No events yet.</p>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {events.data?.map((e) => (
          <li key={e.id}>
            <Link to={`/events/${e.id}`} className="card block hover:border-indigo-400">
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-lg font-semibold">{e.name}</h2>
                <PhaseBadge phase={e.phase} />
              </div>
              <p className="muted">
                {e.venue} · {formatTime(e.start)}
              </p>
              <p className="mt-2 text-sm">
                {usd(e.faceValue)} · {e.remaining} left · resale up to {usd(e.maxResalePrice)}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}
