/**
 * Show what a wallet will be asked to authorize for one exact payment,
 * before anything is signed: the invocation tree the host records for
 * `execute_transfer_payment`, how many authorization contexts it has, the
 * context rule id the SDK will attach to each, and the inclusion fee the
 * transaction would bid right now. Read-only -- no secret key, nothing
 * submitted.
 *
 * Run (testnet):
 *   SOURCE_ADDRESS=G... ASSET_CONTRACT_ID=C... DESTINATION=G... npx tsx examples/inspect-auth-tree.ts
 * Run (mainnet):
 *   STA_NETWORK=mainnet STA_MAINNET_RPC_URL=https://<your-provider> DESTINATION=G... npx tsx examples/inspect-auth-tree.ts
 * Optional: AMOUNT (stroops, default 1_0000000 = one unit at 7 decimals),
 * CONTEXT_RULE_ID (default 0, the founding rule).
 *
 * Discovery is a recording-mode simulation, and a simulation *executes* the
 * call: the treasury's policy runs and the nonce must be unused. The
 * arguments therefore have to describe a payment the treasury would accept
 * -- an allowed asset and destination, an amount within the cap. When the
 * host refuses, this example prints the refusal instead of a tree: "nothing
 * to sign, the treasury rejects this payment" is a valid answer, and the
 * same one `prepareTransferPayment` would give.
 */
import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  MAINNET_ASSETS,
  countAuthContexts,
  discoverSmartAccountInvocation,
  encodeTransferArgs,
  inclusionFee,
  readPolicyVersion,
  resolveContextRuleIds,
  serverFor,
} from "../src/index.js";
import { selectNetwork } from "./network.js";

// docs/MAINNET_DEPLOYMENT.md §1 -- the example treasury's owner / founding signer.
const MAINNET_EXAMPLE_OWNER =
  "GAHNF7XS5D2YLNK3PPW5DVEDJDKVEE5NJ6POQVMM36HODCNVALTSNIY7";

function describeArg(arg: xdr.ScVal): string {
  try {
    const value: unknown = scValToNative(arg);
    if (typeof value === "bigint") return value.toString();
    if (Buffer.isBuffer(value)) return `0x${value.toString("hex")}`;
    if (typeof value === "string") return value;
    return JSON.stringify(value, (_key, v: unknown) =>
      typeof v === "bigint" ? v.toString() : v,
    );
  } catch {
    return `<${arg.switch().name}>`;
  }
}

/** One line per node, indented by depth: `contract.function(args)`. */
function printInvocation(
  node: xdr.SorobanAuthorizedInvocation,
  depth = 0,
): void {
  const fn = node.function();
  const indent = "  ".repeat(depth);
  if (fn.switch().name === "sorobanAuthorizedFunctionTypeContractFn") {
    const call = fn.contractFn();
    const contract = Address.fromScAddress(call.contractAddress()).toString();
    const args = call.args().map(describeArg).join(", ");
    console.log(
      `${indent}${contract}.${call.functionName().toString()}(${args})`,
    );
  } else {
    console.log(`${indent}<${fn.switch().name}>`);
  }
  for (const sub of node.subInvocations()) printInvocation(sub, depth + 1);
}

async function main() {
  const net = selectNetwork();
  const source =
    process.env.SOURCE_ADDRESS ??
    (net.network === "mainnet" ? MAINNET_EXAMPLE_OWNER : undefined);
  if (!source) {
    throw new Error(
      "Set SOURCE_ADDRESS to any account that exists on testnet.",
    );
  }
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

  const [expectedPolicyVersion, fee] = await Promise.all([
    readPolicyVersion(net, source),
    inclusionFee(serverFor(net)),
  ]);

  console.log(`network: ${net.network}`);
  console.log(`smart_account: ${net.contracts.smartAccount}`);
  console.log(`policy version: ${expectedPolicyVersion}`);
  console.log(`inclusion fee bid: ${fee} stroops`);

  let tree: xdr.SorobanAuthorizedInvocation;
  try {
    tree = await discoverSmartAccountInvocation(
      net,
      source,
      "execute_transfer_payment",
      encodeTransferArgs({
        asset,
        destination,
        amount,
        nonce: BigInt(Date.now()),
        expectedPolicyVersion,
      }),
    );
  } catch (err) {
    console.log(
      "nothing to sign -- the host refused to record a tree (policy, nonce, or a bad argument):",
    );
    console.log(`  ${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  const contexts = countAuthContexts(tree);
  console.log("authorization tree the wallet will sign over:");
  printInvocation(tree);
  console.log(`authorization contexts: ${contexts}`);
  console.log(
    `context_rule_ids: [${resolveContextRuleIds([ruleId], contexts).join(", ")}] (rule ${ruleId} applied to every node)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
