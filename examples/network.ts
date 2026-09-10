/**
 * Shared network selection for the examples.
 *
 * Default: testnet. Set `STA_NETWORK=mainnet` to run an example against the
 * live mainnet deployment -- which also requires `STA_MAINNET_RPC_URL` (and
 * `STA_MAINNET_RPC_HEADERS` if your provider takes an API key by header),
 * since SDF hosts no free public mainnet RPC. Mainnet transactions spend
 * real XLM.
 */
import { mainnet, TESTNET, type NetworkConfig } from "../src/index.js";

export function selectNetwork(): NetworkConfig {
  const name = process.env.STA_NETWORK ?? "testnet";
  switch (name) {
    case "testnet":
      return TESTNET;
    case "mainnet":
      return mainnet();
    default:
      throw new Error(`STA_NETWORK must be "testnet" or "mainnet", got "${name}".`);
  }
}
