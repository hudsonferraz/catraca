import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Chain, startChain } from "@catraca/shared/testing/chain";
import { type Scenario, scenario } from "@catraca/shared/testing/scenario";
import { privateKeyToAccount } from "viem/accounts";
import type { EventRow } from "../db/queries";
import { startKeeper } from "../keeper/keeper";
import { createTestApp, type TestApp } from "../testing";
import { runtimeSettings } from "./settings";
import { createActivity, planShowcase, SHOWCASE, type ShowcaseRow, showcaseConfig } from "./showcase";

const NOW = 1_000_000;

function row(over: Partial<EventRow> & { sold?: number } = {}): ShowcaseRow {
  const saleStart = over.sale_start ?? NOW - 60;
  const doorsOpen = over.doors_open ?? saleStart + SHOWCASE.sale;
  return {
    id: 1,
    organizer: "0xop",
    name: "Catraca Showcase #1",
    venue: "Catraca Demo Hall",
    sale_start: saleStart,
    doors_open: doorsOpen,
    start: doorsOpen,
    end: doorsOpen + SHOWCASE.doors,
    supply: 50,
    face: "20000000",
    cap_bps: 1000,
    fee_bps: 500,
    limit_per_account: 4,
    cancelled: 0,
    withdrawn: 0,
    sold: 0,
    ...over,
  };
}

describe("planShowcase", () => {
  test("creates one, opening shortly, when none is on sale or announced", () => {
    expect(planShowcase([], NOW)).toEqual({ saleStart: NOW + SHOWCASE.lead });
    const ended = row({ sale_start: NOW - 3_000 });
    expect(planShowcase([ended], NOW)).toEqual({ saleStart: NOW + SHOWCASE.lead });
    expect(planShowcase([row({ cancelled: 1 })], NOW)).toEqual({ saleStart: NOW + SHOWCASE.lead });
  });

  test("does nothing while the current one has 5 minutes or more of sale left", () => {
    expect(planShowcase([row({ doors_open: NOW + SHOWCASE.minLeft })], NOW)).toBeNull();
  });

  test("schedules the next at the current doors-open once under 5 minutes remain", () => {
    const current = row({ doors_open: NOW + SHOWCASE.minLeft - 1 });
    expect(planShowcase([current], NOW)).toEqual({ saleStart: current.doors_open });
  });

  test("schedules the next at the current doors-open when the current one is sold out", () => {
    const current = row({ doors_open: NOW + 600, sold: 50 });
    expect(planShowcase([current], NOW)).toEqual({ saleStart: current.doors_open });
  });

  test("does nothing when the next one is already announced", () => {
    const current = row({ doors_open: NOW + 60 });
    const next = row({ id: 2, sale_start: NOW + 60 });
    expect(planShowcase([current, next], NOW)).toBeNull();
  });

  test("config: 15 min sale, 10 min doors, start = doors-open, fixed rules", () => {
    const c = showcaseConfig(7, NOW);
    expect(c.name).toBe("Catraca Showcase #7");
    expect(c.saleStart).toBe(BigInt(NOW));
    expect(c.doorsOpen).toBe(BigInt(NOW + 15 * 60));
    expect(c.start).toBe(c.doorsOpen);
    expect(c.end).toBe(BigInt(NOW + 25 * 60));
    expect(c.supply).toBe(50);
    expect(c.faceValue).toBe(20_000_000n);
    expect(c.markupCapBps).toBe(1000);
    expect(c.resaleFeeBps).toBe(500);
    expect(c.limitPerAccount).toBe(4);
  });
});

describe("visitor activity", () => {
  test("is active for 30 minutes after the last request", () => {
    let t = 0;
    const a = createActivity(() => t);
    expect(a.active()).toBe(false);
    a.touch();
    t = 30 * 60_000 - 1;
    expect(a.active()).toBe(true);
    t = 30 * 60_000;
    expect(a.active()).toBe(false);
  });
});

describe("ensureShowcase via the keeper", () => {
  let chain: Chain;
  let t: TestApp;
  let s: Scenario;
  let server: { url: string; stop: () => void };
  const activity = createActivity();

  beforeAll(async () => {
    chain = await startChain({ settlementSeconds: 600 });
    t = await createTestApp(chain, { demo: runtimeSettings({ DEMO: "1" }).demo, activity });
    server = t.serve();
    s = scenario({ rpcUrl: chain.rpcUrl, bundlerUrl: `${server.url}/rpc`, deployments: chain.deployments });
  }, 60_000);
  afterAll(async () => {
    server?.stop();
    await chain?.stop();
  });

  async function tick(keeper = startKeeper(t)) {
    await t.sync();
    await keeper.tick();
    await t.sync();
  }

  const showcases = async () =>
    (
      (await t.get("/events")).body as {
        name: string;
        organizer: string;
        saleStart: number;
        doorsOpen: number;
      }[]
    )
      .filter((e) => e.name.startsWith("Catraca Showcase"))
      .sort((a, b) => a.saleStart - b.saleStart);

  test("without recent visitor activity, nothing is created; health checks and probes don't count", async () => {
    await t.app.request("/health");
    await t.app.request("/events", { headers: { "x-catraca-probe": "1" } });
    expect(activity.active()).toBe(false);
    await tick();
    expect(await showcases()).toEqual([]);
  }, 60_000);

  test("a visitor request starts the schedule; ticks don't duplicate; the next follows the current", async () => {
    const res = await t.app.request("/events");
    expect(res.status).toBe(200);
    expect(activity.active()).toBe(true);

    const keeper = startKeeper(t);
    await tick(keeper);
    await tick(keeper);
    let list = await showcases();
    expect(list).toHaveLength(1);
    const first = list[0] as (typeof list)[number];
    const operator = privateKeyToAccount(t.relayerKey).address.toLowerCase();
    expect(first.organizer).toBe(operator);
    expect(first.name).toBe("Catraca Showcase #1");
    expect(first.doorsOpen - first.saleStart).toBe(SHOWCASE.sale);

    await s.warpTo(first.doorsOpen - SHOWCASE.minLeft + 1);
    await tick(keeper);
    await tick(keeper);
    list = await showcases();
    expect(list).toHaveLength(2);
    expect(list[1]?.name).toBe("Catraca Showcase #2");
    expect(list[1]?.saleStart).toBe(first.doorsOpen);
  }, 120_000);
});
