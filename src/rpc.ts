/**
 * The one place this SDK constructs an `rpc.Server`, so that
 * `NetworkConfig.rpcHeaders` (a mainnet provider's API key, typically)
 * reaches every RPC call -- reads, simulations, and submissions alike.
 */
import { rpc } from "@stellar/stellar-sdk";

import type { NetworkConfig } from "./config";

export function serverFor(net: NetworkConfig): rpc.Server {
  return new rpc.Server(net.rpcUrl, net.rpcHeaders ? { headers: net.rpcHeaders } : {});
}
