/**
 * track-mcap — continuously poll a token's market cap, regardless of whether
 * it's still bonding on DBC or has graduated to DAMM v2.
 *
 * Run: tsx examples/track-mcap.ts <MINT_ADDRESS>
 */

import { Connection, PublicKey } from "@solana/web3.js";
import { readMcap } from "../src/pool.js";

const mint = process.argv[2];
if (!mint) {
    console.error("Usage: tsx examples/track-mcap.ts <MINT_ADDRESS>");
    process.exit(1);
}

const connection = new Connection(process.env.RPC_URL ?? "https://api.mainnet-beta.solana.com");
const pubkey     = new PublicKey(mint);

async function tick(): Promise<void> {
    const snap = await readMcap(connection, pubkey, { solPriceUsd: 80 });
    const tag  = snap.source.padEnd(18);
    const mc   = snap.mcapUsd !== null ? `$${Math.round(snap.mcapUsd).toLocaleString()}` : "unresolved";
    console.log(`[${new Date().toISOString()}]  ${tag}  mcap=${mc}  migrated=${snap.isMigrated}`);
}

await tick();
setInterval(() => void tick(), 15_000);
