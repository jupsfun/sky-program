<p align="center">
  <strong>sky-program</strong>
</p>

<p align="center">
  the high-altitude typescript sdk for <a href="https://jups.fun">jups launchpad</a><br>
  jupiter-routed swaps &middot; meteora dbc &amp; damm v2 pool reads &middot; mcap &amp; migration telemetry
</p>

---

## overview

`sky-program` is a thin, type-safe TypeScript layer over the two protocols that power the Jups launchpad:

- **Meteora Dynamic Bonding Curve (DBC)** — the liquidity program tokens are born on
- **Meteora DAMM v2** — where tokens graduate after hitting the 85 SOL threshold
- **Jupiter** — the execution layer that routes every swap at best price

It exposes a single mental model: **a deployed token is either bonding or graduated**, and `sky-program` reads both worlds without forcing the caller to care which one is live.

```ts
import { SkyClient, readMcap, quoteSwap } from "sky-program";

const client = new SkyClient({ baseUrl: "https://jups.fun" });
const tokens  = await client.listDeployments({ limit: 20 });

// Reads from DBC sqrtPrice pre-graduation, DAMM v2 post-graduation,
// falls through to Jupiter price API as a safety net.
const mcap = await readMcap(connection, mint, { solPriceUsd });
```

## design principles

1. **Protocol-accurate, not rewritten.** All on-chain reads go through the official Meteora SDKs — no custom account decoding, no drift risk.
2. **Migration-aware by default.** Every pool read checks graduation state first. DBC `sqrtPrice` is *never* returned post-migration (it’s frozen at graduation time).
3. **Cache-friendly, RPC-respectful.** Pool discovery is cached 30 minutes; global pool scans cached 5 minutes. Single-flight deduplication by construction.
4. **No hidden state.** Every function takes a `Connection` explicitly. No global singletons, no ambient configuration, no side channels.
5. **Typed errors.** Failures surface as discriminated `SkyError` unions — never opaque rejections.

## install

```bash
npm install sky-program @solana/web3.js
# or
pnpm add sky-program @solana/web3.js
```

`@solana/web3.js` is a peer dependency — bring your own version.

## quickstart

### reading a token’s current market cap

```ts
import { Connection, PublicKey } from "@solana/web3.js";
import { readMcap } from "sky-program/pool";

const connection = new Connection(process.env.RPC_URL!);
const mint       = new PublicKey("...");

const snapshot = await readMcap(connection, mint, { solPriceUsd: 84.76 });

// snapshot.source is one of: "dbc-onchain" | "damm-v2-onchain" | "unresolved"
// snapshot.mcapUsd is the live USD market cap, derived from on-chain sqrtPrice
console.log(snapshot);
```

### quoting a swap through jupiter

```ts
import { quoteSwap } from "sky-program/swap";

const quote = await quoteSwap({
  inputMint:   "So11111111111111111111111111111111111111112",
  outputMint:  mint.toBase58(),
  amountRaw:   1_000_000n,        // 0.001 SOL
  slippageBps: 100,               // 1%
});

console.log(quote.outAmount, quote.routePlan);
```

### talking to the jups rest api

```ts
import { SkyClient } from "sky-program/client";

const client = new SkyClient({ baseUrl: "https://jups.fun" });

const { deployments } = await client.listDeployments({ limit: 50 });
const mcapMap          = await client.mcap(deployments.map(d => d.mint_address));
const mintInfo         = await client.mintInfo(deployments[0].mint_address);
```

## package map

```
sky-program/
├── src/
│   ├── index.ts        entrypoint — re-exports the public surface
│   ├── client.ts       SkyClient — typed REST client for the Jups backend
│   ├── pool.ts         on-chain pool reads (DBC pre-grad, DAMM v2 post-grad)
│   ├── swap.ts         Jupiter /quote + /swap wrappers
│   ├── types.ts        shared interfaces & brand types
│   └── errors.ts       discriminated SkyError union
└── examples/           end-to-end snippets
```

## status

`0.1.x` — public API is **unstable** until `1.0.0`. Breaking changes may land on minor versions. Pin exact versions if you ship this in a production pipeline.

## license

MIT — see [LICENSE](./LICENSE).

---

<sub>built for the jupiter × meteora stack &middot; solana mainnet</sub>
