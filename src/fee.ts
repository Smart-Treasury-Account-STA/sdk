/**
 * The inclusion-fee bid for a Soroban transaction.
 *
 * `rpc.Server.prepareTransaction` sets the *resource* fee from simulation but
 * leaves the *inclusion* bid at whatever the `TransactionBuilder` was given.
 * `BASE_FEE` (100 stroops) is the protocol minimum, and on mainnet it is
 * below what validators accept when there is any competition for ledger
 * space -- the transaction is refused at submission with `txInsufficientFee`,
 * never reaching a ledger. This SDK's 0.2.0 `prepare*` helpers bid `BASE_FEE`
 * and were unusable on mainnet for exactly that reason.
 *
 * So the bid follows the market: ten times the network's recent p99 Soroban
 * inclusion fee (`getFeeStats`), never below a floor that mainnet has been
 * seen to accept, never above a cap that bounds the cost of a bad reading.
 * Overpaying inclusion is cheap (100 000 stroops is 0.01 XLM); a refused
 * transaction is a retry loop.
 */
import type { rpc } from "@stellar/stellar-sdk";

export const INCLUSION_FEE_FLOOR_STROOPS = 2_000;
export const INCLUSION_FEE_CAP_STROOPS = 100_000;
const INCLUSION_FEE_HEADROOM = 10;

/** A fee-stats read that fails (an RPC without `getFeeStats`, a transport
 * error) falls back to the floor rather than to `BASE_FEE`. */
export async function inclusionFee(server: rpc.Server): Promise<string> {
  let observed = 0;
  try {
    const stats = await server.getFeeStats();
    const p99 = Number.parseInt(stats.sorobanInclusionFee.p99, 10);
    observed = Number.isFinite(p99) ? p99 : 0;
  } catch {
    observed = 0;
  }
  const bid = Math.min(
    INCLUSION_FEE_CAP_STROOPS,
    Math.max(INCLUSION_FEE_FLOOR_STROOPS, observed * INCLUSION_FEE_HEADROOM),
  );
  return String(bid);
}
