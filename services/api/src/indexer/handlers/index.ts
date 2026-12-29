import type { Deployments } from "@catraca/shared/config";
import { zeroAddress } from "viem";
import type { LogHandler } from "../indexer";
import { entryPointHandler } from "./entrypoint";
import { eventsHandler } from "./events";
import { gateHandler } from "./gate";
import { marketplaceHandler } from "./marketplace";
import { ticketHandler } from "./ticket";

/** All contract log handlers for a deployment. */
export function buildHandlers(d: Deployments): LogHandler[] {
  if (d.events === zeroAddress) return [];
  return [
    eventsHandler(d.events),
    ticketHandler(d.ticket, d.marketplace),
    marketplaceHandler(d.marketplace),
    gateHandler(d.gate),
    entryPointHandler(d.entryPoint, d.paymaster),
  ];
}
