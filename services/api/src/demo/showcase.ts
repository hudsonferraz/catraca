import { catracaEventsAbi } from "@catraca/shared/abis";
import { type EventConfigInput, eventIdFromTx } from "@catraca/shared/actions";
import type { Account, WalletClient } from "viem";
import type { AppContext } from "../context";
import { counts, type EventRow } from "../db/queries";

/** Showcase timings, in seconds (FR-006), and how long a visitor counts as active. */
export const SHOWCASE = {
  /** On sale for 15 minutes. */
  sale: 15 * 60,
  /** Doors open for 10 minutes, then ended. */
  doors: 10 * 60,
  /** A new showcase opens this soon when none is on sale or announced. */
  lead: 30,
  /** Below this much sale time left, the next showcase is announced. */
  minLeft: 5 * 60,
  /** Showcases are only created while a visitor made a request this recently. */
  idleMs: 30 * 60_000,
} as const;

export type ShowcaseRow = EventRow & { sold: number };

/**
 * Decide whether a new showcase is needed (R-06). `rows` are the operator's events.
 * Returns the sale start of the next one, or `null` when the current/next ones are enough.
 */
export function planShowcase(rows: ShowcaseRow[], now: number): { saleStart: number } | null {
  const live = rows.filter((e) => !e.cancelled);
  if (live.some((e) => e.sale_start > now)) return null;
  const onSale = live
    .filter((e) => e.sale_start <= now && now < e.doors_open)
    .sort((a, b) => b.doors_open - a.doors_open)[0];
  if (!onSale) return { saleStart: now + SHOWCASE.lead };
  const soldOut = onSale.sold >= onSale.supply;
  if (!soldOut && onSale.doors_open - now >= SHOWCASE.minLeft) return null;
  return { saleStart: onSale.doors_open };
}

export function showcaseConfig(n: number, saleStart: number): EventConfigInput {
  const doorsOpen = saleStart + SHOWCASE.sale;
  return {
    name: `Catraca Showcase #${n}`,
    venue: "Catraca Demo Hall",
    saleStart: BigInt(saleStart),
    doorsOpen: BigInt(doorsOpen),
    start: BigInt(doorsOpen),
    end: BigInt(doorsOpen + SHOWCASE.doors),
    supply: 50,
    faceValue: 20_000_000n,
    markupCapBps: 1000,
    resaleFeeBps: 500,
    limitPerAccount: 4,
  };
}

/** Time of the last visitor request, in memory only (reset on restart). */
export function createActivity(clock: () => number = Date.now) {
  let last: number | null = null;
  return {
    touch: () => {
      last = clock();
    },
    active: () => last !== null && clock() - last < SHOWCASE.idleMs,
  };
}

export type Activity = ReturnType<typeof createActivity>;

/**
 * Keeps one operator-owned showcase on sale (or announced). The operator becomes an organizer once.
 * An event just created is remembered until the indexer has it, so slow confirmations can't
 * cause a duplicate.
 */
export function createShowcaser(ctx: AppContext, wallet: WalletClient & { account: Account }) {
  const operator = wallet.account.address.toLowerCase();
  const d = ctx.deployments;
  let organizer = false;
  let pendingId: number | null = null;

  async function send(functionName: "becomeOrganizer" | "createEvent", args?: [EventConfigInput]) {
    const hash = await wallet.writeContract({
      account: wallet.account,
      chain: null,
      address: d.events,
      abi: catracaEventsAbi,
      functionName: functionName as "createEvent",
      args: args as [EventConfigInput],
    });
    const receipt = await ctx.client.waitForTransactionReceipt({ hash, pollingInterval: 100 });
    if (receipt.status !== "success") throw new Error(`${functionName} reverted`);
    return hash;
  }

  async function ensure(now: number) {
    const rows = ctx.db
      .query("SELECT * FROM events WHERE organizer = ? ORDER BY id")
      .all(operator) as EventRow[];
    if (pendingId !== null) {
      if (!rows.some((e) => e.id === pendingId)) return;
      pendingId = null;
    }
    const plan = planShowcase(
      rows.map((e) => ({ ...e, sold: counts(ctx.db, e.id).sold })),
      now,
    );
    if (!plan) return;
    if (!organizer) {
      organizer = await ctx.client.readContract({
        address: d.events,
        abi: catracaEventsAbi,
        functionName: "isOrganizer",
        args: [wallet.account.address],
      });
      if (!organizer) await send("becomeOrganizer");
      organizer = true;
    }
    const hash = await send("createEvent", [showcaseConfig(rows.length + 1, plan.saleStart)]);
    pendingId = Number(await eventIdFromTx(ctx.client, d.events, hash));
  }

  return { ensure };
}
