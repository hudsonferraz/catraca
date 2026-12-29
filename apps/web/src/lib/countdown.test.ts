import { describe, expect, test } from "bun:test";
import { demoEventOrder, formatDuration, nextPhaseChange } from "./countdown";

const e = { saleStart: 1_000, doorsOpen: 1_900, end: 2_500 };

describe("nextPhaseChange", () => {
  test("announced: time until sales open", () => {
    expect(nextPhaseChange({ ...e, phase: "Draft" }, 880, 600)).toBe("Sales open in 2 min");
  });
  test("on sale: time until doors open", () => {
    expect(nextPhaseChange({ ...e, phase: "OnSale" }, 1_180, 600)).toBe("Doors open in 12 min");
  });
  test("doors open: time until the end", () => {
    expect(nextPhaseChange({ ...e, phase: "DoorsOpen" }, 2_455, 600)).toBe("Ends in 45 s");
  });
  test("ended: time until revenue is withdrawable, from the settlement period", () => {
    expect(nextPhaseChange({ ...e, phase: "Ended" }, 2_500, 600)).toBe("Revenue withdrawable in 10 min");
  });
  test("a change that is due but not yet indexed says 'any moment'", () => {
    expect(nextPhaseChange({ ...e, phase: "OnSale" }, 1_900, 600)).toBe("Doors open any moment");
  });
  test("none once settled or cancelled", () => {
    expect(nextPhaseChange({ ...e, phase: "Settled" }, 9_999, 600)).toBeNull();
    expect(nextPhaseChange({ ...e, phase: "Cancelled" }, 1_100, 600)).toBeNull();
  });
});

describe("formatDuration", () => {
  test("seconds, minutes rounded up, then hours", () => {
    expect(formatDuration(1)).toBe("1 s");
    expect(formatDuration(59)).toBe("59 s");
    expect(formatDuration(60)).toBe("1 min");
    expect(formatDuration(61)).toBe("2 min");
    expect(formatDuration(3_600)).toBe("1 h");
    expect(formatDuration(3_900)).toBe("1 h 5 min");
  });
});

describe("demoEventOrder", () => {
  test("hides settled and cancelled; on sale, then announced, then doors open, then ended", () => {
    const ev = (id: string, phase: string, saleStart = 0) => ({ id, phase, saleStart });
    const list = [
      ev("1", "Settled"),
      ev("2", "Ended"),
      ev("3", "DoorsOpen"),
      ev("4", "Draft", 200),
      ev("5", "OnSale"),
      ev("6", "Cancelled"),
      ev("7", "Draft", 100),
    ];
    expect(demoEventOrder(list).map((e) => e.id)).toEqual(["5", "7", "4", "3", "2"]);
  });
});
