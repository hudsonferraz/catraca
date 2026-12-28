import { catracaEventsAbi } from "@catraca/shared/abis";
import type { Phase } from "@catraca/shared/actions";
import { useQuery } from "@tanstack/react-query";
import { createPublicClient, http, type PublicClient } from "viem";
import { api, POLL_MS, useConfig } from "./api";
import { useSession } from "./session";

export type ApiEvent = {
  id: string;
  organizer: string;
  name: string;
  venue: string;
  saleStart: number;
  doorsOpen: number;
  start: number;
  end: number;
  supply: number;
  sold: number;
  remaining: number;
  refunded: number;
  faceValue: string;
  markupCapBps: number;
  resaleFeeBps: number;
  limitPerAccount: number;
  maxResalePrice: string;
  phase: Phase;
  cancelled: boolean;
  withdrawn: boolean;
  proceedsHeld: string;
};

export type ApiTicket = {
  tokenId: string;
  eventId: string;
  eventName: string;
  venue: string;
  start: number;
  phase: Phase;
  state: "held" | "listed" | "used" | "collectible" | "refunded";
  listedPrice: string | null;
  attended: boolean;
  admittedAt: number | null;
};

export type Listing = { tokenId: string; price: string; listedAt: number };
export type Resale = {
  tokenId: string;
  price: string;
  fee: string;
  maxAllowed: string;
  withinCap: boolean;
  time: number;
};

export const useEvents = () =>
  useQuery({ queryKey: ["events"], queryFn: () => api<ApiEvent[]>("/events"), refetchInterval: POLL_MS });

export const useEvent = (id: string | undefined) =>
  useQuery({
    queryKey: ["event", id],
    enabled: !!id,
    queryFn: () => api<ApiEvent>(`/events/${id}`),
    refetchInterval: POLL_MS,
  });

export const useListings = (id: string | undefined) =>
  useQuery({
    queryKey: ["listings", id],
    enabled: !!id,
    queryFn: () => api<Listing[]>(`/events/${id}/listings`),
    refetchInterval: POLL_MS,
  });

export const useResales = (id: string | undefined) =>
  useQuery({
    queryKey: ["resales", id],
    enabled: !!id,
    queryFn: () => api<Resale[]>(`/events/${id}/resales`),
    refetchInterval: POLL_MS,
  });

const TICKETS_CACHE = "catraca.tickets";

/** My tickets; cached locally so the gate pass still opens with no signal. */
export function useMyTickets() {
  const { address } = useSession();
  return useQuery({
    queryKey: ["tickets", address],
    enabled: !!address,
    refetchInterval: POLL_MS,
    queryFn: async () => {
      try {
        const t = await api<ApiTicket[]>(`/accounts/${address}/tickets`);
        localStorage.setItem(TICKETS_CACHE, JSON.stringify({ address, tickets: t }));
        return t;
      } catch (e) {
        const cached = JSON.parse(localStorage.getItem(TICKETS_CACHE) ?? "null") as {
          address: string;
          tickets: ApiTicket[];
        } | null;
        if (cached && cached.address === address) return cached.tickets;
        throw e;
      }
    },
  });
}

export function usePublicClient(): PublicClient | null {
  const config = useConfig();
  if (!config.data) return null;
  return createPublicClient({ transport: http(config.data.rpcUrl) }) as PublicClient;
}

/** Chain time (anvil can be moved forward for demos), polled. */
export function useChainNow() {
  const config = useConfig();
  return useQuery({
    queryKey: ["chainNow"],
    enabled: !!config.data,
    refetchInterval: POLL_MS,
    queryFn: async () => {
      const c = config.data;
      if (!c) return Math.floor(Date.now() / 1000);
      const pc = createPublicClient({ transport: http(c.rpcUrl) });
      return Number((await pc.getBlock({ blockTag: "latest" })).timestamp);
    },
  });
}

export function useIsOrganizer() {
  const config = useConfig();
  const { address } = useSession();
  return useQuery({
    queryKey: ["isOrganizer", address],
    enabled: !!config.data && !!address,
    queryFn: async () => {
      const c = config.data;
      if (!c || !address) return false;
      const pc = createPublicClient({ transport: http(c.rpcUrl) });
      return pc.readContract({
        address: c.contracts.events,
        abi: catracaEventsAbi,
        functionName: "isOrganizer",
        args: [address],
      });
    },
  });
}
