/**
 * sky-program — on-chain pool readers.
 *
 * The central contract of this module: given a base mint, return a LIVE price
 * snapshot regardless of whether the token is still bonding on Meteora DBC
 * or has graduated to DAMM v2.
 *
 * Why this matters: after graduation, the DBC pool's `sqrtPrice` is frozen at
 * migration time. Naive callers that keep reading DBC post-migration see a
 * stale mcap forever. `readMcap` handles the transition transparently.
 */

import { PublicKey, type Connection } from "@solana/web3.js";
import { CpAmm } from "@meteora-ag/cp-amm-sdk";
import { DynamicBondingCurveClient } from "@meteora-ag/dynamic-bonding-curve-sdk";

import { SkyError } from "./errors.js";
import type { McapSnapshot, MintAddress, PoolAddress } from "./types.js";

// ─── Constants ─────────────────────────────────────────────────────────────

export const SOL_MINT:  MintAddress = "So11111111111111111111111111111111111111112" as MintAddress;
export const USDC_MINT: MintAddress = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" as MintAddress;
export const USD1_MINT: MintAddress = "USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB" as MintAddress;

const TOTAL_SUPPLY = 1_000_000_000; // Jups tokens always 1B supply
const BASE_DECIMALS = 9;            // Meteora DBC default base decimals

const TWO_POW_64  = 2n ** 64n;
const PRECISION   = 10n ** 12n;

// ─── Caches ────────────────────────────────────────────────────────────────

interface PoolIndexEntry { readonly poolAddress: PoolAddress | null; readonly expiresAt: number; }

const POOL_ADDR_TTL   = 30 * 60 * 1000;
const NULL_RESULT_TTL = 60 * 1000;
const ALL_POOLS_TTL   = 5  * 60 * 1000;

const poolIndex: Map<string, PoolIndexEntry> = new Map();
let allPoolsCache: { readonly pools: readonly PoolIndexItem[] | null; readonly fetchedAt: number } = {
    pools: null,
    fetchedAt: 0,
};
let allPoolsInflight: Promise<readonly PoolIndexItem[]> | null = null;

interface PoolIndexItem {
    readonly publicKey: PublicKey;
    readonly tokenAMint: PublicKey;
    readonly tokenBMint: PublicKey;
}

// ─── CpAmm instance pool (per-endpoint) ────────────────────────────────────

const cpAmmByEndpoint = new Map<string, CpAmm>();
function getCpAmm(connection: Connection): CpAmm {
    const key = connection.rpcEndpoint ?? "default";
    let inst = cpAmmByEndpoint.get(key);
    if (!inst) {
        inst = new CpAmm(connection);
        cpAmmByEndpoint.set(key, inst);
    }
    return inst;
}

// ─── Public API ────────────────────────────────────────────────────────────

export interface ReadMcapOptions {
    /** Spot USD price of SOL, required to convert SOL-quoted pools to USD. */
    readonly solPriceUsd?: number;
    /** Per-call timeout for the on-chain lookup. Default 8s. */
    readonly timeoutMs?: number;
}

/**
 * Resolve a mint to its live market cap.
 *
 *  1. Check DBC pool — if not migrated, use its sqrtPrice (live).
 *  2. If migrated, fall through to DAMM v2 pool lookup (live post-grad).
 *  3. If neither resolves, return `{ source: "unresolved" }`.
 */
export async function readMcap(
    connection: Connection,
    mint: PublicKey | string,
    options: ReadMcapOptions = {},
): Promise<McapSnapshot> {
    const mintPub = typeof mint === "string" ? new PublicKey(mint) : mint;
    const mintStr = mintPub.toBase58() as MintAddress;
    const timeoutMs = options.timeoutMs ?? 8_000;
    const solPriceUsd = options.solPriceUsd ?? 0;

    const dbc = await withTimeout(
        readDbcPool(connection, mintPub, solPriceUsd),
        timeoutMs,
        "readDbcPool",
    ).catch(() => null);

    if (dbc && !dbc.isMigrated) {
        return {
            mint: mintStr,
            mcapUsd: dbc.mcapUsd,
            mcapInQuote: dbc.mcapInQuote,
            priceQuotePerBase: dbc.priceQuotePerBase,
            source: "dbc-onchain",
            pool: dbc.poolAddress,
            isMigrated: false,
        };
    }

    const damm = await withTimeout(
        readDammV2ForMint(connection, mintPub, solPriceUsd),
        timeoutMs,
        "readDammV2ForMint",
    ).catch(() => null);

    if (damm) {
        return {
            mint: mintStr,
            mcapUsd: damm.mcapUsd,
            mcapInQuote: damm.mcapInQuote,
            priceQuotePerBase: damm.priceQuotePerBase,
            source: "damm-v2-onchain",
            pool: damm.poolAddress,
            isMigrated: true,
        };
    }

    return {
        mint: mintStr,
        mcapUsd: null,
        mcapInQuote: null,
        priceQuotePerBase: null,
        source: "unresolved",
        isMigrated: dbc?.isMigrated ?? false,
    };
}

/** Read the current DBC pool snapshot for a mint. Returns null if no pool exists. */
export async function readDbcPool(
    connection: Connection,
    mint: PublicKey,
    solPriceUsd: number,
): Promise<DbcPoolSnapshot | null> {
    const client = new DynamicBondingCurveClient(connection, "confirmed");
    const state = await client.state.getPoolByBaseMint(mint);
    if (!state) return null;

    const pool = (state as any).account ?? state;
    if (!pool?.sqrtPrice) return null;

    const quoteMint = pool.quoteMint?.toString?.() ?? "";
    const quoteDecimals = (quoteMint === USDC_MINT || quoteMint === USD1_MINT) ? 6 : 9;

    const priceQuotePerBase = sqrtPriceToPrice(
        pool.sqrtPrice.toString(),
        BASE_DECIMALS,
        quoteDecimals,
        /* baseIsTokenA */ true,
    );

    const mcapInQuote = priceQuotePerBase * TOTAL_SUPPLY;
    const mcapUsd = (quoteDecimals === 9 && solPriceUsd > 0)
        ? mcapInQuote * solPriceUsd
        : mcapInQuote;

    return {
        poolAddress: (state as any).publicKey?.toString?.() ?? pool.publicKey?.toString?.() ?? "",
        isMigrated: !!pool.isMigrated,
        mcapUsd,
        mcapInQuote,
        priceQuotePerBase,
        quoteMint,
        quoteDecimals,
    };
}

/** Read the DAMM v2 pool for a migrated base mint. Returns null if not found. */
export async function readDammV2ForMint(
    connection: Connection,
    mint: PublicKey,
    solPriceUsd: number,
): Promise<DammV2PoolSnapshot | null> {
    const poolAddress = await findDammV2Pool(connection, mint);
    if (!poolAddress) return null;

    const state = await getCpAmm(connection).fetchPoolState(new PublicKey(poolAddress));
    if (!state?.sqrtPrice) return null;

    const mintStr = mint.toBase58();
    const tokenA  = state.tokenAMint.toBase58();
    const tokenB  = state.tokenBMint.toBase58();

    let baseIsTokenA: boolean;
    let quoteMint: string;
    if (tokenA === mintStr)       { baseIsTokenA = true;  quoteMint = tokenB; }
    else if (tokenB === mintStr)  { baseIsTokenA = false; quoteMint = tokenA; }
    else return null;

    const quoteDecimals = (quoteMint === USDC_MINT || quoteMint === USD1_MINT) ? 6 : 9;

    const priceQuotePerBase = sqrtPriceToPrice(
        state.sqrtPrice.toString(),
        BASE_DECIMALS,
        quoteDecimals,
        baseIsTokenA,
    );

    const mcapInQuote = priceQuotePerBase * TOTAL_SUPPLY;
    const mcapUsd = (quoteDecimals === 9 && solPriceUsd > 0)
        ? mcapInQuote * solPriceUsd
        : mcapInQuote;

    return { poolAddress, mcapUsd, mcapInQuote, priceQuotePerBase, quoteMint, quoteDecimals };
}

/**
 * Locate the DAMM v2 pool that holds a given base mint.
 * Backs a 30-minute per-mint cache over a 5-minute full-program scan cache.
 */
export async function findDammV2Pool(
    connection: Connection,
    mint: PublicKey,
): Promise<PoolAddress | null> {
    const mintStr = mint.toBase58();
    const cached = poolIndex.get(mintStr);
    if (cached && cached.expiresAt > Date.now()) return cached.poolAddress;

    const pools = await getAllDammV2Pools(connection);
    const found = pools.find(p =>
        p.tokenAMint.toBase58() === mintStr || p.tokenBMint.toBase58() === mintStr,
    );
    const poolAddress = found ? (found.publicKey.toBase58() as PoolAddress) : null;
    poolIndex.set(mintStr, {
        poolAddress,
        expiresAt: Date.now() + (poolAddress ? POOL_ADDR_TTL : NULL_RESULT_TTL),
    });
    return poolAddress;
}

/** Clear all in-memory caches. Useful for tests. */
export function clearPoolCaches(): void {
    poolIndex.clear();
    allPoolsCache = { pools: null, fetchedAt: 0 };
    allPoolsInflight = null;
    cpAmmByEndpoint.clear();
}

// ─── Internals ─────────────────────────────────────────────────────────────

interface DbcPoolSnapshot {
    readonly poolAddress: string;
    readonly isMigrated:  boolean;
    readonly mcapUsd:     number;
    readonly mcapInQuote: number;
    readonly priceQuotePerBase: number;
    readonly quoteMint:   string;
    readonly quoteDecimals: number;
}

interface DammV2PoolSnapshot {
    readonly poolAddress: PoolAddress;
    readonly mcapUsd:     number;
    readonly mcapInQuote: number;
    readonly priceQuotePerBase: number;
    readonly quoteMint:   string;
    readonly quoteDecimals: number;
}

async function getAllDammV2Pools(connection: Connection): Promise<readonly PoolIndexItem[]> {
    const now = Date.now();
    if (allPoolsCache.pools && (now - allPoolsCache.fetchedAt) < ALL_POOLS_TTL) {
        return allPoolsCache.pools;
    }
    if (allPoolsInflight) return allPoolsInflight;

    allPoolsInflight = (async () => {
        try {
            const raw = await getCpAmm(connection).getAllPools();
            const pools: PoolIndexItem[] = raw.map(p => ({
                publicKey:  p.publicKey,
                tokenAMint: p.account.tokenAMint,
                tokenBMint: p.account.tokenBMint,
            }));
            allPoolsCache = { pools, fetchedAt: Date.now() };
            return pools;
        } catch (err) {
            throw SkyError.rpc("Failed to scan DAMM v2 pools", err);
        } finally {
            allPoolsInflight = null;
        }
    })();
    return allPoolsInflight;
}

/**
 * Convert a Q64.64 sqrtPrice into a display-unit price of base in quote.
 * Both decimal fields describe the full mint decimals (not a display override).
 */
export function sqrtPriceToPrice(
    sqrtPriceRaw: string,
    baseDecimals:  number,
    quoteDecimals: number,
    baseIsTokenA:  boolean,
): number {
    const sqrtP       = BigInt(sqrtPriceRaw);
    const sqrtScaled  = sqrtP * PRECISION / TWO_POW_64;
    const priceScaled = sqrtScaled * sqrtScaled;
    const priceBperA  = Number(priceScaled) / Number(PRECISION * PRECISION);
    if (!Number.isFinite(priceBperA) || priceBperA <= 0) return 0;

    if (baseIsTokenA) {
        // priceB_per_A is quote_raw / base_raw → * 10^(baseDec - quoteDec) → display
        return priceBperA * Math.pow(10, baseDecimals - quoteDecimals);
    }
    // base is tokenB — invert + adjust in the opposite direction
    return (1 / priceBperA) * Math.pow(10, quoteDecimals - baseDecimals);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    return Promise.race([
        promise,
        new Promise<T>((_, reject) => setTimeout(() => reject(SkyError.timeout(label, ms)), ms)),
    ]);
}
