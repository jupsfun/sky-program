/**
 * sky-program — typed error surface
 *
 * Discriminated union over `code` so callers can narrow with a single switch.
 * Prefer these over bare `Error` — consumers get exhaustiveness checks for free.
 */

export type SkyErrorCode =
    | "HTTP_ERROR"
    | "JUPITER_ERROR"
    | "POOL_NOT_FOUND"
    | "INVALID_MINT"
    | "INVALID_SIGNATURE"
    | "RPC_ERROR"
    | "TIMEOUT"
    | "UNKNOWN";

export class SkyError extends Error {
    readonly code: SkyErrorCode;
    readonly context?: Record<string, unknown>;

    constructor(code: SkyErrorCode, message: string, context?: Record<string, unknown>) {
        super(message);
        this.name = "SkyError";
        this.code = code;
        this.context = context;
    }

    static http(status: number, message: string): SkyError {
        return new SkyError("HTTP_ERROR", `HTTP ${status}: ${message}`, { status });
    }

    static jupiter(message: string, context?: Record<string, unknown>): SkyError {
        return new SkyError("JUPITER_ERROR", message, context);
    }

    static poolNotFound(mint: string): SkyError {
        return new SkyError("POOL_NOT_FOUND", `No pool found for mint ${mint}`, { mint });
    }

    static invalidMint(mint: string): SkyError {
        return new SkyError("INVALID_MINT", `Invalid mint address: ${mint}`, { mint });
    }

    static invalidSignature(sig: string): SkyError {
        return new SkyError("INVALID_SIGNATURE", `Invalid transaction signature: ${sig}`, { sig });
    }

    static timeout(op: string, ms: number): SkyError {
        return new SkyError("TIMEOUT", `Timed out after ${ms}ms: ${op}`, { op, ms });
    }

    static rpc(message: string, cause?: unknown): SkyError {
        return new SkyError("RPC_ERROR", message, { cause: cause instanceof Error ? cause.message : cause });
    }
}

/** Narrowing helper — avoids `instanceof SkyError` spam at call sites. */
export function isSkyError(value: unknown): value is SkyError {
    return value instanceof SkyError;
}

/** Regex for base58 Solana addresses / signatures. */
const BASE58_ADDR_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const BASE58_SIG_RE  = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

export function assertValidMint(value: string): void {
    if (!BASE58_ADDR_RE.test(value)) throw SkyError.invalidMint(value);
}

export function assertValidSignature(value: string): void {
    if (!BASE58_SIG_RE.test(value)) throw SkyError.invalidSignature(value);
}
