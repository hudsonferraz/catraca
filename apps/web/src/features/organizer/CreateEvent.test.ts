import { describe, expect, test } from "bun:test";
import { defaultTimes, validate } from "./CreateEvent";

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
