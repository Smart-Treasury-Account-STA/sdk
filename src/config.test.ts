import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StrKey } from "@stellar/stellar-sdk";

import {
  MAINNET_ASSETS,
  MAINNET_CONTRACTS,
  MAINNET_NETWORK_PASSPHRASE,
  MAINNET_RPC_HEADERS_ENV,
  MAINNET_RPC_URL_ENV,
  TESTNET,
  buildMainnetConfig,
  mainnet,
} from "./config";

// From smart-contracts docs/MAINNET_DEPLOYMENT.md §4 (factory) and §5 (the
// account_factory-deployed example treasury). Pinned here so a typo in
// config.ts can't silently point the SDK at the wrong live contract.
const ACCOUNT_FACTORY = "CCFIPN4TIF5XOJ7SZCQNET7YSXUXS7ERLJHX3JHNVZPTJTFI4HTKQAAV";
const EXAMPLE_TREASURY = "CDTE6DBMGFPTLBLPS7O32FMZGEKUM6KAW7GPACSI6RPY73DDFJIBVL7W";

describe("MAINNET_CONTRACTS", () => {
  it("has a valid contract id for every field TESTNET.contracts has", () => {
    expect(Object.keys(MAINNET_CONTRACTS).sort()).toEqual(Object.keys(TESTNET.contracts).sort());
    for (const [field, id] of Object.entries(MAINNET_CONTRACTS)) {
      expect(StrKey.isValidContract(id), `${field}=${id}`).toBe(true);
    }
  });

  it("pins the live account_factory and example treasury from the deployment record", () => {
    expect(MAINNET_CONTRACTS.accountFactory).toBe(ACCOUNT_FACTORY);
    expect(MAINNET_CONTRACTS.smartAccount).toBe(EXAMPLE_TREASURY);
  });

  it("never reuses a testnet address", () => {
    const testnetIds = new Set(Object.values(TESTNET.contracts));
    for (const id of Object.values(MAINNET_CONTRACTS)) {
      expect(testnetIds.has(id), id).toBe(false);
    }
  });
});

describe("MAINNET_ASSETS", () => {
  it("lists valid SAC ids for XLM and USDC", () => {
    expect(StrKey.isValidContract(MAINNET_ASSETS.XLM)).toBe(true);
    expect(StrKey.isValidContract(MAINNET_ASSETS.USDC)).toBe(true);
    expect(MAINNET_ASSETS.XLM).not.toBe(MAINNET_ASSETS.USDC);
  });
});

describe("mainnet()", () => {
  const savedUrl = process.env[MAINNET_RPC_URL_ENV];
  const savedHeaders = process.env[MAINNET_RPC_HEADERS_ENV];

  beforeEach(() => {
    delete process.env[MAINNET_RPC_URL_ENV];
    delete process.env[MAINNET_RPC_HEADERS_ENV];
  });

  afterEach(() => {
    if (savedUrl === undefined) delete process.env[MAINNET_RPC_URL_ENV];
    else process.env[MAINNET_RPC_URL_ENV] = savedUrl;
    if (savedHeaders === undefined) delete process.env[MAINNET_RPC_HEADERS_ENV];
    else process.env[MAINNET_RPC_HEADERS_ENV] = savedHeaders;
  });

  it("throws, naming the env var, when no RPC URL is given and none is configured", () => {
    expect(() => mainnet()).toThrow(MAINNET_RPC_URL_ENV);
  });

  it("builds a mainnet NetworkConfig over the live contract set from an explicit RPC URL", () => {
    const net = mainnet("https://rpc.example.test");

    expect(net.network).toBe("mainnet");
    expect(net.rpcUrl).toBe("https://rpc.example.test");
    expect(net.networkPassphrase).toBe(MAINNET_NETWORK_PASSPHRASE);
    expect(net.contracts).toEqual(MAINNET_CONTRACTS);
    expect(net.rpcHeaders).toBeUndefined();
  });

  it("falls back to the RPC URL env var", () => {
    process.env[MAINNET_RPC_URL_ENV] = "https://rpc-from-env.example.test";

    expect(mainnet().rpcUrl).toBe("https://rpc-from-env.example.test");
  });

  it("carries explicit RPC headers for providers that authenticate by header", () => {
    const net = mainnet("https://rpc.example.test", { headers: { "x-api-key": "k" } });

    expect(net.rpcHeaders).toEqual({ "x-api-key": "k" });
  });

  it("parses RPC headers from the JSON env var when none are given explicitly", () => {
    process.env[MAINNET_RPC_URL_ENV] = "https://rpc.example.test";
    process.env[MAINNET_RPC_HEADERS_ENV] = JSON.stringify({ Authorization: "Bearer t" });

    expect(mainnet().rpcHeaders).toEqual({ Authorization: "Bearer t" });
  });

  it("rejects a headers env var that is not a JSON object of strings", () => {
    process.env[MAINNET_RPC_URL_ENV] = "https://rpc.example.test";
    process.env[MAINNET_RPC_HEADERS_ENV] = '["not", "an", "object"]';

    expect(() => mainnet()).toThrow(MAINNET_RPC_HEADERS_ENV);
  });
});

describe("buildMainnetConfig", () => {
  it("still accepts an arbitrary contract set, for a treasury other than the example one", () => {
    const contracts = { ...MAINNET_CONTRACTS, smartAccount: TESTNET.contracts.smartAccount };
    const net = buildMainnetConfig(contracts, "https://rpc.example.test");

    expect(net.contracts.smartAccount).toBe(TESTNET.contracts.smartAccount);
    expect(net.network).toBe("mainnet");
  });
});
