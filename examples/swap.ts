/**
 * swap — build a Jupiter swap transaction for a given token.
 * Signing and submission are left to the caller (wallet adapter, keypair, etc).
 *
 * Run: tsx examples/swap.ts <INPUT_MINT> <OUTPUT_MINT> <AMOUNT_RAW> <WALLET>
 */

import { prepareSwap } from "../src/swap.js";

const [inputMint, outputMint, amountRaw, userPublicKey] = process.argv.slice(2);
if (!inputMint || !outputMint || !amountRaw || !userPublicKey) {
    console.error("Usage: tsx examples/swap.ts <INPUT_MINT> <OUTPUT_MINT> <AMOUNT_RAW> <WALLET>");
    process.exit(1);
}

const { quote, swap } = await prepareSwap({
    inputMint,
    outputMint,
    amountRaw:   BigInt(amountRaw),
    slippageBps: 100,
    userPublicKey,
});

console.log("route:", quote.routePlan.map(l => l.swapInfo.label).join(" → "));
console.log("in:   ", quote.inAmount);
console.log("out:  ", quote.outAmount, "(min:", quote.otherAmountThreshold, ")");
console.log("tx (base64):", swap.swapTransaction.slice(0, 80) + "…");
console.log("lastValidBlockHeight:", swap.lastValidBlockHeight);
