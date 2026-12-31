# Deploying the public demo

The public demo runs Catraca on free tiers only:

| Part                           | Where                                                                                 | Cost                   |
| ------------------------------ | ------------------------------------------------------------------------------------- | ---------------------- |
| Contracts                      | Base Sepolia test network (chain 84532), which has the P-256 precompile passkeys need | test ETH from a faucet |
| API (bundler, indexer, keeper) | [Render](https://render.com) free web service, from the [Dockerfile](../Dockerfile)   | free; sleeps when idle |
| Web app                        | GitHub Pages, built by [pages.yml](../.github/workflows/pages.yml)                    | free                   |
| Keep-alive and monitoring      | GitHub Actions cron, [demo-smoke.yml](../.github/workflows/demo-smoke.yml)            | free                   |

Local development is unaffected: none of this runs unless you set it up, and `bun run dev`,
the tests and CI work exactly as before.

## What the demo does differently

The API turns these on with `DEMO=1`, which the Dockerfile sets:

- **Short phases.** Chain time can't be moved on a public network, so the contracts are deployed
  with a 10-minute settlement period instead of 24 hours. While visitors are active (any request
  in the last 30 minutes, except `/health` and the smoke check), the keeper keeps a
  "Catraca Showcase" event on sale or announced: 15 minutes on sale, 10 minutes doors open, then
  ended. Organizers get "Quick" and "Showcase" timing presets in the create form.
- **Limits, so one visitor can't drain the sponsorship funds.** Per network address a day: 60
  operations, 3 new accounts, 4 demo-money claims. Per account a day: 40 operations. For everyone:
  2,000 operations a UTC day, counted from the chain, so a restart doesn't reset it. Refusals come
  back as JSON-RPC error `-32099` with a reason, and the app shows a friendly message.
- **Reorg safety.** The indexer stays 3 blocks behind the head.
- **Status.** `/health` adds the paymaster deposit, the bundler and operator balances, today's
  operations and `fundsLow`. `ok` is false when funds are low or the read model is more than
  33 blocks behind, which makes the smoke check fail.
- **Restarts lose nothing.** The free host's disk is wiped on every restart. The read model is
  rebuilt from chain logs at start, 40,000 blocks per log query.

## 1. Create the keys

```bash
bun run demo:keys
```

This creates `.env.demo` (gitignored, owner-only permissions) with two new keys and prints their
addresses. It never prints a key, and it never overwrites an existing file.

- **operator** deploys the contracts, owns the paymaster, runs the keeper and organizes the
  showcase events.
- **bundler** submits the sponsored operations. The EntryPoint pays it back from the paymaster
  deposit.

Keep `.env.demo` safe and never commit it. The keys only ever hold test ETH.

## 2. Get test ETH

Send Base Sepolia ETH to both addresses from a free faucet, for example the
[Coinbase Developer Platform faucet](https://portal.cdp.coinbase.com/products/faucet) or the
[Superchain faucet](https://console.optimism.io/faucet).

- operator: at least **0.012 ETH** (a 0.01 ETH paymaster deposit, plus gas for the deployment,
  the keeper and showcase events)
- bundler: at least **0.002 ETH**

Base Sepolia gas is very cheap (about 0.006 gwei at the time of writing): a deployment costs about
0.0002 ETH and a sponsored operation about 0.000003 ETH, so the 0.01 ETH deposit covers thousands
of operations. Some faucets give only 0.0001 ETH a claim; combine faucets if needed.

## 3. Deploy the contracts

```bash
bun run demo:deploy
```

This deploys to Base Sepolia through `https://base-sepolia-rpc.publicnode.com` (set
`DEMO_RPC_URL` to use another endpoint). It uses a 10-minute settlement period and a 0.01 ETH
paymaster deposit, and writes `deployments/base-sepolia.json`. It refuses to run, and tells you
how much is missing, if the operator can't cover the deposit and gas.

Commit `deployments/base-sepolia.json` to `main` (it holds only public addresses). The API image
reads it.

## 4. Host the API on Render

1. In Render, choose **New → Blueprint** and pick this repository. Render reads
   [render.yaml](../render.yaml).
2. Fill in the four values it asks for:
   - `PUBLIC_API_URL`: the service URL Render shows, such as
     `https://catraca-demo-api.onrender.com`
   - `CORS_ORIGIN`: your Pages origin, `https://<github-user>.github.io`
   - `BUNDLER_KEY`: `BUNDLER_KEY` from `.env.demo`
   - `RELAYER_KEY`: `OPERATOR_KEY` from `.env.demo`
3. Wait for the deploy, then open `<PUBLIC_API_URL>/health`. Expect `"ok": true` and a `demo`
   section.

The API reads the chain through `RPC_URL`, a comma-separated list tried in order: a request an
endpoint refuses (rate limit, blocked host, log range too large) moves to the next one, while a
contract revert counts as an answer. render.yaml sets
`https://base-sepolia.gateway.tenderly.co,https://sepolia.base.org`:

- Don't add publicnode: it answers Render's servers with a Cloudflare challenge (HTTP 403).
- Tenderly's keyless gateway serves log queries up to 90,000 blocks, but sometimes answers
  transaction sends from Render with HTTP 429; Base's own endpoint then takes the send.
- Keep an endpoint that serves `eth_getLogs` over at least 40,000 blocks first (or lower
  `LOG_CHUNK`): Base's endpoint allows only 200.

If you edit `RPC_URL` in the Render dashboard, keep it in step with render.yaml. Browsers keep
using publicnode through `PUBLIC_RPC_URL`.

The API refuses to start on a public network with the well-known anvil keys, so a key you forgot
to set fails loudly instead of running unsafely.

## 5. Publish the web app on GitHub Pages

1. In the repository on GitHub, open **Settings → Pages** and set **Source** to **GitHub Actions**.
2. Open **Settings → Secrets and variables → Actions → Variables** and add:
   - `DEMO_API_URL`: the Render URL from step 4
   - `DEMO_WEB_URL`: `https://<github-user>.github.io/<repo>/`
3. Run the **Demo web app (GitHub Pages)** workflow, or push to `main`. It builds with
   `VITE_BASE=/<repo>/` and `VITE_DEMO=1`, and publishes `404.html` so deep links work.

## 6. Check it

```bash
bun run demo:smoke https://catraca-demo-api.onrender.com https://<github-user>.github.io/<repo>/
```

The smoke check checks:

- health is ok
- the API is in demo mode on the right chain
- the events list answers
- the web page loads

It doesn't count as a visitor, so it never creates showcase events by itself. The
**Demo smoke check** workflow runs it every 10 minutes, which also keeps the free host from
sleeping most of the time. It fails when something is wrong, and GitHub notifies you of the failed run.

Then try it on real devices:

- Sign up with a passkey on a phone (Face ID or a fingerprint) and on a desktop (Touch ID or
  Windows Hello), get demo money and buy a showcase ticket.
- Open `/gate` on a phone, authorize it from the organizer dashboard, and scan a fan's code with
  the rear camera once doors open.
- If camera permission is refused, the scanner says so and the paste form still works.

## Running it

- **Top up the paymaster** when `/health` shows `fundsLow` or the smoke check fails on funds.
  Anyone can add to its deposit:

  ```bash
  cast send <entryPoint> "depositTo(address)" <paymaster> --value 0.01ether \
    --rpc-url https://base-sepolia-rpc.publicnode.com --interactive
  ```

  Take both addresses from `deployments/base-sepolia.json`. `--interactive` asks for the key,
  so it isn't saved in your shell history. Send the bundler or operator more test ETH the same
  way, with `cast send <address> --value ...`.
- **Restarts** are safe: the read model is rebuilt from chain logs. To time a cold rebuild, use
  **Manual Deploy → Restart service** in Render and watch `/health` until `ok` is true.
- **Redeploying the contracts** (`bun run demo:deploy` again) gives new addresses. Commit the new
  `deployments/base-sepolia.json` and Render redeploys. Old events stay on chain but the demo no
  longer shows them.
- **Scheduled workflows** are paused by GitHub after 60 days without repository activity.
  Re-enable **Demo smoke check** in the Actions tab if that happens.
- **Tuning.** Override any of these in Render's environment:

  | Variable                                                                  | Default                   | Meaning                                      |
  | ------------------------------------------------------------------------- | ------------------------- | -------------------------------------------- |
  | `DEMO_OPS_PER_DAY`                                                        | 2000                      | sponsored operations a UTC day, for everyone |
  | `DEMO_IP_OPS`                                                             | 60                        | operations per network address a day         |
  | `DEMO_IP_ACCOUNTS`                                                        | 3                         | new accounts per network address a day       |
  | `DEMO_IP_CLAIMS`                                                          | 4                         | demo-money claims per network address a day  |
  | `DEMO_SENDER_OPS`                                                         | 40                        | operations per account a day                 |
  | `DEMO_LOW_PAYMASTER_WEI`, `DEMO_LOW_BUNDLER_WEI`, `DEMO_LOW_OPERATOR_WEI` | 0.002, 0.0005, 0.0005 ETH | `fundsLow` thresholds                        |
  | `CONFIRMATIONS`                                                           | 3                         | blocks the indexer stays behind the head     |
  | `POLL_MS`                                                                 | 2000                      | indexer poll interval                        |
  | `LOG_CHUNK`                                                               | 40000                     | blocks per log query during rebuilds         |

## If Render isn't an option

Any free host that runs a Docker image and gives it a public HTTPS URL works the same way, for
example a Koyeb free web service. Build from the Dockerfile, set the environment from step 4
plus `PORT` if the host needs a different one, and point `DEMO_API_URL` at it.

## Known limits of the demo

- A sleeping free host takes up to a minute to wake. The app says "Waking up the demo…" in the
  meantime, and "paused" if the API stays unreachable.
- Per-address limits use the address the host's proxy reports (`CF-Connecting-IP`, else the
  first `X-Forwarded-For` entry). A client that reaches the host directly could forge it, but
  the per-account and daily limits still bound what that costs.
- Rate counters are kept in memory and reset when the API restarts. The daily cap doesn't reset,
  because it is counted from the chain.
