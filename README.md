# Catraca

**Event tickets that scalpers can't profit from.** Fans sign in with a passkey, pay with (demo)
money and never see a seed phrase or a gas fee. Each ticket is a token whose rules are fixed the
moment sales open, and they are enforced by contracts rather than by a company's goodwill:

- **Resale price cap.** Tickets resell only on Catraca's escrow marketplace, at most face value
  plus the organizer's markup cap. A ticket can't be sent to another account until the event ends,
  so scalpers can't move it off-market.
- **Purchase limit per account.** Tickets you have listed for resale still count toward your
  limit.
- **Automatic refunds.** If the organizer cancels, every holder gets the face value back,
  including holders whose ticket is listed for resale. Ticket revenue stays in escrow until 24 hours
  after the event.
- **A gate pass that defeats screenshots.** The QR code changes every 30 seconds and is signed by
  a key that never leaves the fan's phone. The gate verifies it **offline** and syncs admissions
  later.
- **Public, auditable figures.** Every number on the organizer dashboard can be recomputed from
  chain logs with `bun run audit <eventId>`.

> _Catraca_ is Brazilian Portuguese for a turnstile.

| Fan, mobile                                                    | Public event page, desktop (dark)                           |
| -------------------------------------------------------------- | ----------------------------------------------------------- |
| ![Event page on a phone](docs/screenshots/event-390-light.png) | ![Public event page](docs/screenshots/public-1280-dark.png) |

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Web app (React PWA)"]
    Fan["Fan: passkey account,<br/>buy / resell / gate pass"]
    Org["Organizer: create event,<br/>dashboard, scanners"]
    Gate["Gate scanner: offline verify,<br/>sync admissions"]
  end
  subgraph API["services/api (Bun + Hono)"]
    Bundler["ERC-4337 bundler<br/>(eth_sendUserOperation)"]
    Indexer["Log indexer -> SQLite<br/>read model"]
    Keeper["Keeper: refunds,<br/>listing returns"]
    Routes["REST: events, tickets,<br/>snapshot, admissions"]
  end
  subgraph Chain["EVM chain (anvil, osaka)"]
    EP["EntryPoint v0.8 +<br/>CatracaPaymaster"]
    Acc["CatracaAccount<br/>(WebAuthn signer)"]
    Ev["CatracaEvents"]
    Tk["CatracaTicket (ERC-721)"]
    Mk["CatracaMarketplace"]
    Gt["CatracaGate"]
    USD["MockUSD"]
  end
  Fan -- "UserOps signed by passkey" --> Bundler --> EP --> Acc
  Acc --> Ev & Mk & USD
  Ev --> Tk
  Mk --> Tk
  Gt --> Tk
  Gate -- "EIP-712 admission batches" --> Routes -- relay --> Gt
  Chain -- logs --> Indexer --> Routes --> Browser
  Keeper --> Ev & Mk
```

| Path                                 | What it is                                                                                                                             |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| [contracts/](contracts/)             | Solidity 0.8.30 + Foundry: accounts, paymaster, events, ticket, marketplace, gate. Unit, fuzz and invariant tests.                     |
| [packages/shared/](packages/shared/) | TypeScript shared by app, API and tests: money math, WebAuthn encoding, passkey account client, gate-code format and offline verifier. |
| [services/api/](services/api/)       | Bundler, indexer, keeper and REST API in one Bun process. SQLite read model, rebuilt from the chain at any time.                       |
| [apps/web/](apps/web/)               | React 19 + Vite PWA: fan, organizer, public and gate-scanner screens; dark and light themes.                                           |
| [e2e/](e2e/)                         | Playwright end-to-end tests with a virtual WebAuthn authenticator, including the offline gate.                                         |
| [scripts/](scripts/)                 | `dev`, `seed`, `audit`, `time:*` helpers.                                                                                              |

## Run it locally

You need [Bun](https://bun.sh) 1.2+, Node 20+ (for Playwright) and
[Foundry](https://getfoundry.sh) 1.5+ (`forge` and `anvil`, either on PATH or in `~/.foundry/bin`).
No accounts, API keys or paid services are needed.

```bash
bun install
bun run dev        # anvil -> deploy contracts -> API on :8787 -> web on http://localhost:5173
bun run seed       # optional: an organizer, 6 fans, 3 events with sales, resales and a cancellation
```

Open http://localhost:5173, choose **Sign in**, create a passkey (Touch ID, Windows Hello or a
phone), then select **Get demo money**. Any account can become an organizer.

Local chain time only moves when you move it, so use these to try each phase:

```bash
bun run time:doors <eventId>   # doors open: resale closes, the gate can load its holder list
bun run time:end <eventId>     # event over: tickets become collectibles you can send
bun run audit <eventId>        # recompute the dashboard straight from chain logs
```

To try the gate, open `/gate` in a second browser profile or on a phone and copy its scanner ID
into the event dashboard. Then run `time:doors`, load the holder list and go offline. Paste or
scan the fan's code.

### Tests

```bash
bun run test:contracts   # forge: unit, fuzz and invariant tests
bun run test             # bun test: shared libraries, API, indexer, keeper, scripts
bun run test:e2e         # Playwright: buy, resale, offline gate, cancel, dashboard, collectible, themes
bun run check            # biome + tsc + forge fmt --check
```

CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs all four on every pull request
and on pushes to `main`. To refresh the README screenshots, run
`UPDATE_SCREENSHOTS=1 bun run test:e2e themes`.

## Design decisions

See [docs/design-decisions.md](docs/design-decisions.md) for the reasoning behind each choice:
passkey smart accounts, the built-in bundler, how limits count listings, the two-level gate
signature and the scanner trust model.

## Known limitations

Catraca makes scalping **unprofitable on the platform**. It can't prevent everything:

- **Side payments.** A buyer can pay a seller extra off-platform, for example in cash, and then
  buy the listing at the capped price. The contract sees only the capped price. Personal ID checks
  at the gate would raise the cost, but they also cost privacy.
- **Sybil accounts.** A passkey is free, so one person can create many accounts and buy the
  per-account limit on each. The limit raises the effort; it is not proof of personhood.
  Production would add a phone, ID or proof-of-personhood check at sign-up.
- **Account sharing.** A holder can hand their whole device or passkey to someone else. The gate
  checks that the code was signed by the ticket holder's authorized device, not who is holding it.
- **Remaining trust.**
  - The API relays transactions and serves the holder snapshot to scanners. It can't forge
    tickets, admissions or refunds, but it can withhold service.
  - The paymaster sponsor pays fees and can stop sponsoring.
  - The organizer chooses which scanners to authorize.
  - Contracts are not upgradeable, so bugs can't be patched in place.
- **Demo money and a local chain.** MockUSD has a public faucet. Running for real would need a
  real stablecoin, a public network, an audited bundler and paymaster, and a security review.
- **Gate clocks.** Codes are valid for about ±30 seconds around the scanner's clock. A scanner
  whose clock is badly off rejects valid codes until its clock is fixed.
