# Design decisions

Why Catraca is built the way it is. Each section gives the decision, the reason for it, and the
alternatives that were turned down.

## 1. Passkey smart accounts, not wallets

**Decision.** Each fan's account is an ERC-4337 smart account:

- It is assembled from OpenZeppelin parts: `Account`, `SignerWebAuthn` and the `ERC7821` batch
  executor.
- `CatracaAccountFactory` deploys it as an ERC-1167 clone.
- Its CREATE2 address is derived from the passkey's P-256 public key.
- Signatures are verified by the P-256 precompile (RIP-7212, available from the `osaka` hardfork).

**Why.** Fans already know passkeys from logging in to websites. Because the address is
counterfactual, the app can show a fan their account before anything is deployed. The first
operation deploys it. Using audited library code keeps the custom Solidity small.

**Not chosen.**

- EIP-7702: it needs a secp256k1 key, and a passkey can't be an EOA.
- Vendored wallet contracts: more code, and their own signature formats.
- Plain meta-transactions: no standard for them.

**Detail worth knowing.** The WebAuthn signature is ABI-encoded as a flat tuple
`(r, s, challengeIndex, typeIndex, authenticatorData, clientDataJSON)`. Encoding it as a struct
adds a leading offset word, and verification then fails with `AA24`.

## 2. A bundler and paymaster inside the API

**Decision.** `services/api` includes a minimal bundler:

- It implements `eth_sendUserOperation`, `eth_estimateUserOperationGas`,
  `eth_getUserOperationReceipt` and the other standard RPC methods.
- It simulates each operation with `eth_call` before submitting it with `handleOps`.

`CatracaPaymaster` sponsors operations only from accounts created by the Catraca factory, up to 200
a day per account.

**Why.** Fans never hold ETH or see fees. The bundler speaks the standard RPC, so viem's bundler
client works unchanged, and there is no extra service to run.

**Not chosen.**

- Running Alto or Rundler locally: another process to run, with Windows friction.
- Pre-funding accounts with ETH: fans would see gas.

## 3. Rules frozen at sale start

**Decision.** These rules become immutable once `saleStart` passes:

- face value
- markup cap (0-100 %)
- resale fee (0-20 %)
- supply (up to 1,000)
- purchase limit (1-10)

Before then the organizer can edit them freely.

**Why.** "The rules can't change after you buy" is the promise to the fan. The contract enforces it
with `ConfigLocked`.

## 4. Holdings count listed tickets

**Decision.** The purchase limit counts tickets the account owns **plus** tickets it has listed in
escrow. A resale moves one unit of holdings from the seller to the buyer.

**Why.** Otherwise an account could buy 4, list 4, buy 4 more and repeat. A Foundry invariant test
checks that no account ever holds more than the limit.

## 5. Transfer lock and the escrow marketplace

**Decision.**

- Token id = `eventId << 64 | serial`.
- `CatracaTicket` allows only mint, burn and moves made by the Events and Marketplace modules
  until the event ends.
- Direct holder-to-holder transfers revert with `TransferLocked`.
- Listing moves the ticket into marketplace escrow; it comes back on cancel, refund or
  doors-open.
- A listed ticket has no gate pass.

**Why.** If tickets could move freely, a scalper could sell off-platform and send the token. The
cap would mean nothing. After the event ends the lock lifts, and tickets become collectibles you
can keep or give away.

## 6. Refunds that need no one's permission

**Decision.**

- `cancel()` sets the event's state.
- `processRefunds(eventId, max)` and `returnListings(eventId, max)` work in cursor-based batches.
  Anyone can call them; the API keeper calls them automatically.
- A holder can also call `claimRefund` alone.
- Each refund pays the face value to the beneficial holder (the seller, if the ticket is listed)
  and burns the ticket.
- Revenue stays in `CatracaEvents` until 24 hours after the event ends, so refunds are always
  covered.

**Why.** Unbounded loops are unsafe. Permissionless batches mean refunds don't depend on Catraca
staying online, and the keeper makes them feel automatic (about 10 seconds in tests).

## 7. A rotating gate code without a passkey prompt every 30 seconds

**Decision.** The gate code uses two levels of signature:

1. **Once per event, online:** the passkey signs a _delegation_. It authorizes a non-extractable
   WebCrypto P-256 _device key_ (stored in IndexedDB) for that event, until the event ends.
2. **Every 30 seconds, offline:** the device key signs `(chainId, eventId, tokenId, window,
   account)` with no prompt.

The code also carries the compressed device public key. If the delegation was never uploaded,
the QR code embeds it as well; the code is larger but can still be verified offline.

**Why.** A WebAuthn assertion requires user presence every time, so prompting every 30 seconds
would be unusable. The non-extractable device key stays bound to the device much as the passkey
does. A screenshot stops working within one window, since the code is valid for ±1 window of
skew.

**Not chosen.**

- One assertion per code: a prompt every 30 seconds.
- A TOTP shared secret: it can be copied to another phone.

**Order of the verifier's checks** (the first that fails wins):

1. Is this a Catraca code?
2. Is it for this event?
3. Is the event still open?
4. Is the code still fresh?
5. Is the account the ticket holder?
6. Has the ticket already been used?
7. Has this code already been scanned?
8. Is the device authorized?
9. Is the signature valid?

Event closure and delegation expiry use **chain time**. The scanner computes it from the offset to
the snapshot's `takenAt`. Code freshness uses the **wall clock**, which both phones share.

## 8. Offline scanners

**Decision.**

- Each gate device generates a secp256k1 key and shows its address as a _scanner ID_. The organizer
  authorizes that address in `CatracaGate`.
- The device loads a signed snapshot request, fresh for 5 minutes. The API checks the scanner's
  on-chain authorization and serves holders and delegations only after doors open.
- Verification is fully offline. Used and seen sets persist in IndexedDB.
- Admissions sync as EIP-712 signed batches, which the API relays to `recordAdmissions`.
- The contract keeps the **earliest** time for each ticket and emits `DuplicateAdmission` for later
  scans, which the dashboard flags.

**Why.** Venue networks fail exactly when the doors open. The on-chain record stays the final say,
and two offline scanners admitting the same ticket get caught after the fact.

## 9. Read model and freshness

**Decision.**

- The API polls `eth_getLogs` every second into SQLite, and the UI polls REST every 3 seconds.
- The read model is disposable. It is tied to the hash of block 1, so a fresh chain resets it.
- `bun run audit` recomputes the dashboard from logs and cross-checks it against contract views.

**Why.** This meets the 10-second freshness target with the fewest moving parts. Read
`getBlockNumber` with `cacheTime: 0`: viem's default 4-second cache made the indexer skip blocks.
A regression test covers this.

## 10. Money

**Decision.** `MockUSD` is an ERC-20 with 6 decimals and a faucet: $500 a claim, up to $1,000 a day
per account. All rounding floors:

- Max resale price = `face × (10000 + capBps) / 10000`.
- Fee = `price × feeBps / 10000`, paid to the organizer.
- The seller receives the price minus the fee.

**Why.** Using integers only, with the same formulas in Solidity and TypeScript, means the price the
UI shows is exactly the price the contract accepts.
