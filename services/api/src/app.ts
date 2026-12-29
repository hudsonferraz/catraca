import { Hono } from "hono";
import { cors } from "hono/cors";
import { createBundler } from "./bundler/bundler";
import type { AppContext } from "./context";
import { createLimiter } from "./demo/limits";
import { demoStatus, opsToday } from "./demo/status";
import { HttpError, json } from "./http";
import { accountRoutes } from "./routes/accounts";
import { dashboardRoutes } from "./routes/dashboard";
import { eventRoutes } from "./routes/events";
import { gateRoutes } from "./routes/gate";
import { resaleRoutes } from "./routes/resale";

export function createApp(ctx: AppContext) {
  const app = new Hono();
  app.use(
    "*",
    cors({
      origin: (o) => (ctx.corsOrigin ? (o === ctx.corsOrigin ? o : null) : (o ?? "*")),
      allowHeaders: ["content-type", "x-scanner", "x-ts", "x-sig"],
    }),
  );

  // Visitor activity drives the demo showcase schedule; /health and the smoke check's probes don't count.
  app.use("*", async (c, next) => {
    if (c.req.path !== "/health" && !c.req.header("x-catraca-probe")) ctx.activity?.touch();
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.code, message: err.message }, err.status);
    console.error(err);
    return c.json({ error: "internal", message: "Something went wrong. Please try again." }, 500);
  });
  app.notFound((c) => c.json({ error: "not_found", message: `No route ${c.req.method} ${c.req.path}` }, 404));

  app.get("/health", async (c) => {
    let ok = true;
    try {
      await ctx.indexer.refreshHead();
    } catch {
      ok = false;
    }
    const s = ctx.indexer.status();
    // Behind by more than the confirmation window plus a margin means the read model is stale.
    const maxLag = s.confirmations + (ctx.demo ? 30n : 5n);
    const demo = await demoStatus(ctx).catch(() => null);
    if (ctx.demo && !demo) ok = false;
    return c.json(
      json({
        ok: ok && s.lag <= maxLag && !demo?.fundsLow,
        chainId: ctx.deployments.chainId,
        indexedBlock: s.indexedBlock,
        headBlock: s.headBlock,
        ...(demo ? { demo } : {}),
      }),
    );
  });

  app.get("/config", (c) => {
    const { chainId, startBlock: _s, ...contracts } = ctx.deployments;
    return c.json({
      chainId,
      rpcUrl: ctx.publicRpcUrl,
      bundlerUrl: `${ctx.publicApiUrl}/rpc`,
      apiUrl: ctx.publicApiUrl,
      contracts,
      demo: ctx.demo
        ? { network: ctx.demo.network, explorer: ctx.demo.explorer, settlementSeconds: ctx.settlement }
        : null,
    });
  });

  app.route("/", eventRoutes(ctx));
  app.route("/", accountRoutes(ctx));
  app.route("/", resaleRoutes(ctx));
  app.route("/", gateRoutes(ctx));
  app.route("/", dashboardRoutes(ctx));
  app.route(
    "/",
    createBundler({
      rpcUrl: ctx.rpcUrl,
      entryPoint: ctx.deployments.entryPoint,
      submitterKey: ctx.bundlerKey,
      usd: ctx.deployments.usd,
      limiter: ctx.demo ? createLimiter(ctx.demo.limits, { opsToday: () => opsToday(ctx.db) }) : undefined,
    }).routes,
  );
  return app;
}

export type App = ReturnType<typeof createApp>;
