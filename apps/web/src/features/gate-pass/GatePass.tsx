import { buildCode, type Delegation, encodeCode, signDelegation, WINDOW_SECONDS } from "@catraca/shared/gate";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import type { Address } from "viem";
import { api, useConfig } from "../../lib/api";
import type { ApiEvent, ApiTicket } from "../../lib/data";
import { browserSigner } from "../../lib/passkey";
import { useSession } from "../../lib/session";
import { errorText, Notice, useAction } from "../../lib/ui";
import { getDeviceKey } from "./deviceKey";

type Stored = { delegation: Delegation; uploaded: boolean };
const storeKey = (account: string, eventId: string) =>
  `catraca.delegation.${account.toLowerCase()}.${eventId}`;

function loadDelegation(account: string, eventId: string): Stored | null {
  return JSON.parse(localStorage.getItem(storeKey(account, eventId)) ?? "null");
}

/** Rotating, device-signed gate code. Works with no network once the device key is authorized. */
export function GatePass({
  ticket,
  event,
}: {
  ticket: ApiTicket;
  event: Pick<ApiEvent, "id" | "end"> | null;
}) {
  const { address, passkey } = useSession();
  const config = useConfig();
  const [stored, setStored] = useState<Stored | null>(() =>
    address ? loadDelegation(address, ticket.eventId) : null,
  );
  const [code, setCode] = useState<string>("");
  const [qr, setQr] = useState<string>("");
  const [secondsLeft, setSecondsLeft] = useState(WINDOW_SECONDS);
  const [error, setError] = useState<string | null>(null);

  const authorize = useAction(async () => {
    if (!address || !passkey || !config.data || !event)
      throw new Error("Open this ticket once while online first.");
    const device = await getDeviceKey();
    const delegation = await signDelegation(
      {
        chainId: config.data.chainId,
        account: address as Address,
        eventId: BigInt(ticket.eventId),
        deviceKey: device.publicKey,
        expiresAt: event.end,
      },
      (c) => browserSigner(passkey).sign(c),
    );
    let uploaded = false;
    try {
      await api("/delegations", { method: "POST", body: JSON.stringify(delegation) });
      uploaded = true;
    } catch {
      // Offline: the delegation travels inside the QR instead.
    }
    const s = { delegation, uploaded };
    localStorage.setItem(storeKey(address, ticket.eventId), JSON.stringify(s));
    setStored(s);
  });

  // Retry a pending upload when back online so the QR gets smaller.
  useEffect(() => {
    if (!stored || stored.uploaded || !address) return;
    const retry = () =>
      api("/delegations", { method: "POST", body: JSON.stringify(stored.delegation) })
        .then(() => {
          const s = { ...stored, uploaded: true };
          localStorage.setItem(storeKey(address, ticket.eventId), JSON.stringify(s));
          setStored(s);
        })
        .catch(() => undefined);
    window.addEventListener("online", retry);
    void retry();
    return () => window.removeEventListener("online", retry);
  }, [stored, address, ticket.eventId]);

  useEffect(() => {
    if (!stored || !address) return;
    const chainId = config.data?.chainId ?? 31337;
    let lastWindow = -1;
    let cancelled = false;
    const tick = async () => {
      const now = Math.floor(Date.now() / 1000);
      setSecondsLeft(WINDOW_SECONDS - (now % WINDOW_SECONDS));
      const w = Math.floor(now / WINDOW_SECONDS);
      if (w === lastWindow) return;
      lastWindow = w;
      try {
        const device = await getDeviceKey();
        const c = await buildCode({
          chainId,
          eventId: BigInt(ticket.eventId),
          tokenId: BigInt(ticket.tokenId),
          account: address as Address,
          now,
          device,
          delegation: stored.uploaded ? undefined : stored.delegation,
        });
        const text = encodeCode(c);
        const url = await QRCode.toDataURL(text, { errorCorrectionLevel: "M", margin: 1, width: 320 });
        if (!cancelled) {
          setCode(text);
          setQr(url);
        }
      } catch (e) {
        setError(errorText(e));
      }
    };
    void tick();
    const t = setInterval(tick, 1000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, [stored, address, ticket.eventId, ticket.tokenId, config.data?.chainId]);

  if (!stored) {
    return (
      <div className="space-y-3 text-center">
        <p className="muted">
          Set up your gate pass once for this event. Your phone will make a new code every 30 seconds.
        </p>
        <button
          type="button"
          className="btn-primary"
          onClick={() => authorize.run()}
          disabled={authorize.busy}
        >
          {authorize.busy ? "Waiting for passkey..." : "Show gate pass"}
        </button>
        {authorize.error && <Notice kind="error">{authorize.error}</Notice>}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-2">
      {qr ? (
        <img src={qr} alt="Gate code" className="h-72 w-72 rounded-lg bg-white p-2" data-testid="gate-qr" />
      ) : (
        <div className="h-72 w-72 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
      )}
      <p className="muted">New code in {secondsLeft}s · screenshots stop working</p>
      <details className="w-full text-center">
        <summary className="cursor-pointer text-sm text-indigo-600 dark:text-indigo-400">
          Show code as text
        </summary>
        <code
          className="block break-all rounded bg-slate-100 p-2 text-xs dark:bg-slate-800"
          data-testid="gate-code"
        >
          {code}
        </code>
      </details>
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}
