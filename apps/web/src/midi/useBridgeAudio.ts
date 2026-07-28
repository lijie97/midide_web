import { useEffect, useState } from "react";
import { midiBridge, type BridgeHello, type BridgeStatus } from "./bridgeClient";

/** Observe local helper connection (latency path only). */
export function useBridgeAudio() {
  const [status, setStatus] = useState<BridgeStatus>(midiBridge.status);
  const [error, setError] = useState(midiBridge.error);
  const [hello, setHello] = useState<BridgeHello | null>(midiBridge.hello);

  useEffect(() => {
    return midiBridge.subscribeStatus(() => {
      setStatus(midiBridge.status);
      setError(midiBridge.error);
      setHello(midiBridge.hello);
    });
  }, []);

  return {
    status,
    connected: status === "open",
    connecting: status === "connecting",
    error,
    hello,
  };
}
