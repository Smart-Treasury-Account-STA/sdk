/**
 * Read a treasury's live state: status, owner, policy version, context-rule
 * count, and the factory's registered WASM hashes. Read-only simulations --
 * no secret key, no fee, nothing submitted -- so this is the example to run
 * first against mainnet.
 *
 * Run (mainnet, the documented example treasury):
 *   STA_NETWORK=mainnet STA_MAINNET_RPC_URL=https://<your-provider> npx tsx examples/read-treasury.ts
 * Run (testnet):
 *   SOURCE_ADDRESS=G... npx tsx examples/read-treasury.ts
 *
 * `SOURCE_ADDRESS` is any account that exists on the chosen network; a
 * read-only simulation still needs a real source account to build the
 * transaction from. On mainnet it defaults to the example treasury's
 * documented owner.
 */
import {
  readAccountStatus,
  readContextRulesCount,
  readFactoryWasmHashes,
  readOwner,
  readPolicyVersion,
} from "../src/index.js";
import { selectNetwork } from "./network.js";

// docs/MAINNET_DEPLOYMENT.md §1 -- the example treasury's owner / founding signer.
const MAINNET_EXAMPLE_OWNER = "GAHNF7XS5D2YLNK3PPW5DVEDJDKVEE5NJ6POQVMM36HODCNVALTSNIY7";

async function main() {
  const net = selectNetwork();
  const source = process.env.SOURCE_ADDRESS ?? (net.network === "mainnet" ? MAINNET_EXAMPLE_OWNER : undefined);
  if (!source) {
    throw new Error("Set SOURCE_ADDRESS to any account that exists on testnet.");
  }

  console.log(`network: ${net.network}`);
  console.log(`smart_account: ${net.contracts.smartAccount}`);

  const [status, owner, policyVersion, ruleCount, wasmHashes] = await Promise.all([
    readAccountStatus(net, source),
    readOwner(net, source),
    readPolicyVersion(net, source),
    readContextRulesCount(net, source),
    readFactoryWasmHashes(net, source),
  ]);

  console.log("status:", status);
  console.log("owner:", owner);
  console.log("policy version:", policyVersion);
  console.log("context rules:", ruleCount);
  console.log("factory wasm hashes:");
  for (const [name, hash] of Object.entries(wasmHashes)) {
    console.log(`  ${name}: ${hash.toString("hex")}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
