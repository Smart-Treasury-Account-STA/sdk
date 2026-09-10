import { describe, expect, it, vi } from "vitest";
import { Address, Keypair, scValToNative, xdr } from "@stellar/stellar-sdk";

import {
  buildExecutorAuthEntry,
  buildInvocation,
  buildSmartAccountAuthEntries,
  countAuthContexts,
  selectInvocationForAddress,
  signaturePayload,
} from "./auth";

const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
const SMART_ACCOUNT =
  "CD6GY4UUTNPW4TUV7LDL5SELN4BBHJG4KDDT3W6G23DY6XCGM75MULMQ";
const INTENT_REGISTRY =
  "CAFIATSIZQSBILZJWVT4PVDXPVITJHLP6LPAVKDRHCA7I7XPZSLTRPUS";

describe("buildInvocation", () => {
  it("builds a contract-fn invocation with the given contract, function, and args", () => {
    const invocation = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "execute_transfer_payment",
      args: [],
    });

    const fn = invocation.function().contractFn();
    expect(fn.functionName().toString()).toBe("execute_transfer_payment");
    expect(Address.fromScAddress(fn.contractAddress()).toString()).toBe(
      SMART_ACCOUNT,
    );
    expect(invocation.subInvocations()).toEqual([]);
  });

  it("carries declared sub-invocations", () => {
    const child = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "transfer",
      args: [],
    });
    const parent = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "execute_transfer_payment",
      args: [],
      subInvocations: [child],
    });

    expect(parent.subInvocations()).toHaveLength(1);
  });
});

describe("signaturePayload", () => {
  it("is deterministic for identical inputs", () => {
    const invocation = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "status",
      args: [],
    });
    const a = signaturePayload(invocation, 42n, 1000, NETWORK_PASSPHRASE);
    const b = signaturePayload(invocation, 42n, 1000, NETWORK_PASSPHRASE);

    expect(a.equals(b)).toBe(true);
  });

  it("changes when the nonce changes — the whole point of a nonce", () => {
    const invocation = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "status",
      args: [],
    });
    const a = signaturePayload(invocation, 1n, 1000, NETWORK_PASSPHRASE);
    const b = signaturePayload(invocation, 2n, 1000, NETWORK_PASSPHRASE);

    expect(a.equals(b)).toBe(false);
  });

  it("changes across networks — a testnet-signed entry must not validate on mainnet", () => {
    const invocation = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "status",
      args: [],
    });
    const testnet = signaturePayload(
      invocation,
      1n,
      1000,
      "Test SDF Network ; September 2015",
    );
    const mainnet = signaturePayload(
      invocation,
      1n,
      1000,
      "Public Global Stellar Network ; September 2015",
    );

    expect(testnet.equals(mainnet)).toBe(false);
  });
});

describe("buildSmartAccountAuthEntries", () => {
  it("builds Entry A (AuthPayload, address = smart_account) and Entry B (classic, address = signer)", async () => {
    const signer = Keypair.random();
    const rootInvocation = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "create_scheduled_payment",
      args: [],
    });

    const [entryA, entryB] = await buildSmartAccountAuthEntries({
      smartAccountId: SMART_ACCOUNT,
      rootInvocation,
      signerAddress: signer.publicKey(),
      sign: signer,
      networkPassphrase: NETWORK_PASSPHRASE,
      signatureExpirationLedger: 1_000_100,
    });

    const addressOf = (entry: xdr.SorobanAuthorizationEntry) =>
      Address.fromScAddress(entry.credentials().address().address()).toString();

    expect(addressOf(entryA)).toBe(SMART_ACCOUNT);
    expect(addressOf(entryB)).toBe(signer.publicKey());
    // Entry A's rootInvocation is the actual call being authorized.
    expect(entryA.rootInvocation()).toBe(rootInvocation);
    // Entry B's rootInvocation is the nested __check_auth call, not the
    // original call -- that's the whole "custom account" indirection.
    expect(
      entryB.rootInvocation().function().contractFn().functionName().toString(),
    ).toBe("__check_auth");
  });

  it("encodes Entry A's AuthPayload with the correct Signer::Delegated key and context_rule_ids", async () => {
    const signer = Keypair.random();
    const rootInvocation = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "status",
      args: [],
    });

    const [entryA] = await buildSmartAccountAuthEntries({
      smartAccountId: SMART_ACCOUNT,
      rootInvocation,
      signerAddress: signer.publicKey(),
      sign: signer,
      networkPassphrase: NETWORK_PASSPHRASE,
      contextRuleIds: [2],
      signatureExpirationLedger: 1_000_100,
    });

    const payload = scValToNative(
      entryA.credentials().address().signature(),
    ) as {
      context_rule_ids: number[];
      signers: Record<string, Buffer>;
    };

    expect(payload.context_rule_ids).toEqual([2]);
    // scValToNative decodes a map with non-symbol keys (the Signer::Delegated
    // enum-variant vector, here) as a plain object with a stringified key --
    // not a Map -- confirmed directly against the installed SDK.
    const keys = Object.keys(payload.signers);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toBe(`Delegated,${signer.publicKey()}`);
  });

  it("defaults to context rule 0 when none is supplied", async () => {
    const signer = Keypair.random();
    const rootInvocation = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "status",
      args: [],
    });

    const [entryA] = await buildSmartAccountAuthEntries({
      smartAccountId: SMART_ACCOUNT,
      rootInvocation,
      signerAddress: signer.publicKey(),
      sign: signer,
      networkPassphrase: NETWORK_PASSPHRASE,
      signatureExpirationLedger: 1_000_100,
    });

    const payload = scValToNative(
      entryA.credentials().address().signature(),
    ) as {
      context_rule_ids: number[];
    };
    expect(payload.context_rule_ids).toEqual([0]);
  });
});

describe("buildExecutorAuthEntry", () => {
  it("builds one entry rooted directly at intent_registry.mark_child_executed, for the executor address", async () => {
    const executor = Keypair.random();
    const intentId = Buffer.alloc(32, 7);

    const entry = await buildExecutorAuthEntry({
      intentRegistryId: INTENT_REGISTRY,
      intentId,
      childSequence: 3,
      executorAddress: executor.publicKey(),
      sign: executor,
      networkPassphrase: NETWORK_PASSPHRASE,
      signatureExpirationLedger: 1_000_100,
    });

    expect(
      Address.fromScAddress(entry.credentials().address().address()).toString(),
    ).toBe(executor.publicKey());
    const fn = entry.rootInvocation().function().contractFn();
    expect(fn.functionName().toString()).toBe("mark_child_executed");
    expect(Address.fromScAddress(fn.contractAddress()).toString()).toBe(
      INTENT_REGISTRY,
    );
    // No AuthPayload/custom-account machinery here -- authorizeEntry's
    // standard classic-signature encoding (a Vec of {public_key, signature}
    // structs, confirmed directly against the installed SDK), not a
    // contract-defined AuthPayload struct like Entry A's.
    const signature = scValToNative(
      entry.credentials().address().signature(),
    ) as Array<{
      public_key: Buffer;
    }>;
    expect(signature).toHaveLength(1);
    expect(
      Buffer.from(signature[0].public_key).equals(executor.rawPublicKey()),
    ).toBe(true);
  });

  it("is not the same entry (fresh nonce) across two calls with identical inputs", async () => {
    const executor = Keypair.random();
    const intentId = Buffer.alloc(32, 1);
    const opts = {
      intentRegistryId: INTENT_REGISTRY,
      intentId,
      childSequence: 1,
      executorAddress: executor.publicKey(),
      sign: executor,
      networkPassphrase: NETWORK_PASSPHRASE,
      signatureExpirationLedger: 1_000_100,
    };

    const first = await buildExecutorAuthEntry(opts);
    const second = await buildExecutorAuthEntry(opts);

    expect(first.credentials().address().nonce().toString()).not.toBe(
      second.credentials().address().nonce().toString(),
    );
  });
});

describe("mainnet equivalence", () => {
  // Captured on 2026-09-11 from the Smart Treasury dApp's own Entry A/B
  // construction -- the code that moved real XLM on mainnet that week --
  // with its nonce pinned. If this SDK ever encodes the AuthPayload, the
  // auth digest, or Entry B's `__check_auth` invocation differently, this
  // is the test that says so, byte for byte.
  const GOLDEN_ROOT =
    "AAAAAAAAAAEAiC8vhFJHSacieroho2yLfaTSahhiEXO3dIhfQR166wAAABhleGVjdXRlX3RyYW5zZmVyX3BheW1lbnQAAAABAAAAEgAAAAEltPzYWa7C+mNIQ4xImzw8EMmLbSG+T9PLMMtolT75dwAAAAEAAAAAAAAAASW0/NhZrsL6Y0hDjEibPDwQyYttIb5P08swy2iVPvl3AAAACHRyYW5zZmVyAAAAAwAAABIAAAABAIgvL4RSR0mnInq6IaNsi32k0moYYhFzt3SIX0EdeusAAAASAAAAAAAAAAB0o958ScVM26jaFqIliAHehU+gU2VBWohbWQOi8QOX0gAAAAoAAAAAAAAAAAAAAAAAD0JAAAAAAA==";
  const GOLDEN_NONCE_A = 2250099813685247n;
  const GOLDEN_ENTRY_A =
    "AAAAAQAAAAEAiC8vhFJHSacieroho2yLfaTSahhiEXO3dIhfQR166wAH/nQwGpf/A9YtgAAAABEAAAABAAAAAgAAAA8AAAAQY29udGV4dF9ydWxlX2lkcwAAABAAAAABAAAAAgAAAAMAAAAAAAAAAwAAAAAAAAAPAAAAB3NpZ25lcnMAAAAAEQAAAAEAAAABAAAAEAAAAAEAAAACAAAADwAAAAlEZWxlZ2F0ZWQAAAAAAAASAAAAAAAAAAB0o958ScVM26jaFqIliAHehU+gU2VBWohbWQOi8QOX0gAAAA0AAAAAAAAAAAAAAAEAiC8vhFJHSacieroho2yLfaTSahhiEXO3dIhfQR166wAAABhleGVjdXRlX3RyYW5zZmVyX3BheW1lbnQAAAABAAAAEgAAAAEltPzYWa7C+mNIQ4xImzw8EMmLbSG+T9PLMMtolT75dwAAAAEAAAAAAAAAASW0/NhZrsL6Y0hDjEibPDwQyYttIb5P08swy2iVPvl3AAAACHRyYW5zZmVyAAAAAwAAABIAAAABAIgvL4RSR0mnInq6IaNsi32k0moYYhFzt3SIX0EdeusAAAASAAAAAAAAAAB0o958ScVM26jaFqIliAHehU+gU2VBWohbWQOi8QOX0gAAAAoAAAAAAAAAAAAAAAAAD0JAAAAAAA==";
  const GOLDEN_ENTRY_B_ROOT =
    "AAAAAAAAAAEAiC8vhFJHSacieroho2yLfaTSahhiEXO3dIhfQR166wAAAAxfX2NoZWNrX2F1dGgAAAABAAAADQAAACB0r5jZFMEvUCZwmOHYF2gJSl7LvDSARoYMqc69+qkF2QAAAAA=";
  const MAINNET_SMART =
    "CAAIQLZPQRJEOSNHEJ5LUINDNSFX3JGSNIMGEELTW52IQX2BDV5OXSC3";
  const MAINNET_SIGNER =
    "GB2KHXT4JHCUZW5I3ILKEJMIAHPIKT5AKNSUCWUILNMQHIXRAOL5EQ4T";

  it("reproduces the Entry A and Entry B the dApp submitted on mainnet, given the same nonce", async () => {
    // The SDK draws its nonce as (high 30 bits) << 32 | (low 32 bits) from
    // two CSPRNG words; hand it the words that spell the golden nonce.
    const words = new Uint32Array([
      Number(GOLDEN_NONCE_A >> 32n),
      Number(GOLDEN_NONCE_A & 0xffff_ffffn),
    ]);
    const spy = vi
      .spyOn(globalThis.crypto, "getRandomValues")
      .mockImplementation(((target: Uint32Array) => {
        target.set(words);
        return target;
      }) as typeof globalThis.crypto.getRandomValues);
    try {
      const [entryA, entryB] = await buildSmartAccountAuthEntries({
        smartAccountId: MAINNET_SMART,
        rootInvocation: xdr.SorobanAuthorizedInvocation.fromXDR(
          GOLDEN_ROOT,
          "base64",
        ),
        signerAddress: MAINNET_SIGNER,
        sign: Keypair.random(), // Entry B's signature is not part of the comparison
        networkPassphrase: "Test SDF Network ; September 2015",
        contextRuleIds: [0, 0],
        signatureExpirationLedger: 64_368_000,
      });

      expect(entryA.toXDR("base64")).toBe(GOLDEN_ENTRY_A);
      expect(entryB.rootInvocation().toXDR("base64")).toBe(GOLDEN_ENTRY_B_ROOT);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("Entry A nonce generation", () => {
  const entryANonce = async () => {
    const signer = Keypair.random();
    const rootInvocation = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "status",
      args: [],
    });
    const [entryA] = await buildSmartAccountAuthEntries({
      smartAccountId: SMART_ACCOUNT,
      rootInvocation,
      signerAddress: signer.publicKey(),
      sign: signer,
      networkPassphrase: NETWORK_PASSPHRASE,
      signatureExpirationLedger: 1_000_100,
    });
    return BigInt(entryA.credentials().address().nonce().toString());
  };

  it("never draws from Math.random -- the nonce comes from a CSPRNG", async () => {
    const spy = vi.spyOn(Math, "random");
    try {
      await entryANonce();
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("stays within the non-negative 62-bit range Soroban's Int64 nonce field expects", async () => {
    const max = (1n << 62n) - 1n;
    for (let i = 0; i < 32; i++) {
      const nonce = await entryANonce();
      expect(nonce >= 0n, nonce.toString()).toBe(true);
      expect(nonce <= max, nonce.toString()).toBe(true);
    }
  });

  it("does not repeat across consecutive calls", async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 32; i++) {
      seen.add((await entryANonce()).toString());
    }
    expect(seen.size).toBe(32);
  });
});

describe("countAuthContexts", () => {
  it("counts one context per node of the tree", () => {
    const leaf = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "transfer",
      args: [],
    });
    const root = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "execute_transfer_payment",
      args: [],
      subInvocations: [leaf],
    });

    expect(countAuthContexts(leaf)).toBe(1);
    expect(countAuthContexts(root)).toBe(2);
  });
});

describe("selectInvocationForAddress", () => {
  const entry = (
    credentials: xdr.SorobanCredentials,
    invocation: xdr.SorobanAuthorizedInvocation,
  ) =>
    new xdr.SorobanAuthorizationEntry({
      credentials,
      rootInvocation: invocation,
    });
  const addressCredentials = (address: string) =>
    xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(address).toScAddress(),
        nonce: xdr.Int64.fromString("0"),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    );

  it("picks the tree recorded for the given address and skips source-account credentials", () => {
    const wanted = buildInvocation({
      contractId: SMART_ACCOUNT,
      functionName: "status",
      args: [],
    });
    const other = buildInvocation({
      contractId: INTENT_REGISTRY,
      functionName: "get_intent",
      args: [],
    });
    const entries = [
      entry(xdr.SorobanCredentials.sorobanCredentialsSourceAccount(), other),
      entry(addressCredentials(Keypair.random().publicKey()), other),
      entry(addressCredentials(SMART_ACCOUNT), wanted),
    ];

    expect(selectInvocationForAddress(entries, SMART_ACCOUNT)).toBe(wanted);
    expect(
      selectInvocationForAddress(entries.slice(0, 2), SMART_ACCOUNT),
    ).toBeNull();
  });
});
