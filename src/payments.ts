/**
 * Transaction-preparation helpers: prepare -> simulate -> approve. Each
 * function returns a prepared, auth-entry-attached `Transaction` --
 * simulated (fee/resource estimation) with the custom `smart_account`
 * `AuthPayload` entries already present, ready for the caller to sign the
 * envelope with a fee-paying account and submit (see `signAndSubmit`
 * below). None of these functions touch a wallet directly -- signing is
 * always an injected `Keypair | SigningCallback` (see `auth.ts`), so a
 * browser dApp can swap in a connected wallet's `signAuthEntry` without
 * changing anything here.
 *
 * Call args are hand-encoded (`transferArgs`, `splitArgs`,
 * `scheduledIntentScVal`, below) against the contracts' real signatures,
 * rather than through a generated-bindings client's
 * `.spec.funcArgsToScVals(...)` -- see `auth.ts`'s module doc comment for
 * why this SDK avoids depending on those generated bindings directly.
 */
import {
  Account,
  Keypair,
  Operation,
  TransactionBuilder,
  BASE_FEE,
  rpc,
  xdr,
  type SigningCallback,
  type Transaction,
} from "@stellar/stellar-sdk";

import {
  addressScVal,
  boolScVal,
  bytesN32ScVal,
  i128ScVal,
  structScVal,
  u32ScVal,
  u64ScVal,
} from "./scval";
import {
  buildExecutorAuthEntry,
  buildSmartAccountAuthEntries,
  countAuthContexts,
  selectInvocationForAddress,
} from "./auth";
import type { NetworkConfig } from "./config";
import { inclusionFee } from "./fee";
import { serverFor } from "./rpc";

const DEFAULT_EXPIRATION_WINDOW_LEDGERS = 100;
const POLL_INTERVAL_MS = 3000;
const MAX_POLL_ATTEMPTS = 40; // ~2 minutes at POLL_INTERVAL_MS

/**
 * Builds, simulates, and returns a prepared `Transaction` invoking one
 * contract function with a given set of auth entries already attached.
 * Shared scaffolding for every `prepare*` helper below (signer-authored
 * `smart_account` calls and the relayer's `execute_scheduled_payment`
 * alike) -- only the auth entries and operation args actually differ
 * between them. Takes an already-fetched `sourceAccount` rather than
 * fetching it itself, so callers can build auth entries (a signing round
 * trip, possibly a wallet prompt) and fetch the source account
 * concurrently instead of serially.
 */
function buildAndPrepareTransaction(
  server: rpc.Server,
  net: NetworkConfig,
  sourceAccount: Account,
  contract: string,
  functionName: string,
  args: xdr.ScVal[],
  auth: xdr.SorobanAuthorizationEntry[],
  fee: string,
): Promise<Transaction> {
  // `prepareTransaction` adds the simulated resource fee to this bid; it
  // does not raise the bid itself. See `fee.ts` for why BASE_FEE is not it.
  const builder = new TransactionBuilder(sourceAccount, {
    fee,
    networkPassphrase: net.networkPassphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract,
        function: functionName,
        args,
        auth,
      }),
    )
    .setTimeout(120)
    .build();

  return server.prepareTransaction(builder);
}

export interface PrepareOptions {
  net: NetworkConfig;
  /** Any funded account that pays the network fee -- independent of who
   * authorizes the `smart_account` call. Only its public key is needed to
   * build the transaction. */
  feeSourceAddress: string;
  signerAddress: string;
  sign: Keypair | SigningCallback;
  /** The context rule(s) the signer is registered under. Either one id per
   * authorization context the call produces (see `countAuthContexts`), or a
   * single id, applied to every context. Default: `[0]`, the founding rule. */
  contextRuleIds?: number[];
  /** Inclusion-fee bid in stroops. Default: `inclusionFee(server)`, a
   * market-driven bid that mainnet accepts; pass one only to pin it. */
  fee?: string;
}

/**
 * Asks the host which invocation tree the treasury has to authorize for a
 * `smart_account` call, by simulating it with no auth entries (recording
 * mode). This is the tree Entry A must be built over: for a transfer or a
 * split it has two nodes (the entrypoint, then the SAC `transfer` reached
 * through the adapter), and an Entry A built over the entrypoint alone is
 * refused with `Error(Auth, InvalidAction)`. Verified against the deployed
 * contracts on testnet (2026-09-11) and documented in the smart-contracts
 * repo's DAPP_INTEGRATION_SPEC.md.
 */
export async function discoverSmartAccountInvocation(
  net: NetworkConfig,
  feeSourceAddress: string,
  functionName: string,
  args: xdr.ScVal[],
): Promise<xdr.SorobanAuthorizedInvocation> {
  const server = serverFor(net);
  const source = await server.getAccount(feeSourceAddress);
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: net.networkPassphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: net.contracts.smartAccount,
        function: functionName,
        args,
        auth: [],
      }),
    )
    .setTimeout(60)
    .build();

  const simulation = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(simulation)) {
    throw new Error(simulation.error);
  }
  const recorded = selectInvocationForAddress(
    simulation.result?.auth ?? [],
    net.contracts.smartAccount,
  );
  if (!recorded) {
    throw new Error(
      `Simulating ${functionName} recorded no authorization requirement for ${net.contracts.smartAccount}.`,
    );
  }
  return recorded;
}

/** One context rule id per authorization context, from either form the
 * caller may give. A mismatch is an error rather than a guess: the contract
 * would reject it anyway, with a far less specific message. */
export function resolveContextRuleIds(
  contextRuleIds: number[] | undefined,
  contexts: number,
): number[] {
  const provided = contextRuleIds ?? [0];
  if (provided.length === contexts) return provided;
  if (provided.length === 1)
    return Array.from({ length: contexts }, () => provided[0]);
  throw new Error(
    `contextRuleIds has ${provided.length} ids but this call produces ${contexts} authorization contexts; pass one id, or exactly ${contexts}.`,
  );
}

async function prepareSmartAccountCall(
  opts: PrepareOptions,
  functionName: string,
  args: xdr.ScVal[],
): Promise<Transaction> {
  const server = serverFor(opts.net);
  const [latestLedger, rootInvocation, fee] = await Promise.all([
    server.getLatestLedger(),
    discoverSmartAccountInvocation(
      opts.net,
      opts.feeSourceAddress,
      functionName,
      args,
    ),
    opts.fee ?? inclusionFee(server),
  ]);
  const signatureExpirationLedger =
    latestLedger.sequence + DEFAULT_EXPIRATION_WINDOW_LEDGERS;

  // Neither depends on the other's result -- run the signing round trip
  // (possibly a wallet prompt) and the account-fetch RPC call concurrently
  // rather than paying both latencies serially. The account is fetched
  // fresh rather than reused from discovery: `TransactionBuilder.build()`
  // increments the sequence of the `Account` it is given.
  const [[entryA, entryB], sourceAccount] = await Promise.all([
    buildSmartAccountAuthEntries({
      smartAccountId: opts.net.contracts.smartAccount,
      rootInvocation,
      signerAddress: opts.signerAddress,
      sign: opts.sign,
      networkPassphrase: opts.net.networkPassphrase,
      contextRuleIds: resolveContextRuleIds(
        opts.contextRuleIds,
        countAuthContexts(rootInvocation),
      ),
      signatureExpirationLedger,
    }),
    server.getAccount(opts.feeSourceAddress),
  ]);

  return buildAndPrepareTransaction(
    server,
    opts.net,
    sourceAccount,
    opts.net.contracts.smartAccount,
    functionName,
    args,
    [entryA, entryB],
    fee,
  );
}

export interface TransferPaymentArgs {
  asset: string;
  destination: string;
  amount: bigint;
  nonce: bigint;
  expectedPolicyVersion: number;
}

/** `execute_transfer_payment`'s argument list, in the contract's order.
 * Exported so a consumer can simulate the call before asking a wallet to
 * sign it (see `discoverSmartAccountInvocation`). */
export function encodeTransferArgs(payment: TransferPaymentArgs): xdr.ScVal[] {
  return [
    addressScVal(payment.asset),
    addressScVal(payment.destination),
    i128ScVal(payment.amount),
    u64ScVal(payment.nonce),
    u32ScVal(payment.expectedPolicyVersion),
  ];
}

export async function prepareTransferPayment(
  opts: PrepareOptions,
  payment: TransferPaymentArgs,
): Promise<Transaction> {
  return prepareSmartAccountCall(
    opts,
    "execute_transfer_payment",
    encodeTransferArgs(payment),
  );
}

export interface SplitPaymentArgs {
  asset: string;
  recipients: string[];
  amounts: bigint[];
  nonce: bigint;
  expectedPolicyVersion: number;
}

/** `execute_split_payment`'s argument list, in the contract's order. */
export function encodeSplitArgs(payment: SplitPaymentArgs): xdr.ScVal[] {
  return [
    addressScVal(payment.asset),
    xdr.ScVal.scvVec(payment.recipients.map(addressScVal)),
    xdr.ScVal.scvVec(payment.amounts.map(i128ScVal)),
    u64ScVal(payment.nonce),
    u32ScVal(payment.expectedPolicyVersion),
  ];
}

export async function prepareSplitPayment(
  opts: PrepareOptions,
  payment: SplitPaymentArgs,
): Promise<Transaction> {
  return prepareSmartAccountCall(
    opts,
    "execute_split_payment",
    encodeSplitArgs(payment),
  );
}

export interface ScheduledIntentArgs {
  intent_id: Buffer;
  asset: string;
  destination: string;
  amount: bigint;
  start_ledger: number;
  end_ledger: number;
  interval_ledgers: number;
  max_executions: number;
  /** Ignored/overwritten server-side, pinned to `0` at creation -- pass any
   * placeholder value; read the resolved field back from the
   * `IntentCreated` event or a follow-up `get_intent` read. */
  execution_count: number;
  /** Ignored/overwritten server-side, pinned to `policy_engine.version()`
   * at creation time -- see `execution_count` above. */
  policy_version: number;
  /** Ignored/overwritten server-side, pinned to the currently configured
   * `transfer_adapter` at creation time -- see `execution_count` above. */
  adapter: string;
  cancelled: boolean;
}

/** The `ScheduledIntent` struct `create_scheduled_payment` takes. */
export function encodeScheduledIntent(intent: ScheduledIntentArgs): xdr.ScVal {
  return structScVal({
    intent_id: bytesN32ScVal(intent.intent_id),
    asset: addressScVal(intent.asset),
    destination: addressScVal(intent.destination),
    amount: i128ScVal(intent.amount),
    start_ledger: u32ScVal(intent.start_ledger),
    end_ledger: u32ScVal(intent.end_ledger),
    interval_ledgers: u32ScVal(intent.interval_ledgers),
    max_executions: u32ScVal(intent.max_executions),
    execution_count: u32ScVal(intent.execution_count),
    policy_version: u32ScVal(intent.policy_version),
    adapter: addressScVal(intent.adapter),
    cancelled: boolScVal(intent.cancelled),
  });
}

/** `intent`'s caller-supplied `policy_version`/`adapter` are ignored and
 * overwritten by the contract (pinned to current values at approval time)
 * -- pass any placeholder value; read the resolved fields back from the
 * `IntentCreated` event or a follow-up `get_intent` read. */
export async function prepareScheduledPayment(
  opts: PrepareOptions,
  intent: ScheduledIntentArgs,
): Promise<Transaction> {
  return prepareSmartAccountCall(opts, "create_scheduled_payment", [
    encodeScheduledIntent(intent),
  ]);
}

export async function prepareCancelScheduledPayment(
  opts: PrepareOptions,
  intentId: Buffer,
): Promise<Transaction> {
  const args = [bytesN32ScVal(intentId)];
  return prepareSmartAccountCall(opts, "cancel_scheduled_payment", args);
}

/** Names the reason the network refused a transaction at submission: a
 * `sendTransaction` status of ERROR means it never reached a ledger, and
 * `errorResult`'s result code (txBadAuth, txInsufficientFee, txBadSeq, ...)
 * is the only diagnosis there is. */
function describeSubmissionRejection(
  errorResult?: xdr.TransactionResult,
): string {
  if (!errorResult) return "ERROR (the RPC gave no result code)";
  return errorResult.result().switch().name;
}

/**
 * Submits an already-signed transaction and polls until a terminal status.
 *
 * Takes the envelope signed, whoever signed it: a `Keypair` server-side
 * (see `signAndSubmit`), or a wallet's `signTransaction` in a browser --
 * `new Transaction(signedXdr, net.networkPassphrase)` turns the wallet's
 * reply back into the `Transaction` this wants.
 */
export async function submitTransaction(
  net: NetworkConfig,
  tx: Transaction,
): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  const server = serverFor(net);
  const sendResponse = await server.sendTransaction(tx);
  if (sendResponse.status === "ERROR") {
    throw new Error(
      `Submission failed: ${describeSubmissionRejection(sendResponse.errorResult)}`,
    );
  }

  let response = await server.getTransaction(sendResponse.hash);
  for (
    let attempt = 0;
    response.status === rpc.Api.GetTransactionStatus.NOT_FOUND &&
    attempt < MAX_POLL_ATTEMPTS;
    attempt++
  ) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    response = await server.getTransaction(sendResponse.hash);
  }
  if (response.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    throw new Error(
      `transaction ${sendResponse.hash} not found after ${MAX_POLL_ATTEMPTS} polling attempts`,
    );
  }
  if (response.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(
      `transaction ${sendResponse.hash} failed: ${JSON.stringify(response)}`,
    );
  }
  return response;
}

/** Signs the transaction envelope with the fee-paying account's key
 * (independent of the `smart_account` auth entries, already attached by
 * `prepare*`) and submits it, polling until a terminal status. */
export async function signAndSubmit(
  net: NetworkConfig,
  tx: Transaction,
  feeSourceKeypair: Keypair,
): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
  tx.sign(feeSourceKeypair);
  return submitTransaction(net, tx);
}

export interface RelayerExecuteOptions {
  net: NetworkConfig;
  intentId: Buffer;
  childSequence: number;
  executorAddress: string;
  sign: Keypair | SigningCallback;
  /** Inclusion-fee bid in stroops. Default: `inclusionFee(server)`. */
  fee?: string;
}

/**
 * Prepares a relayer's `execute_scheduled_payment` call. Unlike the
 * signer-authored payment helpers above, this needs no `smart_account`
 * `AuthPayload` at all -- only an explicit authorization entry for
 * `intent_registry.mark_child_executed`'s `Executor` requirement (see
 * `buildExecutorAuthEntry`'s doc comment in `auth.ts`).
 */
export async function prepareRelayerExecution(
  opts: RelayerExecuteOptions,
): Promise<Transaction> {
  const server = serverFor(opts.net);
  const [latestLedger, fee] = await Promise.all([
    server.getLatestLedger(),
    opts.fee ?? inclusionFee(server),
  ]);
  const signatureExpirationLedger =
    latestLedger.sequence + DEFAULT_EXPIRATION_WINDOW_LEDGERS;

  const [executorEntry, sourceAccount] = await Promise.all([
    buildExecutorAuthEntry({
      intentRegistryId: opts.net.contracts.intentRegistry,
      intentId: opts.intentId,
      childSequence: opts.childSequence,
      executorAddress: opts.executorAddress,
      sign: opts.sign,
      networkPassphrase: opts.net.networkPassphrase,
      signatureExpirationLedger,
    }),
    server.getAccount(opts.executorAddress),
  ]);

  const args = [bytesN32ScVal(opts.intentId), u32ScVal(opts.childSequence)];
  return buildAndPrepareTransaction(
    server,
    opts.net,
    sourceAccount,
    opts.net.contracts.smartAccount,
    "execute_scheduled_payment",
    args,
    [executorEntry],
    fee,
  );
}

export { Account };
