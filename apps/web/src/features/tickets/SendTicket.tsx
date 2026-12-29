import { actions } from "@catraca/shared/actions";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type Address, isAddress } from "viem";
import { useConfig } from "../../lib/api";
import type { ApiTicket } from "../../lib/data";
import { useSession } from "../../lib/session";
import { Notice, useAction } from "../../lib/ui";

/** After the event ends a ticket is a collectible that can be sent to anyone (US6). */
/** `onSent` lets the page keep showing a confirmation after the ticket has left this account. */
export function SendTicket({ ticket, onSent }: { ticket: ApiTicket; onSent: (to: Address) => void }) {
  const { client, address } = useSession();
  const config = useConfig();
  const qc = useQueryClient();
  const [to, setTo] = useState("");
  const send = useAction(async () => {
    if (!client || !config.data || !address) throw new Error("Please try again.");
    if (!isAddress(to)) throw new Error("Enter a Catraca account address (0x...).");
    await client.send(
      actions.sendTicket(config.data.contracts, address, to as Address, BigInt(ticket.tokenId)),
    );
    onSent(to as Address);
    await qc.invalidateQueries();
  });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void send.run();
      }}
    >
      <h2 className="text-lg font-semibold">Send as a keepsake</h2>
      <label className="label" htmlFor="to">
        Recipient's Catraca account
      </label>
      <input
        id="to"
        className="input font-mono"
        value={to}
        onChange={(e) => setTo(e.target.value.trim())}
        placeholder="0x..."
      />
      <button type="submit" className="btn-primary" disabled={send.busy || !client}>
        {send.busy ? "Sending..." : "Send ticket"}
      </button>
      {send.error && <Notice kind="error">{send.error}</Notice>}
    </form>
  );
}
