import { type Address, decodeEventLog, encodeFunctionData, type Hex, type PublicClient } from "viem";
import {
  catracaEventsAbi,
  catracaGateAbi,
  catracaMarketplaceAbi,
  catracaTicketAbi,
  mockUsdAbi,
} from "./abis";
import type { Call } from "./account/client";
import type { Deployments } from "./config";

/** Call builders for every user action. Each returns the calls for one batched, sponsored operation. */
export type Contracts = Pick<Deployments, "usd" | "ticket" | "events" | "marketplace" | "gate">;

export type EventConfigInput = {
  name: string;
  venue: string;
  saleStart: bigint;
  doorsOpen: bigint;
  start: bigint;
  end: bigint;
  supply: number;
  faceValue: bigint;
  markupCapBps: number;
  resaleFeeBps: number;
  limitPerAccount: number;
};

export const PHASES = ["Draft", "OnSale", "DoorsOpen", "Ended", "Settled", "Cancelled"] as const;
export type Phase = (typeof PHASES)[number];

const approve = (usd: Address, spender: Address, amount: bigint): Call => ({
  to: usd,
  data: encodeFunctionData({ abi: mockUsdAbi, functionName: "approve", args: [spender, amount] }),
});

export const actions = {
  faucet: (c: Contracts): Call[] => [
    { to: c.usd, data: encodeFunctionData({ abi: mockUsdAbi, functionName: "faucet" }) },
  ],

  becomeOrganizer: (c: Contracts): Call[] => [
    { to: c.events, data: encodeFunctionData({ abi: catracaEventsAbi, functionName: "becomeOrganizer" }) },
  ],

  createEvent: (c: Contracts, cfg: EventConfigInput): Call[] => [
    {
      to: c.events,
      data: encodeFunctionData({ abi: catracaEventsAbi, functionName: "createEvent", args: [cfg] }),
    },
  ],

  updateEvent: (c: Contracts, eventId: bigint, cfg: EventConfigInput): Call[] => [
    {
      to: c.events,
      data: encodeFunctionData({ abi: catracaEventsAbi, functionName: "updateEvent", args: [eventId, cfg] }),
    },
  ],

  buyTickets: (c: Contracts, eventId: bigint, quantity: number, faceValue: bigint): Call[] => [
    approve(c.usd, c.events, faceValue * BigInt(quantity)),
    {
      to: c.events,
      data: encodeFunctionData({ abi: catracaEventsAbi, functionName: "buy", args: [eventId, quantity] }),
    },
  ],

  list: (c: Contracts, tokenId: bigint, price: bigint): Call[] => [
    {
      to: c.marketplace,
      data: encodeFunctionData({ abi: catracaMarketplaceAbi, functionName: "list", args: [tokenId, price] }),
    },
  ],

  cancelListing: (c: Contracts, tokenId: bigint): Call[] => [
    {
      to: c.marketplace,
      data: encodeFunctionData({
        abi: catracaMarketplaceAbi,
        functionName: "cancelListing",
        args: [tokenId],
      }),
    },
  ],

  buyListing: (c: Contracts, tokenId: bigint, price: bigint): Call[] => [
    approve(c.usd, c.marketplace, price),
    {
      to: c.marketplace,
      data: encodeFunctionData({ abi: catracaMarketplaceAbi, functionName: "buy", args: [tokenId] }),
    },
  ],

  cancelEvent: (c: Contracts, eventId: bigint): Call[] => [
    {
      to: c.events,
      data: encodeFunctionData({ abi: catracaEventsAbi, functionName: "cancel", args: [eventId] }),
    },
  ],

  claimRefund: (c: Contracts, tokenId: bigint): Call[] => [
    {
      to: c.events,
      data: encodeFunctionData({ abi: catracaEventsAbi, functionName: "claimRefund", args: [tokenId] }),
    },
  ],

  withdraw: (c: Contracts, eventId: bigint): Call[] => [
    {
      to: c.events,
      data: encodeFunctionData({ abi: catracaEventsAbi, functionName: "withdraw", args: [eventId] }),
    },
  ],

  setScanner: (c: Contracts, eventId: bigint, scanner: Address, allowed: boolean): Call[] => [
    {
      to: c.gate,
      data: encodeFunctionData({
        abi: catracaGateAbi,
        functionName: "setScanner",
        args: [eventId, scanner, allowed],
      }),
    },
  ],

  sendTicket: (c: Contracts, from: Address, to: Address, tokenId: bigint): Call[] => [
    {
      to: c.ticket,
      data: encodeFunctionData({
        abi: catracaTicketAbi,
        functionName: "transferFrom",
        args: [from, to, tokenId],
      }),
    },
  ],
};

/** Event id from the EventCreated log of a createEvent transaction. */
export async function eventIdFromTx(client: PublicClient, events: Address, txHash: Hex): Promise<bigint> {
  const receipt = await client.getTransactionReceipt({ hash: txHash });
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== events.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: catracaEventsAbi, data: log.data, topics: log.topics });
      if (ev.eventName === "EventCreated") return BigInt(ev.args.eventId);
    } catch {
      // other event
    }
  }
  throw new Error("EventCreated not found");
}

export const tokenIdOf = (eventId: bigint, serial: bigint) => (eventId << 64n) | serial;
export const eventOfToken = (tokenId: bigint) => tokenId >> 64n;
export const serialOfToken = (tokenId: bigint) => tokenId & ((1n << 64n) - 1n);

/** Short public label for a ticket ("#12"). */
export const ticketLabel = (tokenId: bigint | string) => `#${serialOfToken(BigInt(tokenId))}`;
