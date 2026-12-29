import { ticketLabel } from "@catraca/shared/actions";
import {
  admissionsTypedData,
  createState,
  type GateSnapshot,
  recordAdmission,
  snapshotMessage,
  VERDICT_TEXT,
  type VerifyResult,
  verifyCode,
  verifySnapshot,
} from "@catraca/shared/gate";
import QrScanner from "qr-scanner";
import { useCallback, useEffect, useRef, useState } from "react";
import { type PrivateKeyAccount, privateKeyToAccount } from "viem/accounts";
import { api, useConfig } from "../../lib/api";
import { cameraError, probeCamera } from "../../lib/camera";
import { errorText, formatTime, Notice, Page } from "../../lib/ui";
import { getScannerKey, lastEvent, loadData, type ScannerData, saveData, saveLastEvent } from "./store";

const wallNow = () => Math.floor(Date.now() / 1000);

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

export function Scanner() {
  const config = useConfig();
  const online = useOnline();
  const [account, setAccount] = useState<PrivateKeyAccount | null>(null);
  const [eventId, setEventId] = useState("");
  const [data, setData] = useState<ScannerData | null>(null);
  const [paste, setPaste] = useState("");
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [message, setMessage] = useState<{ kind: "error" | "success" | "info"; text: string } | null>(null);
  const [camera, setCamera] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const syncing = useRef(false);

  useEffect(() => {
    void getScannerKey().then((k) => setAccount(privateKeyToAccount(k)));
    void lastEvent().then(async (id) => {
      if (!id) return;
      setEventId(id);
      const d = await loadData(id);
      if (d) setData(d);
    });
  }, []);

  const loadSnapshot = async () => {
    setMessage(null);
    if (!account || !/^\d+$/.test(eventId)) {
      setMessage({ kind: "error", text: "Enter the event number." });
      return;
    }
    try {
      const ts = wallNow();
      const sig = await account.signMessage({ message: snapshotMessage(eventId, ts) });
      const raw = await api<GateSnapshot>(`/events/${eventId}/snapshot`, {
        headers: { "x-scanner": account.address, "x-ts": String(ts), "x-sig": sig },
      });
      const snapshot = verifySnapshot(raw, raw.takenAt);
      const prev = await loadData(eventId);
      const d: ScannerData = {
        snapshot,
        chainOffset: raw.takenAt - wallNow(),
        used: prev?.used ?? [],
        seen: prev?.seen ?? [],
        pending: prev?.pending ?? [],
      };
      await saveData(eventId, d);
      await saveLastEvent(eventId);
      setData(d);
      setMessage({
        kind: "success",
        text: `Holder list loaded: ${snapshot.holders.length} tickets. You can go offline.`,
      });
    } catch (e) {
      setMessage({ kind: "error", text: errorText(e) });
    }
  };

  const check = useCallback(
    async (text: string) => {
      if (!data) return;
      const now = wallNow();
      const state = createState(data.snapshot, { used: data.used, seen: data.seen });
      const r = verifyCode(text, data.snapshot, state, now, now + data.chainOffset);
      setResult(r);
      const adm = recordAdmission(state, r, now + data.chainOffset);
      if (adm) {
        const next: ScannerData = {
          ...data,
          used: [...state.used.entries()],
          seen: [...state.seen],
          pending: [...data.pending, adm],
        };
        await saveData(data.snapshot.eventId, next);
        setData(next);
      }
    },
    [data],
  );

  const sync = useCallback(async () => {
    if (!data || !account || !config.data || data.pending.length === 0 || syncing.current) return;
    syncing.current = true;
    try {
      const batch = data.pending;
      const nonce = BigInt(Date.now());
      const sig = await account.signTypedData(
        admissionsTypedData({
          chainId: config.data.chainId,
          gate: config.data.contracts.gate,
          eventId: BigInt(data.snapshot.eventId),
          tokenIds: batch.map((b) => BigInt(b.tokenId)),
          times: batch.map((b) => BigInt(b.time)),
          nonce,
        }),
      );
      const r = await api<{ recorded: number; duplicates: number }>("/admissions", {
        method: "POST",
        body: JSON.stringify({
          eventId: data.snapshot.eventId,
          tokenIds: batch.map((b) => b.tokenId),
          times: batch.map((b) => b.time),
          nonce: nonce.toString(),
          sig,
        }),
      });
      const latest = (await loadData(data.snapshot.eventId)) ?? data;
      const next = {
        ...latest,
        pending: latest.pending.filter((p) => !batch.some((b) => b.tokenId === p.tokenId)),
      };
      await saveData(data.snapshot.eventId, next);
      setData(next);
      setMessage({
        kind: "success",
        text: `Synced ${batch.length} admissions (${r.recorded} recorded, ${r.duplicates} flagged as duplicates).`,
      });
    } catch (e) {
      setMessage({ kind: "error", text: `Not synced yet: ${errorText(e)}` });
    } finally {
      syncing.current = false;
    }
  }, [data, account, config.data]);

  // Sync as soon as we are back online, and keep retrying while admissions are pending
  // (the network often flaps at a venue gate).
  const pendingCount = data?.pending.length ?? 0;
  useEffect(() => {
    if (!online || pendingCount === 0) return;
    void sync();
    const t = setInterval(() => void sync(), 5000);
    return () => clearInterval(t);
  }, [online, pendingCount, sync]);

  useEffect(() => {
    if (!camera || !video.current) return;
    const s = new QrScanner(video.current, (r) => void check(r.data), {
      returnDetailedScanResult: true,
      maxScansPerSecond: 3,
      preferredCamera: "environment",
    });
    const env = { secure: window.isSecureContext, hasMediaDevices: !!navigator.mediaDevices?.getUserMedia };
    void (env.secure && env.hasMediaDevices ? probeCamera() : Promise.reject(new Error("no camera API")))
      .then(() => s.start())
      .catch((e: unknown) => setMessage({ kind: "error", text: cameraError(e, env) }));
    return () => {
      s.stop();
      s.destroy();
    };
  }, [camera, check]);

  const ok = result?.verdict === "ADMITTED";
  return (
    <Page title="Gate scanner" actions={<span className="muted">{online ? "Online" : "Offline"}</span>}>
      <div className="card space-y-2">
        <p className="muted">Scanner ID - give this to the organizer to authorize this device:</p>
        <p className="break-all font-mono text-sm" data-testid="scanner-id">
          {account?.address ?? "..."}
        </p>
      </div>

      <form
        className="card flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void loadSnapshot();
        }}
      >
        <div>
          <label className="label" htmlFor="event-id">
            Event number
          </label>
          <input
            id="event-id"
            className="input w-32"
            value={eventId}
            onChange={(e) => setEventId(e.target.value.trim())}
          />
        </div>
        <button type="submit" className="btn-primary">
          Load holder list
        </button>
        {data && (
          <p className="muted w-full">
            Event {data.snapshot.eventId}: {data.snapshot.holders.length} tickets · loaded{" "}
            {formatTime(data.snapshot.takenAt)} · {data.pending.length} admissions waiting to sync
          </p>
        )}
      </form>

      {message && <Notice kind={message.kind}>{message.text}</Notice>}

      {data && (
        <div className="card space-y-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={() => setCamera(!camera)}>
              {camera ? "Stop camera" : "Scan with camera"}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => sync()}
              disabled={!online || data.pending.length === 0}
            >
              Sync now
            </button>
          </div>
          {camera && (
            // biome-ignore lint/a11y/useMediaCaption: live camera preview has no audio
            <video ref={video} className="w-full rounded-lg" />
          )}
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void check(paste);
              setPaste("");
            }}
          >
            <label className="label" htmlFor="paste">
              Paste code
            </label>
            <textarea
              id="paste"
              className="input h-20 font-mono text-xs"
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
            />
            <button type="submit" className="btn-primary">
              Check code
            </button>
          </form>
        </div>
      )}

      {result && (
        <div
          role="status"
          data-testid="verdict"
          data-verdict={result.verdict}
          className={`rounded-xl p-6 text-center text-white ${ok ? "bg-emerald-600" : "bg-rose-600"}`}
        >
          <p className="text-3xl font-bold">{VERDICT_TEXT[result.verdict]}</p>
          {result.code && <p className="mt-1">Ticket {ticketLabel(result.code.tokenId)}</p>}
          {result.firstAdmittedAt !== undefined && (
            <p className="mt-1">First admitted {formatTime(result.firstAdmittedAt)}</p>
          )}
        </div>
      )}
    </Page>
  );
}
