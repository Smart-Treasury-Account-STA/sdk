/**
 * Prepare, sign, and submit a split payment (one asset, multiple
 * recipients, matching amounts) from a Smart Treasury Account.
 *
 * Run: SIGNER_SECRET=S... FEE_SOURCE_SECRET=S... ASSET_CONTRACT_ID=C... npx tsx examples/split-payment.ts
 * Add STA_NETWORK=mainnet STA_MAINNET_RPC_URL=... for mainnet (see network.ts).
 */
import { Keypair } from "@stellar/stellar-sdk";
import { MAINNET_ASSETS, prepareSplitPayment, signAndSubmit, readPolicyVersion } from "../src/index.js";
import { selectNetwork } from "./network.js";

async function main() {
  const net = selectNetwork();
  const asset = process.env.ASSET_CONTRACT_ID ?? (net.network === "mainnet" ? MAINNET_ASSETS.XLM : undefined);
  if (!asset) {
    throw new Error("Set ASSET_CONTRACT_ID to the asset's SAC contract id.");
  }
  const signer = Keypair.fromSecret(process.env.SIGNER_SECRET!);
  const feeSource = Keypair.fromSecret(process.env.FEE_SOURCE_SECRET ?? process.env.SIGNER_SECRET!);

  const expectedPolicyVersion = await readPolicyVersion(net, feeSource.publicKey());

  const tx = await prepareSplitPayment(
    {
      net,
      feeSourceAddress: feeSource.publicKey(),
      signerAddress: signer.publicKey(),
      sign: signer,
    },
    {
      asset,
      recipients: ["GRECIPIENT_ONE...", "GRECIPIENT_TWO..."],
      amounts: [50_0000000n, 50_0000000n],
      nonce: BigInt(Date.now()),
      expectedPolicyVersion,
    },
  );

  const result = await signAndSubmit(net, tx, feeSource);
  console.log("submitted, ledger:", result.ledger);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
