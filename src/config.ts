/**
 * Network configuration for `sta-sdk`.
 *
 * `TESTNET` is populated with the live, currently-deployed testnet contract
 * set -- the `smart_account` address is the account_factory-deployed
 * treasury from the smart-contracts repo's docs/TESTNET_FACTORY_DEPLOYMENT.md
 * §13.2, which runs the fixed contract code (see docs/SECURITY_REVIEW_STRICT.md
 * finding 29). The older hand-deployed treasury from docs/TESTNET_DEPLOYMENT.md
 * predates that fix and is not the default here.
 *
 * `MAINNET_CONTRACTS` is the live mainnet deployment recorded in the
 * smart-contracts repo's docs/MAINNET_DEPLOYMENT.md (§4 for the
 * `account_factory`, §5 for the example treasury it deployed). There is no
 * `MAINNET` constant to import, on purpose: unlike testnet, SDF hosts no
 * free public mainnet RPC, so a ready-made mainnet `NetworkConfig` cannot
 * exist without you choosing a provider. Call `mainnet(rpcUrl)` (or set
 * `STA_MAINNET_RPC_URL`) to get one -- importing this module never throws,
 * using mainnet without an RPC provider fails loudly.
 */

export interface ContractAddresses {
  smartAccount: string;
  policyEngine: string;
  intentRegistry: string;
  recoveryManager: string;
  accountFactory: string;
  /** Never called directly by a client (see docs/DAPP_INTEGRATION_SPEC.md
   * §1) -- recorded for reference and for building auth-entry
   * sub-invocations by hand. */
  transferAdapter: string;
  splitAdapter: string;
}

export interface NetworkConfig {
  network: "testnet" | "mainnet";
  rpcUrl: string;
  /** Extra HTTP headers sent with every RPC request -- how most mainnet
   * RPC providers take an API key. Omit for testnet. See `serverFor` in
   * `rpc.ts`, the one place this SDK builds an `rpc.Server`. */
  rpcHeaders?: Record<string, string>;
  networkPassphrase: string;
  contracts: ContractAddresses;
}

export const TESTNET: NetworkConfig = {
  network: "testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  contracts: {
    smartAccount: "CD6GY4UUTNPW4TUV7LDL5SELN4BBHJG4KDDT3W6G23DY6XCGM75MULMQ",
    policyEngine: "CCOP7NRMST5K6TL7FBDMX25LDEPW3DSFBOGBIKVFIDNAAZY7GBMVP3M4",
    intentRegistry: "CAFIATSIZQSBILZJWVT4PVDXPVITJHLP6LPAVKDRHCA7I7XPZSLTRPUS",
    recoveryManager: "CCHC4YKVYS3CAZUOUYWYTEMQ6TZDW75WB2BGENUC2CDWDX5RH7NMKZWU",
    accountFactory: "CAQQTRRYNXIQGFVNCTMTBJDXW3PN7O44KPT7GWCCE4FRKTOHDBCWGUZO",
    transferAdapter: "CBRYGIR3ORDW5LE6J7AVPSKRNTMRUYHD6FVPHQMJGPQLQ5FQUZ2U6GFH",
    splitAdapter: "CBQA7UI7QN6RN4IZT7WPDHWTK2OO7J4FH2KMCVJGKMKVFGDURD63UQ7U",
  },
};

/**
 * Stellar's mainnet (Public Network) passphrase -- a fixed protocol
 * constant defined by the network itself (verified against
 * https://developers.stellar.org/docs/encyclopedia/network-passphrases),
 * not something that depends on which contracts are deployed.
 */
export const MAINNET_NETWORK_PASSPHRASE = "Public Global Stellar Network ; September 2015";

/**
 * The live mainnet deployment, from the smart-contracts repo's
 * docs/MAINNET_DEPLOYMENT.md (branch `main`, commit `4234924`):
 *
 * - `accountFactory` (§4): the shared `account_factory`. Anyone can call its
 *   `deploy_account` to get a brand-new, fully wired treasury (six
 *   contracts) in one transaction -- this is the address a dApp needs.
 * - every other field (§5): the first treasury that factory deployed. It is
 *   a funded, policy-configured **example** treasury whose owner key is
 *   documented as non-confidential -- point integration tests at it, never
 *   real value. For your own treasury, deploy one through the factory and
 *   pass its six addresses to `buildMainnetConfig`.
 *
 * The WASM every one of these runs is hash-recorded in that document's §3
 * and reproducible from source with `scripts/verify_build.sh` there.
 */
export const MAINNET_CONTRACTS: ContractAddresses = {
  smartAccount: "CDTE6DBMGFPTLBLPS7O32FMZGEKUM6KAW7GPACSI6RPY73DDFJIBVL7W",
  policyEngine: "CAMM3LIYYW57HU2YF3FEQS5ARYN7ZILF4ETFHTBYHUBNU4SF6MHIOORM",
  intentRegistry: "CDCTQSJEGOVTD63M34VSUYKIX6KMZL53P646G4QCER75Q4V4EKWRL3F6",
  recoveryManager: "CB6SOTBREWNAYNUYKIXTNTAYDKBOBIH4MUDRU36X326NVYQDBCMIKIBP",
  accountFactory: "CCFIPN4TIF5XOJ7SZCQNET7YSXUXS7ERLJHX3JHNVZPTJTFI4HTKQAAV",
  transferAdapter: "CAJYFE76XIRQVEUPI6O3JMH2LZCS3VXHYEF3VO3L5FID4ACNPBK4HVOC",
  splitAdapter: "CDZMKHLBRLEHES62KSQE6UJBHV4H2VHJ6K2D6I6K66NJBMROSRLPOLC7",
};

/**
 * Stellar Asset Contract ids on mainnet for the two assets the example
 * treasury's policy allows (docs/MAINNET_DEPLOYMENT.md §2 and §6). These are
 * network-wide SAC addresses, not STA contracts: `XLM` is the native asset,
 * `USDC` is Circle's (issuer `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`).
 */
export const MAINNET_ASSETS = {
  XLM: "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
  USDC: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
} as const;

/**
 * Unlike testnet (SDF hosts `https://soroban-testnet.stellar.org` for
 * free), SDF does **not** operate a free public mainnet Soroban RPC
 * endpoint -- confirmed against
 * https://developers.stellar.org/docs/data/apis/rpc/providers, which
 * lists only third-party ecosystem providers (QuickNode, Ankr, Tatum,
 * Blockdaemon, etc.) for mainnet. There is no single correct default to
 * hardcode here, so `mainnet()`/`buildMainnetConfig` read this env var
 * instead of assuming a provider on your behalf.
 */
export const MAINNET_RPC_URL_ENV = "STA_MAINNET_RPC_URL";

/**
 * Optional companion to `MAINNET_RPC_URL_ENV`: a JSON object of extra HTTP
 * headers (`{"x-api-key": "..."}`) for providers that authenticate that way
 * rather than through the URL. Becomes `NetworkConfig.rpcHeaders`.
 */
export const MAINNET_RPC_HEADERS_ENV = "STA_MAINNET_RPC_HEADERS";

export interface MainnetOptions {
  /** Extra HTTP headers for the RPC provider. Defaults to the parsed
   * `STA_MAINNET_RPC_HEADERS` env var, or none. */
  headers?: Record<string, string>;
}

function envVar(name: string): string | undefined {
  return typeof process !== "undefined" ? process.env?.[name] : undefined;
}

function headersFromEnv(): Record<string, string> | undefined {
  const raw = envVar(MAINNET_RPC_HEADERS_ENV);
  if (!raw) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${MAINNET_RPC_HEADERS_ENV} is not valid JSON.`);
  }
  const isStringRecord =
    typeof parsed === "object" &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    Object.values(parsed).every((v) => typeof v === "string");
  if (!isStringRecord) {
    throw new Error(
      `${MAINNET_RPC_HEADERS_ENV} must be a JSON object of string values, e.g. {"x-api-key":"..."}.`,
    );
  }
  return parsed as Record<string, string>;
}

/**
 * Builds a mainnet `NetworkConfig` for an arbitrary contract set -- your
 * own treasury deployed through the mainnet `account_factory`, typically.
 * For the documented example treasury, `mainnet()` below is the shortcut.
 *
 * A `NetworkConfig` with `network: "mainnet"` and real signing keys
 * submits real, fee-paying, fund-moving transactions against Stellar's
 * production ledger -- don't build one just to "try it out" with testnet
 * addresses.
 *
 * @param contracts The six real contract addresses of a mainnet treasury
 *   (plus the factory) -- `MAINNET_CONTRACTS` for the example one.
 * @param rpcUrl Your chosen mainnet RPC provider's URL. Defaults to
 *   `process.env[MAINNET_RPC_URL_ENV]`; throws if neither is supplied,
 *   rather than silently falling back to some hardcoded provider.
 * @param opts `headers` for providers that authenticate by header; defaults
 *   to the parsed `MAINNET_RPC_HEADERS_ENV` env var.
 */
export function buildMainnetConfig(
  contracts: ContractAddresses,
  rpcUrl: string = envVar(MAINNET_RPC_URL_ENV) ?? "",
  opts: MainnetOptions = {},
): NetworkConfig {
  if (!rpcUrl) {
    throw new Error(
      `Mainnet RPC URL not configured -- pass one explicitly, or set ${MAINNET_RPC_URL_ENV}. SDF hosts no free public mainnet endpoint; see https://developers.stellar.org/docs/data/apis/rpc/providers for ecosystem providers.`,
    );
  }
  const rpcHeaders = opts.headers ?? headersFromEnv();
  return {
    network: "mainnet",
    rpcUrl,
    ...(rpcHeaders ? { rpcHeaders } : {}),
    networkPassphrase: MAINNET_NETWORK_PASSPHRASE,
    contracts,
  };
}

/**
 * The mainnet `NetworkConfig` for the documented example treasury
 * (`MAINNET_CONTRACTS`), over the RPC provider you supply -- the mainnet
 * counterpart of importing `TESTNET`. Same env-var fallbacks and same
 * failure mode as `buildMainnetConfig`.
 */
export function mainnet(rpcUrl?: string, opts?: MainnetOptions): NetworkConfig {
  return buildMainnetConfig(MAINNET_CONTRACTS, rpcUrl, opts);
}
