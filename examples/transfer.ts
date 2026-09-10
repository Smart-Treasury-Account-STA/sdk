/**
 * Prepare, sign, and submit a single transfer payment from a Smart
 * Treasury Account.
 *
 * Run: SIGNER_SECRET=S... FEE_SOURCE_SECRET=S... ASSET_CONTRACT_ID=C... npx tsx examples/transfer.ts
 * Add STA_NETWORK=mainnet STA_MAINNET_RPC_URL=... for mainnet (see network.ts).
 * `ASSET_CONTRACT_ID` is the asset's SAC id -- on mainnet `MAINNET_ASSETS.XLM`
 * or `MAINNET_ASSETS.USDC` are the two the example treasury's policy allows.
 */
import { Keypair } from "@stellar/stellar-sdk";
import { MAINNET_ASSETS, prepareTransferPayment, signAndSubmit, readPolicyVersion } from "../src/index.js";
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

  const tx = await prepareTransferPayment(
    {
      net,
      feeSourceAddress: feeSource.publicKey(),
      signerAddress: signer.publicKey(),
      sign: signer,
    },
    {
      asset,
      destination: "GDESTINATION...",
      amount: 100_0000000n, // 10 XLM at 7 decimals
      nonce: BigInt(Date.now()), // any nonce not previously consumed on this account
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
