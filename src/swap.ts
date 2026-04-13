/**
 * sky-program — Jupiter swap wrappers.
 *
 * The Jupiter aggregator is the execution layer for every Jups launchpad
 * trade. These helpers are thin, type-safe bindings over `/swap/v1/quote`
 * and `/swap/v1/swap`.
 *
 * We never cache quotes — price moves with every block. Callers must treat
 * a `SwapQuote` as short-lived (seconds, not minutes).
 */

import { SkyError } from "./errors.js";
import type { MintAddress } from "./types.js";

export const JUPITER_LITE = "https://lite-api.jup.ag/swap/v1";
export const JUPITER_PRO  = "https://api.jup.ag/swap/v1";

/** SOL mint constant — referenced here to avoid importing from pool.ts. */
export const WRAPPED_SOL_MINT: MintAddress =
    "So11111111111111111111111111111111111111112" as MintAddress;

// ─── Quote ─────────────────────────────────────────────────────────────────

export interface QuoteParams {
    readonly inputMint:   MintAddress | string;
    readonly outputMint:  MintAddress | string;
    /** Raw amount (with input mint's decimals applied). Accepts number or bigint. */
    readonly amountRaw:   number | bigint;
    /** Slippage in basis points. 100 = 1%. Default: 100. */
    readonly slippageBps?: number;
    /** Restrict routes to high-liquidity intermediates. Default: false. */
    readonly restrictIntermediateTokens?: boolean;
    /** Jupiter API key (enables pro endpoint + higher rate limits). */
    readonly apiKey?: string;
    /** Override base URL — useful for self-hosted Jupiter. */
    readonly baseUrl?: string;
}

export interface SwapQuote {
    readonly inputMint:   string;
    readonly outputMint:  string;
    readonly inAmount:    string;
    readonly outAmount:   string;
    readonly otherAmountThreshold: string;
    readonly swapMode:    "ExactIn" | "ExactOut";
    readonly slippageBps: number;
    readonly priceImpactPct: string;
    readonly routePlan:   readonly RouteLeg[];
    readonly contextSlot: number;
    readonly timeTaken:   number;
    readonly platformFee: unknown;
}

export interface RouteLeg {
    readonly swapInfo: {
        readonly ammKey:     string;
        readonly label:      string;
        readonly inputMint:  string;
        readonly outputMint: string;
        readonly inAmount:   string;
        readonly outAmount:  string;
        readonly feeAmount:  string;
        readonly feeMint:    string;
    };
    readonly percent: number;
}

/** Fetch a swap quote from Jupiter. */
export async function quoteSwap(params: QuoteParams): Promise<SwapQuote> {
    const base = params.baseUrl ?? (params.apiKey ? JUPITER_PRO : JUPITER_LITE);
    const qs = new URLSearchParams({
        inputMint:   String(params.inputMint),
        outputMint:  String(params.outputMint),
        amount:      String(params.amountRaw),
        slippageBps: String(params.slippageBps ?? 100),
    });
    if (params.restrictIntermediateTokens) qs.set("restrictIntermediateTokens", "true");

    const headers: Record<string, string> = { accept: "application/json" };
    if (params.apiKey) headers["x-api-key"] = params.apiKey;

    const res = await fetch(`${base}/quote?${qs}`, { headers });
    if (!res.ok) {
        throw SkyError.jupiter(`quote failed (HTTP ${res.status})`, { body: await res.text().catch(() => "") });
    }
    const data = await res.json() as SwapQuote & { error?: string };
    if (data.error) throw SkyError.jupiter(data.error);
    return data;
}

// ─── Build swap transaction ────────────────────────────────────────────────

export interface BuildSwapParams {
    readonly quoteResponse: SwapQuote;
    readonly userPublicKey: string;
    readonly wrapAndUnwrapSol?: boolean;
    readonly dynamicComputeUnitLimit?: boolean;
    /** Priority fee cap in lamports. Default: 5_000_000 (0.005 SOL). */
    readonly maxPriorityFeeLamports?: number;
    /** Priority level hint. Default: "high". */
    readonly priorityLevel?: "medium" | "high" | "veryHigh";
    readonly apiKey?: string;
    readonly baseUrl?: string;
}

export interface BuildSwapResult {
    /** Base64-encoded VersionedTransaction — pass to a wallet adapter to sign. */
    readonly swapTransaction: string;
    readonly lastValidBlockHeight: number;
    readonly prioritizationFeeLamports?: number;
}

/** Ask Jupiter to build a serialized transaction for a quote. Ready to sign. */
export async function buildSwapTransaction(params: BuildSwapParams): Promise<BuildSwapResult> {
    const base = params.baseUrl ?? (params.apiKey ? JUPITER_PRO : JUPITER_LITE);
    const headers: Record<string, string> = {
        "content-type": "application/json",
        accept: "application/json",
    };
    if (params.apiKey) headers["x-api-key"] = params.apiKey;

    const body = {
        quoteResponse: params.quoteResponse,
        userPublicKey: params.userPublicKey,
        wrapAndUnwrapSol: params.wrapAndUnwrapSol ?? true,
        dynamicComputeUnitLimit: params.dynamicComputeUnitLimit ?? true,
        prioritizationFeeLamports: {
            priorityLevelWithMaxLamports: {
                maxLamports:   params.maxPriorityFeeLamports ?? 5_000_000,
                priorityLevel: params.priorityLevel ?? "high",
            },
        },
    };

    const res = await fetch(`${base}/swap`, {
        method:  "POST",
        headers,
        body:    JSON.stringify(body),
    });
    if (!res.ok) {
        throw SkyError.jupiter(`swap build failed (HTTP ${res.status})`, { body: await res.text().catch(() => "") });
    }
    const data = await res.json() as BuildSwapResult & { error?: string };
    if (data.error) throw SkyError.jupiter(data.error);
    if (!data.swapTransaction) throw SkyError.jupiter("no transaction returned");
    return data;
}

// ─── Convenience: one-shot quote + build ───────────────────────────────────

export interface PrepareSwapParams extends QuoteParams {
    readonly userPublicKey: string;
    readonly wrapAndUnwrapSol?: boolean;
    readonly maxPriorityFeeLamports?: number;
    readonly priorityLevel?: BuildSwapParams["priorityLevel"];
}

export interface PreparedSwap {
    readonly quote: SwapQuote;
    readonly swap:  BuildSwapResult;
}

/**
 * Fetch a quote AND the serialized transaction in one call.
 * Convenience wrapper for the common case — you still sign & send elsewhere.
 */
export async function prepareSwap(params: PrepareSwapParams): Promise<PreparedSwap> {
    const quote = await quoteSwap(params);
    const swap  = await buildSwapTransaction({
        quoteResponse:          quote,
        userPublicKey:          params.userPublicKey,
        wrapAndUnwrapSol:       params.wrapAndUnwrapSol,
        maxPriorityFeeLamports: params.maxPriorityFeeLamports,
        priorityLevel:          params.priorityLevel,
        apiKey:                 params.apiKey,
        baseUrl:                params.baseUrl,
    });
    return { quote, swap };
}
