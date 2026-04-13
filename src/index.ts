/**
 * sky-program — public entry point.
 *
 * Re-exports the surface a consumer actually calls. Internal modules
 * (errors, type helpers) are re-exported too — the package doesn't hide
 * anything, just curates what's ergonomic to reach for.
 */

export * from "./types.js";
export * from "./errors.js";

export { SkyClient } from "./client.js";
export type {
    SkyClientOptions,
    ListDeploymentsParams,
    ListDeploymentsResult,
} from "./client.js";

export {
    readMcap,
    readDbcPool,
    readDammV2ForMint,
    findDammV2Pool,
    clearPoolCaches,
    sqrtPriceToPrice,
    SOL_MINT,
    USDC_MINT,
    USD1_MINT,
} from "./pool.js";
export type { ReadMcapOptions } from "./pool.js";

export {
    quoteSwap,
    buildSwapTransaction,
    prepareSwap,
    JUPITER_LITE,
    JUPITER_PRO,
    WRAPPED_SOL_MINT,
} from "./swap.js";
export type {
    QuoteParams,
    SwapQuote,
    RouteLeg,
    BuildSwapParams,
    BuildSwapResult,
    PrepareSwapParams,
    PreparedSwap,
} from "./swap.js";

/** Package version — kept in sync with package.json at build time. */
export const VERSION = "0.1.0";
