import {
  type Browser,
  type BrowserContext,
  test as base,
  type CDPSession,
  expect,
  type Page,
} from "@playwright/test";
import { E2E } from "./playwright.config";

export { E2E, expect };

/** Chromium virtual platform authenticator with user verification (stands in for Touch ID / Windows Hello). */
export async function addVirtualAuthenticator(context: BrowserContext, page: Page): Promise<CDPSession> {
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return cdp;
}

async function rpc(method: string, params: unknown[] = []) {
  const res = await fetch(E2E.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return ((await res.json()) as { result: unknown }).result;
}

/** Chain helpers for tests (time travel on the E2E anvil). */
export const chain = {
  rpc,
  async now(): Promise<number> {
    const b = (await rpc("eth_getBlockByNumber", ["latest", false])) as { timestamp: string };
    return Number(BigInt(b.timestamp));
  },
  async warpTo(t: number) {
    const now = await this.now();
    await rpc("evm_setNextBlockTimestamp", [Math.max(t, now + 1)]);
    await rpc("evm_mine");
  },
};

type Fixtures = { passkeyPage: Page };

/** A page with its own virtual authenticator (one fan). Open more contexts for more fans. */
export const test = base.extend<Fixtures>({
  passkeyPage: async ({ context, page }, use) => {
    await addVirtualAuthenticator(context, page);
    await use(page);
  },
});

/** Sign up a new fan with a passkey on `page` and land on the balance screen. */
export async function signUp(page: Page, name: string) {
  await page.goto("/signin");
  await page.getByLabel(/your name/i).fill(name);
  await page.getByRole("button", { name: "Create a passkey" }).click();
  await expect(page.getByRole("heading", { name: "Your balance" })).toBeVisible();
}

export async function getDemoMoney(page: Page) {
  await page.goto("/money");
  const before = await page.getByTestId("balance").textContent();
  await page.getByRole("button", { name: "Get demo money" }).click();
  await expect(page.getByText("$500 added.")).toBeVisible();
  return before;
}

export const FORBIDDEN_WORDS = /\b(wallet|seed phrase|seed|gas|mnemonic|private key|metamask)\b/i;

/** A separate browser context with its own virtual authenticator: one more person. */
export async function newPerson(browser: Browser, name: string, opts: { money?: boolean } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await addVirtualAuthenticator(context, page);
  await signUp(page, name);
  if (opts.money) await getDemoMoney(page);
  return { context, page };
}

export async function accountId(page: Page): Promise<string> {
  await page.goto("/money");
  return ((await page.getByTestId("account-id").textContent()) ?? "").trim();
}

export type EventForm = {
  name: string;
  venue?: string;
  supply?: number;
  face?: string;
  cap?: string;
  fee?: string;
  limit?: number;
};

/** Become organizer (if needed), publish an event that opens sales right away, wait for it to be on sale. */
export async function createEvent(page: Page, f: EventForm): Promise<string> {
  await page.goto("/organizer");
  const become = page.getByRole("button", { name: "Become an organizer" });
  const create = page.getByRole("link", { name: "Create event" });
  await expect(become.or(create)).toBeVisible();
  if (await become.isVisible()) {
    await become.click();
    await expect(create).toBeVisible();
  }
  await create.click();
  await page.getByLabel("Event name").fill(f.name);
  await page.getByLabel("Venue").fill(f.venue ?? "Demo Hall");
  if (f.supply !== undefined) await page.getByLabel("Tickets").fill(String(f.supply));
  if (f.face !== undefined) await page.getByLabel("Face value ($)").fill(f.face);
  if (f.cap !== undefined) await page.getByLabel("Maximum resale markup (%)").fill(f.cap);
  if (f.fee !== undefined) await page.getByLabel("Your resale fee (%)").fill(f.fee);
  if (f.limit !== undefined) await page.getByLabel("Purchase limit per account").fill(String(f.limit));
  await page.getByRole("button", { name: "Publish event" }).click();
  await page.waitForURL(/\/organizer\/events\/\d+$/);
  const id = page.url().split("/").pop() as string;
  // Sales open a few seconds after publishing; make sure the chain is there.
  // The read model catches up a moment after the transaction lands.
  await expect
    .poll(() =>
      apiGet(`/events/${id}`).then(
        () => true,
        () => false,
      ),
    )
    .toBe(true);
  const ev = await apiGet<{ saleStart: number }>(`/events/${id}`);
  await chain.warpTo(ev.saleStart);
  await expect.poll(async () => (await apiGet<{ phase: string }>(`/events/${id}`)).phase).toBe("OnSale");
  return id;
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(`${E2E.apiUrl}${path}`);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return (await res.json()) as T;
}

/** Move chain time to an event's doors-open, end, or settlement time (like `bun run time:*`). */
export async function eventTime(eventId: string, phase: "doors" | "end" | "settle") {
  const ev = await apiGet<{ doorsOpen: number; end: number }>(`/events/${eventId}`);
  const target = phase === "doors" ? ev.doorsOpen : phase === "end" ? ev.end : ev.end + 86_400;
  await chain.warpTo(target);
  const want = phase === "doors" ? "DoorsOpen" : phase === "end" ? "Ended" : "Settled";
  await expect.poll(async () => (await apiGet<{ phase: string }>(`/events/${eventId}`)).phase).toBe(want);
}

export async function buy(page: Page, eventId: string, qty: number) {
  await page.goto(`/events/${eventId}`);
  await page.getByLabel("Quantity").fill(String(qty));
  await page.getByRole("button", { name: /^Buy for/ }).click();
  await expect(page.getByText("Done! Your tickets are in My tickets.")).toBeVisible();
}

/** Open the first ticket of an event in My tickets. */
export async function openTicket(page: Page, eventName: string, index = 0) {
  await page.goto("/tickets");
  await page.getByTestId("ticket").filter({ hasText: eventName }).nth(index).click();
  await page.waitForURL(/\/tickets\/\d+$/);
  return page.url().split("/").pop() as string;
}
