import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";

/**
 * Builds the `ScMap` representation of a Soroban `#[contracttype]` struct.
 *
 * Keys are sorted, because the Soroban host requires it: an unsorted map is
 * rejected before the contract runs, with `Error(Object, InvalidInput)` and the
 * diagnostic "ScMap was not sorted by key for conversion to host object". The
 * Rust field declaration order is irrelevant to the wire format, so building
 * these maps in struct order — the intuitive thing to do — silently produces
 * calls that can never succeed.
 *
 * Plain string comparison is byte-order comparison here: Soroban symbols are
 * restricted to `[a-zA-Z0-9_]`, so UTF-16 code-unit order and UTF-8 byte order
 * agree.
 */
export function structScVal(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  return xdr.ScVal.scvMap(
    Object.entries(fields)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(
        ([key, val]) =>
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol(key),
            val,
          }),
      ),
  );
}

// The scalar encoders every call in this SDK is built from -- exported since
// 0.2.1 so a consumer that builds one call the SDK does not cover (a
// `validate_policy` probe, a factory deploy) does not have to keep its own
// copies of the same five lines.

export function addressScVal(address: string): xdr.ScVal {
  return new Address(address).toScVal();
}

export function symbolScVal(value: string): xdr.ScVal {
  return xdr.ScVal.scvSymbol(value);
}

export function i128ScVal(value: bigint): xdr.ScVal {
  return nativeToScVal(value, { type: "i128" });
}

export function u32ScVal(value: number): xdr.ScVal {
  return nativeToScVal(value, { type: "u32" });
}

export function u64ScVal(value: bigint): xdr.ScVal {
  return nativeToScVal(value, { type: "u64" });
}

export function boolScVal(value: boolean): xdr.ScVal {
  return nativeToScVal(value);
}

/** A `BytesN<32>` -- an intent id, a request id, a salt. Accepts the raw
 * bytes or their 64 hex characters (with or without `0x`). */
export function bytesN32ScVal(value: Buffer | string): xdr.ScVal {
  const bytes =
    typeof value === "string"
      ? Buffer.from(value.replace(/^0x/i, ""), "hex")
      : value;
  if (bytes.length !== 32) {
    throw new Error("Expected exactly 32 bytes.");
  }
  return xdr.ScVal.scvBytes(bytes);
}

/** `Signer::Delegated(address)` -- the Soroban SDK's `#[contracttype]` enum
 * encoding: a vector of the variant's symbol followed by its payload. */
export function signerDelegatedScVal(address: string): xdr.ScVal {
  return xdr.ScVal.scvVec([symbolScVal("Delegated"), addressScVal(address)]);
}

/** `ContextRuleType::Default` -- the unit-variant encoding, same shape as
 * `signerDelegatedScVal` with no payload. */
export function contextTypeDefaultScVal(): xdr.ScVal {
  return xdr.ScVal.scvVec([symbolScVal("Default")]);
}
