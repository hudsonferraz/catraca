import { catracaAccountFactoryAbi } from "@catraca/shared/abis";
import { type CatracaClient, createCatracaClient } from "@catraca/shared/account/client";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { type Address, createPublicClient, http } from "viem";
import { useConfig } from "./api";
import {
  browserSigner,
  createPasskey,
  discoverPasskey,
  forgetPasskey,
  loadPasskey,
  type StoredPasskey,
  savePasskey,
} from "./passkey";

type Session = {
  passkey: StoredPasskey | null;
  address: Address | null;
  client: CatracaClient | null;
  ready: boolean;
  signUp: (name: string) => Promise<void>;
  signIn: () => Promise<void>;
  signOut: () => void;
};

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const config = useConfig();
  const [passkey, setPasskey] = useState<StoredPasskey | null>(() => loadPasskey());
  const [client, setClient] = useState<CatracaClient | null>(null);
  const [address, setAddress] = useState<Address | null>(
    () => (localStorage.getItem("catraca.address") as Address) || null,
  );

  useEffect(() => {
    let cancelled = false;
    if (!passkey || !config.data) {
      setClient(null);
      return;
    }
    const c = config.data;
    createCatracaClient({
      rpcUrl: c.rpcUrl,
      bundlerUrl: c.bundlerUrl,
      deployments: { ...c.contracts, chainId: c.chainId },
      signer: browserSigner(passkey),
    })
      .then((cl) => {
        if (cancelled) return;
        setClient(cl);
        setAddress(cl.address);
        localStorage.setItem("catraca.address", cl.address);
      })
      .catch(() => {
        // Offline: keep the cached address so tickets still render.
      });
    return () => {
      cancelled = true;
    };
  }, [passkey, config.data]);

  const signUp = useCallback(async (name: string) => {
    setPasskey(await createPasskey(name.trim() || "Catraca fan"));
  }, []);

  const signIn = useCallback(async () => {
    const existing = loadPasskey();
    if (existing) {
      setPasskey(existing);
      return;
    }
    if (!config.data) throw new Error("The service is unavailable right now. Please try again.");
    const { credentialId, candidates } = await discoverPasskey();
    const pc = createPublicClient({ transport: http(config.data.rpcUrl) });
    for (const k of candidates) {
      const addr = await pc.readContract({
        address: config.data.contracts.factory,
        abi: catracaAccountFactoryAbi,
        functionName: "getAddress",
        args: [k.x, k.y],
      });
      const known = await pc.readContract({
        address: config.data.contracts.factory,
        abi: catracaAccountFactoryAbi,
        functionName: "isCatracaAccount",
        args: [addr as Address],
      });
      if (known) {
        const p = { credentialId, x: k.x, y: k.y, name: "Catraca fan" };
        savePasskey(p);
        setPasskey(p);
        return;
      }
    }
    throw new Error("No Catraca account found for that passkey yet. Create one instead.");
  }, [config.data]);

  const signOut = useCallback(() => {
    forgetPasskey();
    localStorage.removeItem("catraca.address");
    setPasskey(null);
    setClient(null);
    setAddress(null);
  }, []);

  const value = useMemo(
    () => ({ passkey, address: passkey ? address : null, client, ready: !!client, signUp, signIn, signOut }),
    [passkey, address, client, signUp, signIn, signOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error("SessionProvider missing");
  return s;
}
