import { type Abi, decodeErrorResult, type Hex } from "viem";
import {
  catracaAccountAbi,
  catracaEventsAbi,
  catracaGateAbi,
  catracaMarketplaceAbi,
  catracaPaymasterAbi,
  catracaTicketAbi,
  entryPointAbi,
  mockUsdAbi,
} from "./abis";

const ALL_ERRORS = [
  ...mockUsdAbi,
  ...catracaTicketAbi,
  ...catracaEventsAbi,
  ...catracaMarketplaceAbi,
  ...catracaGateAbi,
  ...catracaPaymasterAbi,
  ...catracaAccountAbi,
  ...entryPointAbi,
].filter((x) => (x as { type: string }).type === "error") as Abi;

/** Plain-language messages; no wallet, gas or chain jargon (SC-001). */
export const FRIENDLY: Record<string, string> = {
  FaucetLimit: "You already claimed today's demo money. Come back tomorrow.",
  DailyLimit: "Too many actions today. Please try again tomorrow.",
  NotCatracaAccount: "This account is not a Catraca account.",
  NotOrganizer: "Become an organizer first.",
  InvalidConfig: "Some event details are not valid.",
  ConfigLocked: "Sales have opened, so the event rules can no longer change.",
  NotOnSale: "Tickets are not on sale right now.",
  SoldOut: "Sold out.",
  LimitExceeded: "Purchase limit reached for this event.",
  ERC20InsufficientBalance: "Not enough balance. Get demo money first.",
  ERC20InsufficientAllowance: "Payment was not approved. Please try again.",
  CannotCancel: "This event can no longer be cancelled.",
  NotSettled: "Proceeds unlock 24 hours after the event ends.",
  EventCancelled: "This event was cancelled.",
  NotCancelled: "This event is not cancelled.",
  AlreadyWithdrawn: "Proceeds were already withdrawn.",
  PriceAboveCap: "That price is above the maximum resale price.",
  ResaleClosed: "Resale is closed for this event.",
  NotHolder: "You do not hold this ticket.",
  NotSeller: "Only the seller can cancel this listing.",
  ListingNotFound: "This ticket is no longer available.",
  SelfPurchase: "You cannot buy your own listing.",
  TransferLocked: "Tickets can only change hands through the Catraca marketplace until the event ends.",
  ScannerNotAuthorized: "This scanner is not authorized for the event.",
  BadSignature: "The signature is not valid.",
  NotTicketOwner: "You do not hold this ticket.",
};

export type DecodedError = { name: string; args: readonly unknown[] };

export function decodeCatracaError(data: Hex | undefined): DecodedError | null {
  if (!data || data.length < 10) return null;
  try {
    const d = decodeErrorResult({ abi: ALL_ERRORS, data });
    return { name: d.errorName, args: (d.args ?? []) as readonly unknown[] };
  } catch {
    return null;
  }
}

export function friendlyMessage(name: string): string {
  return FRIENDLY[name] ?? "Something went wrong. Please try again.";
}
