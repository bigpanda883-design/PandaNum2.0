import { useEffect } from "react";
import { fetchBalance } from "../wallet/walletStore.js";

export function useWalletSync(intervalMs = 15000) {
  useEffect(() => {
    const controller = new AbortController();
    const sync = () => fetchBalance({ signal: controller.signal }).catch(() => {});

    sync(); // on mount
    const id = setInterval(sync, intervalMs); // while the page is open
    const onFocus = () => sync(); // when the user returns from their bank app
    window.addEventListener("focus", onFocus);

    return () => {
      controller.abort();
      clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [intervalMs]);
}