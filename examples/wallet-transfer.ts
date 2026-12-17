/**
 * The browser flow: a transfer whose signatures come from a wallet, not from
 * a `Keypair` the program holds.
 *
 * A dApp signs nothing itself. It asks the wallet for the delegated signer's
 * authorization (Entry B, through `signAuthEntry`) and for the envelope
 * (through `signTransaction`), then hands the signed envelope to
 * `submitTransaction`. This example is that flow with the wallet stood in for
 * by a `Keypair`, so it runs in Node: `walletStandIn` below exposes the two
 * calls Freighter, xBull and the Stellar Wallets Kit expose, and the two
 * adapters -- `signAuthEntry` -> `SigningCallback`, `signTransaction` ->
 * `submitTransaction` -- are the code a dApp writes. Swap `walletStandIn` for
 * the real kit and the rest stays.
 *
 * It also shows the discovery half: the tree the host records for this
 * payment and how many authorization contexts it has -- that is how many
 * times the SDK will attach the context rule id you pass.
 *
 * Run: SIGNER_SECRET=S... ASSET_CONTRACT_ID=C... DESTINATION=G... npx tsx examples/wallet-transfer.ts
 * Optional: CONTEXT_RULE_ID (default 0), AMOUNT (stroops, default 1_0000000).
 * Add STA_NETWORK=mainnet STA_MAINNET_RPC_URL=... for mainnet (see network.ts).
 *
 * As in a browser, one wallet both authorizes the payment (it is a delegated
 * signer of the treasury) and pays the network fee, so it needs a little XLM.
 */
import {
  Keypair,
  Transaction,
  hash,
  xdr,
  type SigningCallback,
} from "@stellar/stellar-sdk";
import {
  MAINNET_ASSETS,
  countAuthContexts,
  discoverSmartAccountInvocation,
  encodeTransferArgs,
  prepareTransferPayment,
  readPolicyVersion,
  submitTransaction,
} from "../src/index.js";
import { selectNetwork } from "./network.js";

/** What a wallet exposes, reduced to the two calls this flow needs. The
 * shapes follow the Stellar Wallets Kit: XDR strings in, base64 out, plus
 * the address that actually signed. */
interface Wallet {
  address: string;
  signAuthEntry(
    preimageXdr: string,
  ): Promise<{ signedAuthEntry: string; signerAddress: string }>;
  signTransaction(
    txXdr: string,
  ): Promise<{ signedTxXdr: string; signerAddress: string }>;
}

/** A `Keypair` behaving like a wallet extension. */
function walletStandIn(keypair: Keypair, networkPassphrase: string): Wallet {
  const address = keypair.publicKey();
  return {
    address,
    async signAuthEntry(preimageXdr) {
      // A wallet signs the SHA-256 of the preimage XDR -- the same 32 bytes
      // `authorizeEntry` verifies the signature against.
      const preimage = xdr.HashIdPreimage.fromXDR(preimageXdr, "base64");
      const signature = keypair.sign(hash(preimage.toXDR()));
      return {
        signedAuthEntry: signature.toString("base64"),
        signerAddress: address,
      };
    },
    async signTransaction(txXdr) {
      const tx = new Transaction(txXdr, networkPassphrase);
      tx.sign(keypair);
      return { signedTxXdr: tx.toXDR(), signerAddress: address };
    },
  };
}

/**
 * The adapter a dApp writes once. `authorizeEntry` hands the callback the
 * preimage; the wallet returns its signature over the preimage's hash.
 *
 * The signer-address check is not decoration: Freighter signs with whichever
 * account is active in the extension and ignores the address the dApp asked
 * for, and a signature from another account is refused on chain only after
 * the user has approved two prompts.
 */
function walletSigningCallback(wallet: Wallet): SigningCallback {
  return async (preimage) => {
    const result = await wallet.signAuthEntry(preimage.toXDR("base64"));
    if (result.signerAddress !== wallet.address) {
      throw new Error(
        `The wallet signed as ${result.signerAddress}, not as ${wallet.address}.`,
      );
    }
    return Buffer.from(result.signedAuthEntry, "base64");
  };
}

async function main() {
  const net = selectNetwork();
  const asset =
    process.env.ASSET_CONTRACT_ID ??
    (net.network === "mainnet" ? MAINNET_ASSETS.XLM : undefined);
  if (!asset) {
    throw new Error("Set ASSET_CONTRACT_ID to the asset's SAC contract id.");
  }
  const destination = process.env.DESTINATION;
  if (!destination) {
    throw new Error(
      "Set DESTINATION to an account the treasury's policy allows.",
    );
  }
  const amount = BigInt(process.env.AMOUNT ?? "10000000");
  const ruleId = Number(process.env.CONTEXT_RULE_ID ?? "0");

  // In a browser this is the connected wallet.
  const wallet = walletStandIn(
    Keypair.fromSecret(process.env.SIGNER_SECRET!),
    net.networkPassphrase,
  );

  const expectedPolicyVersion = await readPolicyVersion(net, wallet.address);
  const payment = {
    asset,
    destination,
    amount,
    nonce: BigInt(Date.now()),
    expectedPolicyVersion,
  };

  // Discovery. `prepareTransferPayment` does this itself; asking first is
  // how a dApp can show the user what the wallet is about to be asked to
  // sign, and it is why `contextRuleIds` may be a single id: the SDK repeats
  // it once per context.
  const tree = await discoverSmartAccountInvocation(
    net,
    wallet.address,
    "execute_transfer_payment",
    encodeTransferArgs(payment),
  );
  const contexts = countAuthContexts(tree);
  console.log(
    `authorization contexts: ${contexts} -- rule ${ruleId} will be attached to each`,
  );

  // Wallet prompt 1 happens in here: Entry B, through the callback.
  const tx = await prepareTransferPayment(
    {
      net,
      feeSourceAddress: wallet.address,
      signerAddress: wallet.address,
      sign: walletSigningCallback(wallet),
      contextRuleIds: [ruleId],
    },
    payment,
  );

  // Wallet prompt 2: the envelope. The dApp never holds a signing key.
  const { signedTxXdr } = await wallet.signTransaction(tx.toXDR());
  const result = await submitTransaction(
    net,
    new Transaction(signedTxXdr, net.networkPassphrase),
  );
  console.log("submitted, ledger:", result.ledger, "hash:", result.txHash);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
