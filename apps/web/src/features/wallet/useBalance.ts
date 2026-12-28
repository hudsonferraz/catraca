import { mockUsdAbi } from "@catraca/shared/abis";
import { useQuery } from "@tanstack/react-query";
import { createPublicClient, http } from "viem";
import { POLL_MS, useConfig } from "../../lib/api";
import { useSession } from "../../lib/session";

export function useBalance() {
  const config = useConfig();
  const { address } = useSession();
  return useQuery({
    queryKey: ["balance", address],
    enabled: !!config.data && !!address,
    refetchInterval: POLL_MS,
    queryFn: async () => {
      const c = config.data;
      if (!c || !address) return 0n;
      const pc = createPublicClient({ transport: http(c.rpcUrl) });
      return pc.readContract({
        address: c.contracts.usd,
        abi: mockUsdAbi,
        functionName: "balanceOf",
        args: [address],
      });
    },
  });
}
