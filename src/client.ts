/**
 * SkyClient — typed REST client for the Jups launchpad backend.
 *
 * Wraps the public HTTP surface exposed by the Jups Express server
 * (`/api/deployments`, `/api/mint-info`, `/api/wallet-balance`, `/api/tx-status`).
 * Stateless by construction — instances are cheap to create and share.
 */

import { SkyError, assertValidMint, assertValidSignature } from "./errors.js";
import type {
    MintAddress,
    MintInfo,
    SkyDeployment,
    SkyMcapEntry,
    TransactionSig,
    TxStatus,
    WalletAddress,
    WalletBalance,
} from "./types.js";

export interface SkyClientOptions {
    /** Origin of the Jups backend (no trailing slash). */
    readonly baseUrl: string;
    /** Optional `fetch` implementation — defaults to the global. */
    readonly fetch?: typeof globalThis.fetch;
    /** Default request timeout in ms. 15s is the sensible ceiling. */
    readonly timeoutMs?: number;
    /** Extra headers to attach to every request (e.g. site-gate cookie). */
    readonly headers?: Record<string, string>;
}

export interface ListDeploymentsParams {
    readonly limit?:  number;
    readonly offset?: number;
    readonly wallet?: WalletAddress;
    readonly status?: SkyDeployment["status"];
}

export interface ListDeploymentsResult {
    readonly deployments: readonly SkyDeployment[];
    readonly total:       number;
}

export class SkyClient {
    private readonly baseUrl:   string;
    private readonly fetch:     typeof globalThis.fetch;
    private readonly timeoutMs: number;
    private readonly headers:   Record<string, string>;

    constructor(opts: SkyClientOptions) {
        if (!opts.baseUrl) throw new SkyError("HTTP_ERROR", "baseUrl is required");
        this.baseUrl   = opts.baseUrl.replace(/\/+$/, "");
        this.fetch     = opts.fetch ?? globalThis.fetch;
        this.timeoutMs = opts.timeoutMs ?? 15_000;
        this.headers   = { accept: "application/json", ...opts.headers };
    }

    /** List deployed tokens. Pagination via `limit` / `offset`. */
    async listDeployments(params: ListDeploymentsParams = {}): Promise<ListDeploymentsResult> {
        const qs = this.queryString({
            limit:  params.limit,
            offset: params.offset,
            wallet: params.wallet,
            status: params.status,
        });
        return this.get<ListDeploymentsResult>(`/api/deployments${qs}`);
    }

    /**
     * Batched market-cap read. Returns `{ [mint]: entry | undefined }`.
     * Accepts up to 30 mints per call (enforced by backend).
     */
    async mcap(mints: readonly MintAddress[] | readonly string[]): Promise<Record<string, SkyMcapEntry>> {
        if (mints.length === 0) return {};
        mints.forEach(m => assertValidMint(m));
        const qs = `?mints=${mints.join(",")}`;
        return this.get<Record<string, SkyMcapEntry>>(`/api/deployments/mcap${qs}`);
    }

    /** Fetch mint decimals, supply, and authorities. Cached server-side 1h. */
    async mintInfo(mint: MintAddress | string): Promise<MintInfo> {
        assertValidMint(mint);
        return this.get<MintInfo>(`/api/mint-info/${mint}`);
    }

    /** Read SOL balance, plus optional SPL token balance if `mint` is provided. */
    async walletBalance(wallet: WalletAddress | string, mint?: MintAddress | string): Promise<WalletBalance> {
        assertValidMint(wallet); // wallet = mint regex (same 32–44 base58)
        const qs = mint ? `?mint=${mint}` : "";
        return this.get<WalletBalance>(`/api/wallet-balance/${wallet}${qs}`);
    }

    /** One-shot transaction-status read. Use `waitForConfirmation` for polling. */
    async txStatus(signature: TransactionSig | string): Promise<TxStatus> {
        assertValidSignature(signature);
        return this.get<TxStatus>(`/api/tx-status/${signature}`);
    }

    /**
     * Poll until a transaction reaches `confirmed` state, with abortable timeout.
     * Returns the final status — caller inspects `err` and `confirmed`.
     */
    async waitForConfirmation(
        signature: TransactionSig | string,
        options: { readonly timeoutMs?: number; readonly pollMs?: number } = {},
    ): Promise<TxStatus> {
        const deadline = Date.now() + (options.timeoutMs ?? 30_000);
        const pollMs   = options.pollMs   ?? 2_000;

        while (Date.now() < deadline) {
            const status = await this.txStatus(signature).catch(() => null);
            if (status?.confirmed) return status;
            await sleep(pollMs);
        }
        throw SkyError.timeout("waitForConfirmation", options.timeoutMs ?? 30_000);
    }

    // ── internals ──

    private async get<T>(path: string): Promise<T> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
            const res = await this.fetch(`${this.baseUrl}${path}`, {
                method:  "GET",
                headers: this.headers,
                signal:  controller.signal,
            });
            if (!res.ok) {
                const body = await res.text().catch(() => "");
                throw SkyError.http(res.status, body.slice(0, 200));
            }
            return (await res.json()) as T;
        } catch (err) {
            if (err instanceof SkyError) throw err;
            if ((err as Error).name === "AbortError") throw SkyError.timeout(path, this.timeoutMs);
            throw new SkyError("UNKNOWN", (err as Error).message ?? "Unknown error");
        } finally {
            clearTimeout(timer);
        }
    }

    private queryString(params: Record<string, string | number | undefined>): string {
        const pairs = Object.entries(params)
            .filter(([, v]) => v !== undefined && v !== "")
            .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
        return pairs.length > 0 ? `?${pairs.join("&")}` : "";
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}
