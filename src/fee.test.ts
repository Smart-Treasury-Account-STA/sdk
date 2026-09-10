import { describe, expect, it } from "vitest";
import type { rpc } from "@stellar/stellar-sdk";

import {
  INCLUSION_FEE_CAP_STROOPS,
  INCLUSION_FEE_FLOOR_STROOPS,
  inclusionFee,
} from "./fee";

function serverWithP99(p99: string | Error): rpc.Server {
  return {
    getFeeStats: async () => {
      if (p99 instanceof Error) throw p99;
      return { sorobanInclusionFee: { p99 } };
    },
  } as unknown as rpc.Server;
}

describe("inclusionFee", () => {
  it("never bids below the floor, even on a quiet network", async () => {
    expect(await inclusionFee(serverWithP99("100"))).toBe(
      String(INCLUSION_FEE_FLOOR_STROOPS),
    );
  });

  it("bids ten times the observed p99 when that exceeds the floor", async () => {
    expect(await inclusionFee(serverWithP99("500"))).toBe("5000");
  });

  it("caps the bid so one bad reading cannot cost more than 0.01 XLM", async () => {
    expect(await inclusionFee(serverWithP99("1000000"))).toBe(
      String(INCLUSION_FEE_CAP_STROOPS),
    );
  });

  it("falls back to the floor when fee stats are unavailable", async () => {
    expect(await inclusionFee(serverWithP99(new Error("no getFeeStats")))).toBe(
      String(INCLUSION_FEE_FLOOR_STROOPS),
    );
    expect(await inclusionFee(serverWithP99("not-a-number"))).toBe(
      String(INCLUSION_FEE_FLOOR_STROOPS),
    );
  });
});
