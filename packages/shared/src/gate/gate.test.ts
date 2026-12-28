import { describe, expect, test } from "bun:test";
import { encodeAbiParameters, hexToBytes, keccak256 } from "viem";
import { SoftPasskey } from "../testing/soft-passkey";
import {
  buildCode,
  createState,
  type Delegation,
  decodeCode,
  delegationHash,
  encodeCode,
  type GateSnapshot,
  recordAdmission,
  SoftDeviceKey,
  signDelegation,
  verifyCode,
  verifyDelegation,
  windowOf,
} from "./index";

const CHAIN = 31337;
const EVENT = 7n;
const NOW = 1_800_000_000;
const ACCOUNT = "0x1111111111111111111111111111111111111111" as const;
const OTHER = "0x2222222222222222222222222222222222222222" as const;
const TOKEN = (EVENT << 64n) | 1n;

const passkey = new SoftPasskey(100n);
const device = new SoftDeviceKey(200n);

async function delegation(
  overrides: { expiresAt?: number } = {},
  key = passkey,
  dev = device,
): Promise<Delegation> {
  return signDelegation(
    {
      chainId: CHAIN,
      account: ACCOUNT,
      eventId: EVENT,
      deviceKey: dev.publicKey,
      expiresAt: NOW + 3600,
      ...overrides,
    },
    (c) => key.sign(c),
  );
}

async function snapshot(delegations: Delegation[], extra: Partial<GateSnapshot> = {}): Promise<GateSnapshot> {
  return {
    chainId: CHAIN,
    eventId: String(EVENT),
    takenAt: NOW,
    end: NOW + 3600,
    cancelled: false,
    holders: [
      {
        tokenId: String(TOKEN),
        account: ACCOUNT,
        qx: passkey.publicKey.x,
        qy: passkey.publicKey.y,
        delegations,
      },
    ],
    used: [],
    ...extra,
  };
}

describe("delegation", () => {
  test("hash matches the documented abi.encode layout", () => {
    const expected = keccak256(
      encodeAbiParameters(
        [
          { type: "string" },
          { type: "uint256" },
          { type: "address" },
          { type: "uint64" },
          { type: "bytes32" },
          { type: "bytes32" },
          { type: "uint64" },
        ],
        [
          "CATRACA_GATE_DELEGATION_V1",
          31337n,
          ACCOUNT,
          EVENT,
          device.publicKey.x,
          device.publicKey.y,
          BigInt(NOW + 3600),
        ],
      ),
    );
    expect(
      delegationHash({
        chainId: CHAIN,
        account: ACCOUNT,
        eventId: EVENT,
        deviceKey: device.publicKey,
        expiresAt: NOW + 3600,
      }),
    ).toBe(expected);
  });

  test("verifies against the account passkey; rejects other key, expiry and tampering", async () => {
    const d = await delegation();
    const pk = { qx: passkey.publicKey.x, qy: passkey.publicKey.y };
    expect(verifyDelegation(d, pk, CHAIN, NOW)).toBe(true);
    expect(
      verifyDelegation(
        d,
        { qx: new SoftPasskey(1n).publicKey.x, qy: new SoftPasskey(1n).publicKey.y },
        CHAIN,
        NOW,
      ),
    ).toBe(false);
    expect(verifyDelegation(d, pk, CHAIN, NOW + 3601)).toBe(false);
    expect(verifyDelegation({ ...d, expiresAt: d.expiresAt + 1 }, pk, CHAIN, NOW)).toBe(false);
    expect(verifyDelegation(d, pk, 1, NOW)).toBe(false);
  });
});

describe("code codec", () => {
  test("encode/decode round-trip with and without embedded delegation", async () => {
    const d = await delegation();
    for (const emb of [undefined, d]) {
      const code = await buildCode({
        chainId: CHAIN,
        eventId: EVENT,
        tokenId: TOKEN,
        account: ACCOUNT,
        now: NOW,
        device,
        delegation: emb,
      });
      const text = encodeCode(code);
      expect(text.startsWith("CTX1.")).toBe(true);
      expect(decodeCode(text)).toEqual(code);
    }
  });

  test("malformed input is rejected", () => {
    expect(() => decodeCode("hello")).toThrow();
    expect(() => decodeCode("CTX1.AAAA")).toThrow();
  });

  test("window is floor(t / 30)", () => {
    expect(windowOf(59)).toBe(1n);
    expect(windowOf(60)).toBe(2n);
  });
});

describe("scanner verification", () => {
  async function codeAt(
    t: number,
    opts: {
      tokenId?: bigint;
      account?: `0x${string}`;
      dev?: SoftDeviceKey;
      embed?: Delegation;
      eventId?: bigint;
    } = {},
  ) {
    return encodeCode(
      await buildCode({
        chainId: CHAIN,
        eventId: opts.eventId ?? EVENT,
        tokenId: opts.tokenId ?? TOKEN,
        account: opts.account ?? ACCOUNT,
        now: t,
        device: opts.dev ?? device,
        delegation: opts.embed,
      }),
    );
  }

  test("live code is admitted, then ALREADY_USED, then REPLAY order respected", async () => {
    const snap = await snapshot([await delegation()]);
    const state = createState(snap);
    const text = await codeAt(NOW);
    const v = verifyCode(text, snap, state, NOW);
    expect(v.verdict).toBe("ADMITTED");
    recordAdmission(state, v, NOW);
    const again = verifyCode(text, snap, state, NOW + 1);
    expect(again.verdict).toBe("ALREADY_USED");
    expect(again.firstAdmittedAt).toBe(NOW);
  });

  test("each rejection reason, in documented order", async () => {
    const snap = await snapshot([await delegation()]);
    const fresh = () => createState(snap);
    expect(verifyCode("garbage", snap, fresh(), NOW).verdict).toBe("MALFORMED");
    expect(
      verifyCode(await codeAt(NOW, { eventId: 8n, tokenId: (8n << 64n) | 1n }), snap, fresh(), NOW).verdict,
    ).toBe("WRONG_EVENT");
    expect(verifyCode(await codeAt(NOW), { ...snap, cancelled: true }, fresh(), NOW).verdict).toBe(
      "EVENT_CLOSED",
    );
    expect(verifyCode(await codeAt(NOW), snap, fresh(), snap.end).verdict).toBe("EVENT_CLOSED");
    expect(verifyCode(await codeAt(NOW - 61), snap, fresh(), NOW).verdict).toBe("EXPIRED");
    expect(verifyCode(await codeAt(NOW + 61), snap, fresh(), NOW).verdict).toBe("EXPIRED");
    expect(verifyCode(await codeAt(NOW, { account: OTHER }), snap, fresh(), NOW).verdict).toBe("NOT_HOLDER");
    expect(verifyCode(await codeAt(NOW, { tokenId: TOKEN + 5n }), snap, fresh(), NOW).verdict).toBe(
      "NOT_HOLDER",
    );
    const used = createState({ ...snap, used: [{ tokenId: String(TOKEN), time: NOW - 100 }] });
    expect(verifyCode(await codeAt(NOW), snap, used, NOW).verdict).toBe("ALREADY_USED");
    const seen = fresh();
    seen.seen.add(`${TOKEN}:${windowOf(NOW)}`);
    expect(verifyCode(await codeAt(NOW), snap, seen, NOW).verdict).toBe("REPLAY");
    const stranger = new SoftDeviceKey(999n);
    expect(verifyCode(await codeAt(NOW, { dev: stranger }), snap, fresh(), NOW).verdict).toBe(
      "NOT_AUTHORIZED_DEVICE",
    );
    // Tamper with the device signature.
    const raw = decodeCode(await codeAt(NOW));
    const bad = encodeCode({ ...raw, s: `0x${"01".repeat(32)}` });
    expect(verifyCode(bad, snap, fresh(), NOW).verdict).toBe("BAD_SIGNATURE");
  });

  test("30 s tolerance: adjacent windows accepted", async () => {
    const snap = await snapshot([await delegation()]);
    expect(verifyCode(await codeAt(NOW - 30), snap, createState(snap), NOW).verdict).toBe("ADMITTED");
    expect(verifyCode(await codeAt(NOW + 30), snap, createState(snap), NOW).verdict).toBe("ADMITTED");
  });

  test("embedded delegation works when the snapshot has none; a forged one does not", async () => {
    const snap = await snapshot([]);
    expect(verifyCode(await codeAt(NOW), snap, createState(snap), NOW).verdict).toBe("NOT_AUTHORIZED_DEVICE");
    expect(
      verifyCode(await codeAt(NOW, { embed: await delegation() }), snap, createState(snap), NOW).verdict,
    ).toBe("ADMITTED");
    const forged = await delegation({}, new SoftPasskey(5n));
    expect(verifyCode(await codeAt(NOW, { embed: forged }), snap, createState(snap), NOW).verdict).toBe(
      "NOT_AUTHORIZED_DEVICE",
    );
    const expired = await delegation({ expiresAt: NOW - 1 });
    expect(verifyCode(await codeAt(NOW, { embed: expired }), snap, createState(snap), NOW).verdict).toBe(
      "NOT_AUTHORIZED_DEVICE",
    );
  });

  test("a code signed for one ticket cannot be replayed for another (signature covers tokenId)", async () => {
    const snap = await snapshot([await delegation()]);
    snap.holders.push({ ...snap.holders[0]!, tokenId: String(TOKEN + 1n) });
    const raw = decodeCode(await codeAt(NOW));
    expect(
      verifyCode(encodeCode({ ...raw, tokenId: TOKEN + 1n }), snap, createState(snap), NOW).verdict,
    ).toBe("BAD_SIGNATURE");
  });

  test("event-closed and delegation expiry use chain time; code windows use wall-clock time", async () => {
    const snap = await snapshot([await delegation()]);
    const text = await codeAt(NOW);
    // Wall clock is still inside the event, but chain time (demo time travel) is past the end.
    expect(verifyCode(text, snap, createState(snap), NOW, snap.end).verdict).toBe("EVENT_CLOSED");
    // Chain time far before the end while wall clock is NOW: admitted.
    expect(verifyCode(text, snap, createState(snap), NOW, NOW - 10_000).verdict).toBe("ADMITTED");
  });

  test("SC-004: verifies a code against a 1,000-holder snapshot in under 1 s", async () => {
    const d = await delegation();
    const snap = await snapshot([d]);
    snap.holders = Array.from({ length: 1000 }, (_, i) => ({
      tokenId: String((EVENT << 64n) | BigInt(i + 1)),
      account: ACCOUNT,
      qx: passkey.publicKey.x,
      qy: passkey.publicKey.y,
      delegations: [d],
    }));
    const text = await codeAt(NOW, { tokenId: (EVENT << 64n) | 777n });
    const state = createState(snap);
    const t0 = performance.now();
    const v = verifyCode(text, snap, state, NOW);
    const ms = performance.now() - t0;
    expect(v.verdict).toBe("ADMITTED");
    expect(ms).toBeLessThan(1000);
  });

  test("device signature bytes are 64-byte r||s (WebCrypto P1363 format)", async () => {
    const sig = await device.sign(new Uint8Array([1, 2, 3]));
    expect(sig.length).toBe(64);
    expect(hexToBytes(device.publicKey.x).length).toBe(32);
  });
});
