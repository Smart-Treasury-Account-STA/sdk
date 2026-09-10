import { describe, expect, it } from "vitest";

import { TESTNET } from "./config";
import { serverFor } from "./rpc";

// `httpClient.defaults.headers` is typed as a union of header shapes; this
// SDK always hands `rpc.Server` a plain string record, so read it as one.
const headersOf = (server: ReturnType<typeof serverFor>) =>
  server.httpClient.defaults.headers as Record<string, string | undefined>;

describe("serverFor", () => {
  it("points the rpc.Server at the network's RPC URL", () => {
    const server = serverFor(TESTNET);

    expect(server.serverURL.toString()).toContain("soroban-testnet.stellar.org");
  });

  it("attaches rpcHeaders to every request the server makes", () => {
    const server = serverFor({ ...TESTNET, rpcHeaders: { "x-api-key": "k", Authorization: "Bearer t" } });

    expect(headersOf(server)["x-api-key"]).toBe("k");
    expect(headersOf(server)["Authorization"]).toBe("Bearer t");
  });

  it("sends no custom headers when none are configured", () => {
    const server = serverFor(TESTNET);

    expect(headersOf(server)["x-api-key"]).toBeUndefined();
  });
});
