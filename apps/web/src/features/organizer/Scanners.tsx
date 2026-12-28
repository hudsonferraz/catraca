import { actions } from "@catraca/shared/actions";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type Address, isAddress } from "viem";
import { useConfig } from "../../lib/api";
import { useSession } from "../../lib/session";
import { Notice, useAction } from "../../lib/ui";

/** Authorize / revoke gate scanner devices for one event (FR-023). */
export function Scanners({ eventId, scanners }: { eventId: string; scanners: { address: string }[] }) {
  const { client } = useSession();
  const config = useConfig();
  const qc = useQueryClient();
  const [id, setId] = useState("");
  const set = useAction(async (scanner: string, allowed: boolean) => {
    if (!client || !config.data) throw new Error("Please try again.");
    if (!isAddress(scanner)) throw new Error("Enter the scanner ID shown on the gate device (0x...).");
    await client.send(
      actions.setScanner(config.data.contracts, BigInt(eventId), scanner as Address, allowed),
    );
    setId("");
    await qc.invalidateQueries({ queryKey: ["dashboard"] });
  });
  return (
    <div className="space-y-3">
      <h2 className="text-lg font-semibold">Gate scanners</h2>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void set.run(id, true);
        }}
      >
        <label className="sr-only" htmlFor="scanner-id">
          Scanner ID
        </label>
        <input
          id="scanner-id"
          className="input flex-1 font-mono"
          placeholder="Scanner ID (0x...)"
          value={id}
          onChange={(e) => setId(e.target.value.trim())}
        />
        <button type="submit" className="btn-primary" disabled={set.busy || !client}>
          Authorize scanner
        </button>
      </form>
      {set.error && <Notice kind="error">{set.error}</Notice>}
      <ul className="space-y-1" data-testid="scanner-list">
        {scanners.map((s) => (
          <li key={s.address} className="flex items-center justify-between gap-2">
            <span className="truncate font-mono text-sm">{s.address}</span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => set.run(s.address, false)}
              disabled={set.busy}
            >
              Revoke
            </button>
          </li>
        ))}
        {scanners.length === 0 && <li className="muted">No scanners authorized.</li>}
      </ul>
    </div>
  );
}
