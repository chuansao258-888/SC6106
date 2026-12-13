"use client";

// FR-01 / Tech Spec §5.1: POST /auth/nonce -> SIWE signature -> POST /auth/verify,
// JWT kept in localStorage keyed by address; dropped on account change,
// disconnect or expiry.

import { createSiweMessage } from "viem/siwe";
import type { Address } from "viem";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAccount, useConnect, useSignMessage } from "wagmi";

import { apiRequest, registerTokenProvider } from "@/lib/api";
import { refreshSession } from "@/lib/endpoints";
import { targetChain } from "@/lib/contracts";
import { messageFor, type MessagePair } from "@/lib/errors";
import { parseRoles, parseVerifyRoles, type Role } from "@/lib/roles";
import { useHydrated } from "@/lib/useHydrated";

export type { Role } from "@/lib/roles";
export type SessionStatus = "checking" | "signedOut" | "signingIn" | "signedIn";

interface StoredSession {
  token: string;
  address: Address;
  roles: Role[];
  /** epoch ms; JWT TTL is 60 min (Tech Spec §4) */
  exp: number;
}

interface SessionContextValue {
  address: Address | null;
  roles: Role[];
  token: string | null;
  status: SessionStatus;
  error: MessagePair | null;
  signIn: () => Promise<void>;
  /** Connects MetaMask if needed, then asks for the sign-in signature. */
  connectAndSignIn: () => Promise<void>;
  connecting: boolean;
  /** Reissues the JWT so a newly added role shows up without signing again; false on failure. */
  refresh: () => Promise<boolean>;
  signOut: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/** F2 creates these routes; the header and hero link ahead of them. */
export const DASHBOARDS: Partial<Record<Role, { href: string; label: string }>> = {
  admin: { href: "/admin", label: "Admin dashboard" },
  supplier: { href: "/supplier", label: "Supplier dashboard" },
  buyer: { href: "/buyer", label: "Buyer dashboard" },
  financier: { href: "/financier", label: "Financier dashboard" },
};

export const ROLE_BADGE_CLS: Record<Role, string> = {
  admin: "bg-gp-soft text-gp-hover",
  supplier: "bg-gsuccess/10 text-gsuccess",
  buyer: "bg-gwarning/10 text-gwarning",
  financier: "bg-gp-soft text-gp",
  none: "bg-galt text-gtext2",
};

const STORAGE_PREFIX = "invoicechain:session:";

function storageKey(address: Address): string {
  return `${STORAGE_PREFIX}${address.toLowerCase()}`;
}

/** Expired or corrupt entries are removed on read, so this doubles as the expiry check. */
function loadStored(address: Address): StoredSession | null {
  try {
    const raw = localStorage.getItem(storageKey(address));
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<StoredSession>;
    const roles = parseRoles(s.roles);
    if (typeof s.token !== "string" || !roles || typeof s.exp !== "number" || s.exp <= Date.now()) {
      localStorage.removeItem(storageKey(address));
      return null;
    }
    return { ...s, roles } as StoredSession;
  } catch {
    return null;
  }
}

/** `exp` from the JWT payload; JWT TTL is 60 min when the claim is missing. */
function tokenExpiry(token: string): number {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(payload)) as { exp?: number };
    if (typeof claims.exp === "number") return claims.exp * 1000;
  } catch {
    /* malformed JWT: fall through to the spec TTL */
  }
  return Date.now() + 60 * 60 * 1000;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const { connectAsync, connectors, isPending: connecting } = useConnect();
  const hydrated = useHydrated();
  // Session captured by this browser tab's sign-in; address changes fall back
  // to the per-address localStorage read, which drops foreign sessions.
  const [owned, setOwned] = useState<StoredSession | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<MessagePair | null>(null);
  const [, setExpiryTick] = useState(0);

  const session = useMemo(() => {
    // No time check here (render must stay pure): the expiry timer below
    // clears `owned` at exp, and loadStored drops expired entries on read.
    if (owned && owned.address.toLowerCase() === address?.toLowerCase()) return owned;
    if (!hydrated || !address) return null;
    return loadStored(address);
  }, [owned, address, hydrated]);

  // Drop the stored entry when the tab's owned session expires (loadStored
  // already hides it before then).
  useEffect(() => {
    if (!owned) return;
    // Browsers treat setTimeout delays above the int32 max (~24.8 days) as 0,
    // which would drop the session immediately: clamp the wait.
    const t = setTimeout(() => {
      localStorage.removeItem(storageKey(owned.address));
      setOwned(null);
      setExpiryTick((x) => x + 1);
    }, Math.min(2_147_483_647, Math.max(0, owned.exp - Date.now())));
    return () => clearTimeout(t);
  }, [owned]);

  const sessionRef = useRef<StoredSession | null>(null);
  // Layout effect: it runs before any child's passive effect, so a page whose
  // query fires on mount already sees the token after a reload.
  useLayoutEffect(() => {
    sessionRef.current = session;
  }, [session]);
  useLayoutEffect(() => {
    registerTokenProvider(() => sessionRef.current?.token ?? null);
    return () => registerTokenProvider(null);
  }, []);

  const signInAs = useCallback(async (address: Address) => {
    setSigningIn(true);
    setError(null);
    try {
      const { nonce } = await apiRequest<{ nonce: string; expiresAt: string }>("/auth/nonce", {
        method: "POST",
        body: { address },
        auth: false,
      });
      const message = createSiweMessage({
        domain: window.location.host,
        address,
        statement: "Sign in to InvoiceChain",
        uri: window.location.origin,
        version: "1",
        chainId: targetChain.id,
        nonce,
        // Tech Spec §5.1: the server checks the message expiry alongside the nonce.
        expirationTime: new Date(Date.now() + 5 * 60 * 1000),
      });
      const signature = await signMessageAsync({ message, account: address });
      const verified = await apiRequest<{ token: string; address: Address; roles: unknown }>(
        "/auth/verify",
        { method: "POST", body: { message, signature }, auth: false },
      );
      const roles = parseVerifyRoles(verified);
      if (!roles) throw new Error("Sign-in response did not include valid roles");
      const stored: StoredSession = {
        token: verified.token,
        address: verified.address ?? address,
        roles,
        exp: tokenExpiry(verified.token),
      };
      localStorage.setItem(storageKey(address), JSON.stringify(stored));
      setOwned(stored);
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setSigningIn(false);
    }
  }, [signMessageAsync]);

  const signIn = useCallback(async () => {
    if (address) await signInAs(address);
  }, [address, signInAs]);

  const connectAndSignIn = useCallback(async () => {
    setError(null);
    let account = address;
    if (!isConnected || !account) {
      try {
        const res = await connectAsync({ connector: connectors[0] });
        account = res.accounts[0];
      } catch (e) {
        setError(messageFor(e));
        return;
      }
    }
    if (account && !loadStored(account)) await signInAs(account);
  }, [address, isConnected, connectAsync, connectors, signInAs]);

  // Switching accounts in MetaMask while signed in asks the new account to sign
  // straight away. Nothing is requested on page load or after a sign-out.
  const prevAddress = useRef<Address | undefined>(undefined);
  const signedInAs = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevAddress.current;
    prevAddress.current = address;
    if (!hydrated || !address || !prev || prev.toLowerCase() === address.toLowerCase()) return;
    if (signedInAs.current !== prev.toLowerCase()) return;
    if (loadStored(address)) return;
    // a quick second switch cancels the first request
    const t = setTimeout(() => void signInAs(address), 0);
    return () => clearTimeout(t);
  }, [address, hydrated, signInAs]);
  useEffect(() => {
    signedInAs.current = session ? session.address.toLowerCase() : null;
  }, [session]);

  // POST /auth/refresh swaps the stored JWT for one carrying the wallet's
  // current roles; the address and expiry come from the fresh token.
  const refresh = useCallback(async (): Promise<boolean> => {
    const current = sessionRef.current;
    if (!current) return false;
    try {
      const res = await refreshSession();
      const roles = parseVerifyRoles(res);
      if (!res.token || !roles) return false;
      const stored: StoredSession = {
        token: res.token,
        address: res.address ?? current.address,
        roles,
        exp: tokenExpiry(res.token),
      };
      localStorage.setItem(storageKey(stored.address), JSON.stringify(stored));
      setOwned(stored);
      return true;
    } catch {
      return false;
    }
  }, []);

  const signOut = useCallback(() => {
    if (address) localStorage.removeItem(storageKey(address));
    setOwned(null);
    setError(null);
    setExpiryTick((x) => x + 1);
  }, [address]);

  const status: SessionStatus = !isConnected || !address
    ? "signedOut"
    : signingIn
      ? "signingIn"
      : !hydrated
        ? "checking"
        : session
          ? "signedIn"
          : "signedOut";

  const value = useMemo<SessionContextValue>(
    () => ({
      address: session?.address ?? null,
      roles: session?.roles ?? [],
      token: session?.token ?? null,
      status,
      error,
      signIn,
      connectAndSignIn,
      connecting,
      refresh,
      signOut,
    }),
    [session, status, error, signIn, connectAndSignIn, connecting, refresh, signOut],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside <SessionProvider>");
  return ctx;
}
