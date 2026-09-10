import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Account,
  Address,
  Keypair,
  TransactionBuilder,
  Transaction,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

import { buildInvocation } from "./auth";
import { TESTNET } from "./config";
import {
  discoverSmartAccountInvocation,
  prepareRelayerExecution,
  prepareTransferPayment,
  resolveContextRuleIds,
  submitTransaction,
} from "./payments";
import * as rpcModule from "./rpc";

const SMART_ACCOUNT = TESTNET.contracts.smartAccount;
const ASSET = "CCOUVA654JH2V6B7LNTKHJP5DF3QA553RS2IIWXSGPDFH2N3QILIVU5L";
const DESTINATION = "GCOMBIYWZ3HIMAS7FLFERQMVZIDVIMFZAAV7A2KMCDV3RAKP5NL5R5BM";

/** What recording mode reports for a transfer on the deployed contracts:
 * the entrypoint with the SAC `transfer` under it -- two auth contexts. */
function recordedTransferTree() {
  return buildInvocation({
    contractId: SMART_ACCOUNT,
    functionName: "execute_transfer_payment",
    args: [],
    subInvocations: [
      buildInvocation({
        contractId: ASSET,
        functionName: "transfer",
        args: [],
      }),
    ],
  });
}

function recordedEntry(
  address: string,
  invocation: xdr.SorobanAuthorizedInvocation,
) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(address).toScAddress(),
        nonce: xdr.Int64.fromString("0"),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: invocation,
  });
}

/** A fake `rpc.Server` covering exactly the calls `payments.ts` makes.
 * `prepareTransaction` echoes the transaction it was given, so a test can
 * read back the fee and auth entries the SDK attached. */
function fakeServer(overrides: Record<string, unknown> = {}) {
  const server = {
    getLatestLedger: vi.fn(async () => ({ sequence: 1_000_000 })),
    getAccount: vi.fn(async (id: string) => new Account(id, "1")),
    getFeeStats: vi.fn(async () => ({ sorobanInclusionFee: { p99: "300" } })),
    simulateTransaction: vi.fn(async () => ({
      result: { auth: [recordedEntry(SMART_ACCOUNT, recordedTransferTree())] },
    })),
    prepareTransaction: vi.fn(async (tx: Transaction) => tx),
    sendTransaction: vi.fn(),
    getTransaction: vi.fn(),
    ...overrides,
  };
  vi.spyOn(rpcModule, "serverFor").mockReturnValue(server as never);
  return server;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("resolveContextRuleIds", () => {
  it("repeats a single id across every context", () => {
    expect(resolveContextRuleIds([3], 2)).toEqual([3, 3]);
    expect(resolveContextRuleIds(undefined, 2)).toEqual([0, 0]);
  });

  it("passes an exact per-context list through", () => {
    expect(resolveContextRuleIds([1, 2], 2)).toEqual([1, 2]);
  });

  it("refuses a list that matches neither shape, naming both numbers", () => {
    expect(() => resolveContextRuleIds([1, 2, 3], 2)).toThrow(
      /3 ids .* 2 authorization contexts/,
    );
  });
});

describe("discoverSmartAccountInvocation", () => {
  it("returns the tree recording mode reported for the treasury, sub-invocations included", async () => {
    fakeServer();

    const tree = await discoverSmartAccountInvocation(
      TESTNET,
      DESTINATION,
      "execute_transfer_payment",
      [],
    );

    expect(tree.subInvocations()).toHaveLength(1);
    expect(
      tree
        .subInvocations()[0]
        .function()
        .contractFn()
        .functionName()
        .toString(),
    ).toBe("transfer");
  });

  it("fails loudly when the simulation recorded nothing for the treasury", async () => {
    fakeServer({
      simulateTransaction: vi.fn(async () => ({ result: { auth: [] } })),
    });

    await expect(
      discoverSmartAccountInvocation(
        TESTNET,
        DESTINATION,
        "execute_transfer_payment",
        [],
      ),
    ).rejects.toThrow(/recorded no authorization requirement/);
  });

  it("surfaces a simulation error as-is", async () => {
    fakeServer({
      simulateTransaction: vi.fn(async () => ({
        error: "HostError: Error(Contract, #7)",
      })),
    });

    await expect(
      discoverSmartAccountInvocation(
        TESTNET,
        DESTINATION,
        "execute_transfer_payment",
        [],
      ),
    ).rejects.toThrow("Error(Contract, #7)");
  });
});

describe("prepareTransferPayment", () => {
  const signer = Keypair.random();
  const payment = {
    asset: ASSET,
    destination: DESTINATION,
    amount: 1n,
    nonce: 7n,
    expectedPolicyVersion: 1,
  };

  it("builds Entry A over the recorded two-node tree with one context rule id per node", async () => {
    // The bug 0.2.0 shipped: an Entry A over the entrypoint alone, with a
    // single rule id, for a call that produces two contexts.
    fakeServer();

    const tx = await prepareTransferPayment(
      {
        net: TESTNET,
        feeSourceAddress: DESTINATION,
        signerAddress: signer.publicKey(),
        sign: signer,
      },
      payment,
    );

    const auth =
      tx.operations[0].type === "invokeHostFunction"
        ? tx.operations[0].auth!
        : [];
    expect(auth).toHaveLength(2);
    const [entryA] = auth;
    expect(entryA.rootInvocation().subInvocations()).toHaveLength(1);
    const payload = scValToNative(
      entryA.credentials().address().signature(),
    ) as { context_rule_ids: number[] };
    expect(payload.context_rule_ids).toEqual([0, 0]);
  });

  it("bids the market inclusion fee, not BASE_FEE", async () => {
    // txInsufficientFee on mainnet: 100 stroops is refused at submission.
    fakeServer();

    const tx = await prepareTransferPayment(
      {
        net: TESTNET,
        feeSourceAddress: DESTINATION,
        signerAddress: signer.publicKey(),
        sign: signer,
      },
      payment,
    );

    expect(tx.fee).toBe("3000");
  });

  it("honours a pinned fee", async () => {
    fakeServer();

    const tx = await prepareTransferPayment(
      {
        net: TESTNET,
        feeSourceAddress: DESTINATION,
        signerAddress: signer.publicKey(),
        sign: signer,
        fee: "4242",
      },
      payment,
    );

    expect(tx.fee).toBe("4242");
  });
});

describe("prepareRelayerExecution", () => {
  it("bids the market inclusion fee too -- the relayer was the first to hit txInsufficientFee", async () => {
    const executor = Keypair.random();
    fakeServer();

    const tx = await prepareRelayerExecution({
      net: TESTNET,
      intentId: Buffer.alloc(32, 1),
      childSequence: 1,
      executorAddress: executor.publicKey(),
      sign: executor,
    });

    expect(tx.fee).toBe("3000");
  });
});

describe("submitTransaction", () => {
  function signedTx() {
    const kp = Keypair.random();
    const tx = new TransactionBuilder(new Account(kp.publicKey(), "1"), {
      fee: "100",
      networkPassphrase: TESTNET.networkPassphrase,
    })
      .setTimeout(30)
      .build();
    tx.sign(kp);
    return tx;
  }

  it("names the network's result code when submission is refused", async () => {
    fakeServer({
      sendTransaction: vi.fn(async () => ({
        status: "ERROR",
        errorResult: new xdr.TransactionResult({
          feeCharged: xdr.Int64.fromString("0"),
          result: xdr.TransactionResultResult.txInsufficientFee(),
          ext: new xdr.TransactionResultExt(0),
        }),
      })),
    });

    await expect(submitTransaction(TESTNET, signedTx())).rejects.toThrow(
      "Submission failed: txInsufficientFee",
    );
  });

  it("returns the confirmed transaction once polling sees SUCCESS", async () => {
    const server = fakeServer({
      sendTransaction: vi.fn(async () => ({ status: "PENDING", hash: "abc" })),
      getTransaction: vi
        .fn()
        .mockResolvedValueOnce({ status: "NOT_FOUND" })
        .mockResolvedValueOnce({ status: "SUCCESS", ledger: 5 }),
    });
    vi.useFakeTimers();
    try {
      const pending = submitTransaction(TESTNET, signedTx());
      await vi.runAllTimersAsync();
      const result = await pending;
      expect(result.ledger).toBe(5);
      expect(server.getTransaction).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
