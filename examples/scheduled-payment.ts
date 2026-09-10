/**
 * Create a scheduled (recurring) payment, then cancel it.
 *
 * Run: SIGNER_SECRET=S... FEE_SOURCE_SECRET=S... ASSET_CONTRACT_ID=C... npx tsx examples/scheduled-payment.ts
 * Add STA_NETWORK=mainnet STA_MAINNET_RPC_URL=... for mainnet (see network.ts).
 */
import { randomBytes } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import {
  MAINNET_ASSETS,
  prepareScheduledPayment,
  prepareCancelScheduledPayment,
  signAndSubmit,
} from "../src/index.js";
import { selectNetwork } from "./network.js";

async function main() {
  const net = selectNetwork();
  const asset = process.env.ASSET_CONTRACT_ID ?? (net.network === "mainnet" ? MAINNET_ASSETS.XLM : undefined);
  if (!asset) {
    throw new Error("Set ASSET_CONTRACT_ID to the asset's SAC contract id.");
  }
  const signer = Keypair.fromSecret(process.env.SIGNER_SECRET!);
  const feeSource = Keypair.fromSecret(process.env.FEE_SOURCE_SECRET ?? process.env.SIGNER_SECRET!);

  const intentId = randomBytes(32);
  const opts = {
    net,
    feeSourceAddress: feeSource.publicKey(),
    signerAddress: signer.publicKey(),
    sign: signer,
  };

  const createTx = await prepareScheduledPayment(opts, {
    intent_id: intentId,
    asset,
    destination: "GDESTINATION...",
    amount: 10_0000000n,
    start_ledger: 0, // 0 = starts immediately at the current ledger
    end_ledger: 0, // 0 = no end
    interval_ledgers: 17280, // ~1 day at 5s/ledger
    max_executions: 5,
    execution_count: 0, // ignored/overwritten server-side, see field doc comment
    policy_version: 0, // ignored/overwritten server-side, see field doc comment
    adapter: net.contracts.transferAdapter, // ignored/overwritten server-side, see field doc comment
    cancelled: false,
  });
  const createResult = await signAndSubmit(net, createTx, feeSource);
  console.log("created, ledger:", createResult.ledger);

  // Later, to stop it before max_executions is reached:
  const cancelTx = await prepareCancelScheduledPayment(opts, intentId);
  const cancelResult = await signAndSubmit(net, cancelTx, feeSource);
  console.log("cancelled, ledger:", cancelResult.ledger);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
