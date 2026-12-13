// Injected EIP-1193 wallet shim for the e2e runs. Reports isMetaMask, announces
// over EIP-6963, and forwards all RPC through an exposed bridge function to the
// Hardhat node (which holds the unlocked accounts, so no CORS and no keys in
// the browser). The test drives identity with __e2e.setAccount/setChainOverride.
export async function attachWallet(page, rpcUrl, initialAccount = null) {
  await page.exposeFunction("__e2eRpc", async ({ method, params }) => {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params ?? [] }),
    });
    const json = await response.json();
    if (json.error) {
      const error = new Error(json.error.message ?? "rpc error");
      if (json.error.data !== undefined) error.data = json.error.data;
      throw error;
    }
    return json.result;
  });

  await page.addInitScript((initial) => {
    const listeners = new Map();
    // MetaMask remembers the authorized account across reloads; keep it per
    // origin so a page.goto reconnects the way a real wallet would.
    const KEY = "__e2eAccount";
    const readStored = () => {
      try {
        return localStorage.getItem(KEY);
      } catch {
        return null; // about:blank has no storage
      }
    };
    let account = readStored() ?? initial;
    let chainOverride = null;
    let realChainId = null;

    const emit = (event, ...args) => {
      for (const fn of listeners.get(event) ?? []) {
        try {
          fn(...args);
        } catch {
          // a connector callback throwing must not break the provider
        }
      }
    };

    const callNode = async (method, params) => {
      return await window.__e2eRpc({ method, params });
    };

    const getRealChainId = async () => {
      if (realChainId === null) realChainId = await callNode("eth_chainId", []);
      return realChainId;
    };

    const request = async ({ method, params }) => {
      switch (method) {
        case "eth_requestAccounts":
        case "eth_accounts":
          return account === null ? [] : [account];
        case "eth_chainId":
          return chainOverride ?? (await getRealChainId());
        case "wallet_switchEthereumChain": {
          const requested = params?.[0]?.chainId ?? null;
          chainOverride = requested === (await getRealChainId()) ? null : requested;
          emit("chainChanged", chainOverride ?? (await getRealChainId()));
          return null;
        }
        case "wallet_addEthereumChain":
          return null;
        case "wallet_requestPermissions":
          return [{ parentCapability: "eth_accounts" }];
        case "wallet_revokePermissions":
          return null;
        default:
          return callNode(method, params);
      }
    };

    const provider = {
      isMetaMask: true,
      request,
      on(event, fn) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
        return provider;
      },
      removeListener(event, fn) {
        listeners.get(event)?.delete(fn);
        return provider;
      },
      off(event, fn) {
        return provider.removeListener(event, fn);
      },
      once(event, fn) {
        const wrapped = (...args) => {
          provider.removeListener(event, wrapped);
          fn(...args);
        };
        return provider.on(event, wrapped);
      },
      removeAllListeners(event) {
        if (event === undefined) listeners.clear();
        else listeners.delete(event);
        return provider;
      },
    };

    window.ethereum = provider;

    // EIP-6963: also present itself as MetaMask's provider record.
    const info = {
      uuid: crypto.randomUUID(),
      name: "MetaMask",
      rdns: "io.metamask",
      icon: "",
    };
    const announce = () => {
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info, provider } }));
    };
    window.addEventListener("eip6963:requestProvider", announce);
    announce();

    window.__e2e = {
      setAccount(next) {
        account = next;
        try {
          if (next === null) localStorage.removeItem(KEY);
          else localStorage.setItem(KEY, next);
        } catch {
          // about:blank has no storage
        }
        emit("accountsChanged", next === null ? [] : [next]);
      },
      async setChainOverride(hexOrNull) {
        chainOverride = hexOrNull;
        emit("chainChanged", hexOrNull ?? (await getRealChainId()));
      },
    };
  }, initialAccount);
}
