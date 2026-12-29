import { actions, eventIdFromTx } from "@catraca/shared/actions";
import type { DemoInfo } from "@catraca/shared/config";
import { parseUsd } from "@catraca/shared/money";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useConfig } from "../../lib/api";
import { useChainNow, usePublicClient } from "../../lib/data";
import { useSession } from "../../lib/session";
import { Notice, Page, useAction } from "../../lib/ui";

const toLocal = (unix: number) => {
  const d = new Date(unix * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fromLocal = (s: string) => Math.floor(new Date(s).getTime() / 1000);

const TIME_FIELDS = ["saleStart", "doorsOpen", "start", "end"] as const;

/** Sales in 1 h, doors in a week, a 3-hour show starting an hour after doors. */
export function defaultTimes(now: number) {
  return {
    saleStart: toLocal(now + 3600),
    doorsOpen: toLocal(now + 7 * 86400),
    start: toLocal(now + 7 * 86400 + 3600),
    end: toLocal(now + 7 * 86400 + 4 * 3600),
  };
}

export type TimingPreset = { id: string; label: string; sale: number; doors: number };

/** Short real-time phases for the public demo, where chain time can't be moved (FR-008). */
export function timingPresets(demo: DemoInfo | null | undefined): TimingPreset[] {
  if (!demo) return [];
  return [
    { id: "quick", label: "Quick: 10 min sale, 5 min doors", sale: 600, doors: 300 },
    { id: "showcase", label: "Showcase: 15 min sale, 10 min doors", sale: 900, doors: 600 },
  ];
}

/** Sales open now; times round up to the minute (the inputs have no seconds). The show starts at doors-open. */
export function presetTimes(p: TimingPreset, now: number) {
  const up = (t: number) => toLocal(t + 59);
  return {
    openNow: true,
    saleStart: up(now),
    doorsOpen: up(now + p.sale),
    start: up(now + p.sale),
    end: up(now + p.sale + p.doors),
  };
}

type Form = {
  name: string;
  venue: string;
  openNow: boolean;
  saleStart: string;
  doorsOpen: string;
  start: string;
  end: string;
  supply: string;
  face: string;
  cap: string;
  fee: string;
  limit: string;
};

/** Validates like CatracaEvents._validate so the organizer sees problems before signing. */
export function validate(f: Form, chainNow: number): string | null {
  if (f.name.trim().length < 1 || f.name.length > 80) return "Name must be 1-80 characters.";
  if (f.venue.trim().length < 1 || f.venue.length > 80) return "Venue must be 1-80 characters.";
  const sale = f.openNow ? chainNow : fromLocal(f.saleStart);
  const doors = fromLocal(f.doorsOpen);
  const start = fromLocal(f.start);
  const end = fromLocal(f.end);
  if (!f.openNow && sale < chainNow) return "Sales must open in the future.";
  if (!(sale < doors && doors <= start && start < end))
    return "Times must be: sales open < doors open <= start < end.";
  const supply = Number(f.supply);
  if (!Number.isInteger(supply) || supply < 1 || supply > 1000) return "Supply must be 1-1000.";
  try {
    if (parseUsd(f.face) <= 0n) return "Face value must be above 0.";
  } catch {
    return "Face value must be an amount like 50.";
  }
  const cap = Number(f.cap);
  if (!(cap >= 0 && cap <= 100)) return "Maximum markup must be 0-100%.";
  const fee = Number(f.fee);
  if (!(fee >= 0 && fee <= 20)) return "Resale fee must be 0-20%.";
  const limit = Number(f.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) return "Purchase limit must be 1-10.";
  return null;
}

export function CreateEvent() {
  const chainNow = useChainNow();
  const now = chainNow.data ?? Math.floor(Date.now() / 1000);
  const [f, setF] = useState<Form>(() => ({
    name: "",
    venue: "",
    openNow: true,
    ...defaultTimes(now),
    supply: "100",
    face: "50",
    cap: "10",
    fee: "5",
    limit: "4",
  }));
  // Default dates follow chain time (which demos move with `time:*`), until the organizer edits one.
  const [timesEdited, setTimesEdited] = useState(false);
  const [preset, setPreset] = useState<TimingPreset | null>(null);
  useEffect(() => {
    if (chainNow.data === undefined || timesEdited) return;
    const times = preset ? presetTimes(preset, chainNow.data) : defaultTimes(chainNow.data);
    setF((x) => ({ ...x, ...times }));
  }, [chainNow.data, timesEdited, preset]);
  const { client } = useSession();
  const config = useConfig();
  const demo = config.data?.demo;
  const presets = timingPresets(demo);
  const pc = usePublicClient();
  const navigate = useNavigate();
  const problem = validate(f, now);

  const create = useAction(async () => {
    if (!client || !config.data || !pc)
      throw new Error("The service is unavailable right now. Please try again.");
    // "Right away" opens sales a few seconds after the latest block so the next block accepts it.
    const latest = Number((await pc.getBlock({ blockTag: "latest" })).timestamp);
    const err = validate(f, latest);
    if (err) throw new Error(err);
    const cfg = {
      name: f.name.trim(),
      venue: f.venue.trim(),
      saleStart: BigInt(f.openNow ? latest + 3 : fromLocal(f.saleStart)),
      doorsOpen: BigInt(fromLocal(f.doorsOpen)),
      start: BigInt(fromLocal(f.start)),
      end: BigInt(fromLocal(f.end)),
      supply: Number(f.supply),
      faceValue: parseUsd(f.face),
      markupCapBps: Math.round(Number(f.cap) * 100),
      resaleFeeBps: Math.round(Number(f.fee) * 100),
      limitPerAccount: Number(f.limit),
    };
    const r = await client.send(actions.createEvent(config.data.contracts, cfg));
    const id = await eventIdFromTx(pc, config.data.contracts.events, r.txHash);
    navigate(`/organizer/events/${id}`);
  });

  const field = (k: keyof Form, label: string, type = "text", extra: Record<string, unknown> = {}) => (
    <div>
      <label className="label" htmlFor={k}>
        {label}
      </label>
      <input
        id={k}
        className="input"
        type={type}
        value={f[k] as string}
        onChange={(e) => {
          if ((TIME_FIELDS as readonly string[]).includes(k)) setTimesEdited(true);
          setF({ ...f, [k]: e.target.value });
        }}
        {...extra}
      />
    </div>
  );

  return (
    <Page title="Create event">
      <form
        className="card grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          void create.run();
        }}
      >
        {presets.length > 0 && (
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="label">Demo timings</legend>
            <div className="flex flex-wrap gap-2">
              {presets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={preset?.id === p.id}
                  className={preset?.id === p.id ? "btn-primary" : "btn-secondary"}
                  onClick={() => {
                    setPreset(p);
                    setTimesEdited(false);
                    setF((x) => ({ ...x, ...presetTimes(p, now) }));
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <p className="muted text-sm">
              On the demo, phases last minutes so you can watch the whole event: sales open now, the show
              starts when doors open, and revenue can be withdrawn{" "}
              {Math.round((demo?.settlementSeconds ?? 0) / 60)} min after the end.
            </p>
          </fieldset>
        )}
        {field("name", "Event name")}
        {field("venue", "Venue")}
        <div className="sm:col-span-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={f.openNow}
              onChange={(e) => setF({ ...f, openNow: e.target.checked })}
            />
            Open sales right away
          </label>
        </div>
        {!f.openNow && field("saleStart", "Sales open", "datetime-local")}
        {field("doorsOpen", "Doors open (resale closes)", "datetime-local")}
        {field("start", "Starts", "datetime-local")}
        {field("end", "Ends", "datetime-local")}
        {field("supply", "Tickets", "number", { min: 1, max: 1000 })}
        {field("face", "Face value ($)", "text", { inputMode: "decimal" })}
        {field("cap", "Maximum resale markup (%)", "number", { min: 0, max: 100, step: "0.01" })}
        {field("fee", "Your resale fee (%)", "number", { min: 0, max: 20, step: "0.01" })}
        {field("limit", "Purchase limit per account", "number", { min: 1, max: 10 })}
        <div className="space-y-2 sm:col-span-2">
          <Notice kind="info">
            Once sales open, the face value, markup cap, fee, supply and purchase limit can never change.
          </Notice>
          {problem && <Notice kind="error">{problem}</Notice>}
          {create.error && <Notice kind="error">{create.error}</Notice>}
          <button type="submit" className="btn-primary" disabled={!!problem || create.busy || !client}>
            {create.busy ? "Publishing..." : "Publish event"}
          </button>
        </div>
      </form>
    </Page>
  );
}
