import { describe, expect, test } from "bun:test";
import { createApiTracker, serviceState } from "./service-state";

describe("service state shown to visitors", () => {
  test("healthy: nothing pending, last request fine", () => {
    expect(serviceState({ pendingSince: null, failingSince: null }, 10_000, false)).toBe("ok");
  });

  test("a request slower than 4 s means the demo is waking up", () => {
    expect(serviceState({ pendingSince: 1_000, failingSince: null }, 4_999, false)).toBe("ok");
    expect(serviceState({ pendingSince: 1_000, failingSince: null }, 5_000, false)).toBe("waking");
  });

  test("failing requests: waking at first, paused after 60 s", () => {
    expect(serviceState({ pendingSince: null, failingSince: 1_000 }, 2_000, false)).toBe("waking");
    expect(serviceState({ pendingSince: null, failingSince: 1_000 }, 61_000, false)).toBe("paused");
  });

  test("the daily budget used up wins over everything else", () => {
    expect(serviceState({ pendingSince: null, failingSince: null }, 0, true)).toBe("budget");
    expect(serviceState({ pendingSince: null, failingSince: 0 }, 99_000, true)).toBe("budget");
  });

  test("tracker: success clears failure; overlapping requests keep the oldest start", () => {
    let t = 0;
    const tr = createApiTracker(() => t);
    const a = tr.start();
    t = 1_000;
    const b = tr.start();
    expect(tr.snapshot().pendingSince).toBe(0);
    t = 2_000;
    a.fail();
    expect(tr.snapshot()).toEqual({ pendingSince: 1_000, failingSince: 2_000 });
    t = 3_000;
    b.ok();
    expect(tr.snapshot()).toEqual({ pendingSince: null, failingSince: null });
  });

  test("tracker notifies subscribers", () => {
    const tr = createApiTracker(() => 0);
    let calls = 0;
    const off = tr.subscribe(() => calls++);
    tr.start().ok();
    off();
    tr.start().ok();
    expect(calls).toBe(2);
  });
});
