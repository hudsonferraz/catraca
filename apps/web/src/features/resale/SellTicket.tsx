import { actions } from "@catraca/shared/actions";
import { formatUsd, parseUsd, sellerProceeds } from "@catraca/shared/money";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useConfig } from "../../lib/api";
import type { ApiEvent, ApiTicket } from "../../lib/data";
import { useSession } from "../../lib/session";
import { Notice, usd, useAction } from "../../lib/ui";

export function SellTicket({ ticket, event }: { ticket: ApiTicket; event: ApiEvent }) {
  const { client } = useSession();
  const config = useConfig();
  const qc = useQueryClient();
  const [price, setPrice] = useState(formatUsd(BigInt(event.maxResalePrice)));
  const max = BigInt(event.maxResalePrice);
  let parsed: bigint | null = null;
  let inputError: string | null = null;
  try {
    parsed = parseUsd(price);
    if (parsed > max) inputError = `The maximum resale price is ${usd(max)}.`;
  } catch (e) {
    inputError = (e as Error).message;
  }

  const list = useAction(async () => {
    if (!client || !config.data || parsed === null) throw new Error("Please try again.");
    await client.send(actions.list(config.data.contracts, BigInt(ticket.tokenId), parsed));
    await qc.invalidateQueries();
  });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void list.run();
      }}
    >
      <h2 className="text-lg font-semibold">Sell this ticket</h2>
      <label className="label" htmlFor="price">
        Price (maximum {usd(max)})
      </label>
      <input
        id="price"
        className="input"
        inputMode="decimal"
        value={price}
        onChange={(e) => setPrice(e.target.value)}
      />
      {parsed !== null && !inputError && (
        <p className="muted">
          You receive {usd(sellerProceeds(parsed, event.resaleFeeBps))} after the organizer's{" "}
          {event.resaleFeeBps / 100}% fee.
        </p>
      )}
      {inputError && <Notice kind="error">{inputError}</Notice>}
      <button type="submit" className="btn-primary" disabled={list.busy || !client || !!inputError}>
        {list.busy ? "Listing..." : "List for resale"}
      </button>
      {list.error && <Notice kind="error">{list.error}</Notice>}
    </form>
  );
}
