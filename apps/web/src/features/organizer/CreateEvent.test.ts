import { describe, expect, test } from "bun:test";
import { defaultTimes, presetTimes, timingPresets, validate } from "./CreateEvent";

const base = { name: "Show", venue: "Hall", supply: "100", face: "50", cap: "10", fee: "5", limit: "4" };

describe("create event defaults", () => {
  test("default dates are valid against chain time even when the chain is weeks ahead of the wall clock", () => {
    const chainNow = Math.floor(Date.now() / 1000) + 30 * 86400;
    for (const openNow of [true, false]) {
      expect(validate({ ...base, openNow, ...defaultTimes(chainNow) }, chainNow)).toBeNull();
    }
  });

  test("wall-clock defaults are refused once the chain has moved past doors-open", () => {
    const wall = Math.floor(Date.now() / 1000);
    const chainNow = wall + 30 * 86400;
    expect(validate({ ...base, openNow: true, ...defaultTimes(wall) }, chainNow)).toMatch(/Times must be/);
  });
});

describe("demo timing presets", () => {
  const demo = { network: "Base Sepolia", explorer: "https://sepolia.basescan.org", settlementSeconds: 600 };

  test("are offered only on the public demo", () => {
    expect(timingPresets(null)).toEqual([]);
    expect(timingPresets(demo).map((p) => p.label)).toEqual([
      "Quick: 10 min sale, 5 min doors",
      "Showcase: 15 min sale, 10 min doors",
    ]);
  });

  test("each preset opens sales now, and passes validation against chain time", () => {
    const chainNow = Math.floor(Date.now() / 1000) + 3 * 86400 + 37;
    for (const p of timingPresets(demo)) {
      const times = presetTimes(p, chainNow);
      expect(times.openNow).toBe(true);
      expect(times.doorsOpen).toBe(times.start);
      expect(validate({ ...base, ...times }, chainNow)).toBeNull();
    }
  });
});
