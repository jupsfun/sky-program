/**
 * sky-program — shared types
 *
 * We brand primitive strings (base58 keys, signatures) so the type system
 * catches shape confusion at the call site instead of at runtime.
 */

export type Base58<Tag extends string = "base58"> = string & { readonly __brand: Tag };

export type MintAddress      = Base58<"mint">;
export type PoolAddress      = Base58<"pool">;
export type WalletAddress    = Base58<"wallet">;
export type TransactionSig   = Base58<"tx-sig">;

/** Fee allocation mode chosen at launch. Fixed post-deploy — not mutable. */
export type FeeMode = "creator_earn" | "holder_earn" | "buyback";

/** Trading pair the pool was configured with. */
export type QuoteAsset = "SOL" | "USDC" | "USD1";

/** Lifecycle state of a deployed token. */
export type TokenStatus = "bonding" | "graduated" | "claimed";

/**
 * Minimal deployment record as served by the Jups REST API.
 * Mirrors the `deployments` table columns the frontend consumes.
 */
export interface SkyDeployment {
    readonly id:            number;
    readonly mint_address:  MintAddress;
    readonly pool_address:  PoolAddress | null;
    readonly wallet_address: WalletAddress;
    readonly name:          string;
    readonly symbol:        string;
    readonly pair:          QuoteAsset;
    readonly status:        TokenStatus;
    readonly fee_mode:      FeeMode;
    readonly image_url:     string | null;
    readonly description:   string | null;
    readonly twitter:       string | null;
    readonly website:       string | null;
    readonly telegram:      string | null;
    readonly metadata_uri:  string | null;
    readonly ath_mcap:      number | null;
    readonly created_at:    string;    // ISO-8601
    readonly updated_at:    string;    // ISO-8601
}

/**
 * Derived market-cap snapshot returned by `/api/deployments/mcap`.
 * `source` tells callers which layer produced the number — critical for
 * reasoning about freshness after migration.
 */
export interface SkyMcapEntry {
    readonly mcap:         number;
    readonly quoteLabel:   "USD" | "SOL";
    readonly source:       McapSource;
    readonly liquidity?:   number;
    readonly volume24h?:   number;
    readonly feesEarned?:  number;
    readonly feesEarnedSOL?: number;
    readonly isMigrated?:  boolean;
    readonly dammPool?:    PoolAddress;
    readonly bondingProgress?: number;
}

export type McapSource =
    | "jupiter"
    | "dexscreener"
    | "onchain-dbc"
    | "damm-v2-onchain";

/** Mint metadata — decimals are the thing you actually need for amount math. */
export interface MintInfo {
    readonly mint:            MintAddress;
    readonly decimals:        number;
    readonly supply:          string;          // raw integer — too large for number
    readonly mintAuthority:   WalletAddress | null;
    readonly freezeAuthority: WalletAddress | null;
}

/** Wallet balance response — lamports + optional token balance. */
export interface WalletBalance {
    readonly address:  WalletAddress;
    readonly lamports: number;
    readonly sol:      number;
    readonly token?: {
        readonly mint:   MintAddress;
        readonly amount: string;       // raw integer string
        readonly ata:    string | null;
    };
}

/** Transaction confirmation status as exposed by the Jups backend. */
export interface TxStatus {
    readonly signature: TransactionSig;
    readonly status:    "pending" | "processed" | "confirmed" | "finalized" | "unknown";
    readonly confirmed: boolean;
    readonly finalized: boolean;
    readonly err:       string | null;
    readonly slot?:     number;
}

/** On-chain pool snapshot common to both DBC and DAMM v2 reads. */
export interface PoolSnapshot {
    readonly poolAddress:   PoolAddress;
    readonly baseMint:      MintAddress;
    readonly quoteMint:     MintAddress;
    readonly baseDecimals:  number;
    readonly quoteDecimals: number;
    readonly sqrtPrice:     string;       // Q64.64 raw — too large for number
    /** Price of one base token expressed in quote display units. */
    readonly priceQuotePerBase: number;
    /** Program that owns this pool — disambiguates DBC vs DAMM v2. */
    readonly program: "dbc" | "damm-v2";
}

/**
 * Mcap read result — the key shape when you want the number *and* the provenance.
 * `source: "unresolved"` means we couldn't find a live pool (pre-listing on Jupiter,
 * or migration scan miss) — callers should decide how to display that.
 */
export interface McapSnapshot {
    readonly mint:      MintAddress;
    readonly mcapUsd:   number | null;
    readonly mcapInQuote: number | null;
    readonly priceQuotePerBase: number | null;
    readonly source:    "dbc-onchain" | "damm-v2-onchain" | "unresolved";
    readonly pool?:     PoolAddress;
    readonly isMigrated: boolean;
}
