import { mockUsdAbi } from "@catraca/shared/abis";
import { useQueryClient } from "@tanstack/react-query";
import { encodeFunctionData } from "viem";
import { useConfig } from "../../lib/api";
import { useDemoBudget } from "../../lib/demo";
import { useSession } from "../../lib/session";
import { Notice, Page, usd, useAction } from "../../lib/ui";
import { useBalance } from "./useBalance";

export function Money() {
  const { client } = useSession();
  const config = useConfig();
  const balance = useBalance();
  const budget = useDemoBudget();
  const qc = useQueryClient();
  const claim = useAction(async () => {
    if (!client || !config.data) throw new Error("The service is unavailable right now. Please try again.");
    await client.send([
      {
        to: config.data.contracts.usd,
        data: encodeFunctionData({ abi: mockUsdAbi, functionName: "faucet" }),
      },
    ]);
    await qc.invalidateQueries({ queryKey: ["balance"] });
  });

  return (
    <Page title="Your balance">
      <div className="card space-y-4">
        <div>
          <p className="muted">Demo money (not real)</p>
          <p className="text-4xl font-bold" data-testid="balance">
            {balance.data === undefined ? "..." : usd(balance.data)}
          </p>
        </div>
        <button
          type="button"
          className="btn-primary"
          onClick={() => claim.run()}
          disabled={claim.busy || !client || !!budget?.usedUp}
        >
          {claim.busy ? "Adding..." : "Get demo money"}
        </button>
        <p className="muted">Adds $500 of demo money, up to $1,000 a day.</p>
        {claim.done && <Notice kind="success">$500 added.</Notice>}
        {claim.error && <Notice kind="error">{claim.error}</Notice>}
      </div>
      {client && (
        <div className="card space-y-1">
          <p className="muted">Your account ID - share it so someone can send you a ticket:</p>
          <p className="break-all font-mono text-sm" data-testid="account-id">
            {client.address}
          </p>
        </div>
      )}
    </Page>
  );
}
