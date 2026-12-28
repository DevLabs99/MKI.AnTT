# Mainnet Pilot 1.5.0

Open [Pilot](https://mki-antt.network/#genesis/pilot) for live SOL to USDC prices, a devnet wallet policy and a verifiable execution log. The [v1.4 desk](https://mki-antt.network/#genesis/transactions) and its receipts remain separate.

**Mainnet is read-only.** The public release has no production signing path or mainnet guard address. An independent review, remediation, independent production signers and deployment approval are outstanding. Devnet test operators are controlled in one test environment. They demonstrate quorum enforcement and do not establish independent custody. A test wallet retains upgrade authority over the devnet guard.

## Network and execution

The mainnet allowlist contains the SOL/USDC DLMM pool `5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6`. Server and client verify the genesis hash, program owner, mints, vaults and quote bounds. The narrow public provider allows ten accounts per read. That path quotes from one bin array and rejects partial fills. A retry starts a fresh read on a different provider. Both exact input and exact output use integer base units.

Switch to devnet to exercise the [deployed guard](https://explorer.solana.com/address/GVATZUPPGjB1gbJZ8fqxVLMMAbihGM1iekRHZ2cJovVb?cluster=devnet). Use test tokens only. Select devnet in Phantom or Solflare. Create a wallet policy, review the rent and fee, then approve separately. Choose DLMM or DAMM v2, get a quote, simulate, inspect the updated bounds and approve once in the wallet. The wallet signs the exact message. Before sending, the client checks the signature, block height, slot, deployment, authority, circuit, wallet, spend and policy revision again. It stores a recovery record before broadcast. On an ambiguous timeout check the signature and block height. The app never rebuilds and signs a replacement automatically.

| Bound | Guard behavior |
| --- | --- |
| Input | Up to 1,000,000 lamports per swap and 4,000,000 per UTC day |
| SOL reserve | At least 10,000,000 lamports after setup and after settlement |
| Slippage | Up to 100 basis points relative to the signed quote |
| Pools | Wallet-selected subset of two fixed devnet SOL/USDC pools |
| Quote lifetime | 150 slots, also subject to blockhash expiry |
| Fees | Probe simulation, 20% compute headroom plus 2,000 CU, maximum 400,000 CU and 100,000 micro-lamports per CU |

The client estimates priority price from recent writable-pool fees and simulates the final budget again. It rejects a network fee above 50,000 lamports. Failing instructions roll back state changes. Network fees may still apply. A pool quote is a snapshot and cannot guarantee an execution price.

## What the guard enforces

The 152-byte policy PDA uses seeds `daily`, wallet and WSOL under the new program ID. It stores the UTC day, actual spend, current and pending limits, activation time, pause bit, revision and model digest. The owner signs every change separately. A stricter policy applies immediately. A higher limit, lower reserve, wider pool set, higher slippage or resume must wait 86,400 seconds and needs a second signed activation. Pausing clears pending changes. Revising a policy never resets spend.

Two distinct members of the fixed three-operator set must sign an open or pause operation. The circuit starts closed. A circuit revision invalidates older orders even after reopening. The switch cannot withdraw tokens or upgrade the program. Each guarded transaction contains two bounded compute instructions, permitted token preparation, a precheck, exactly one swap and a terminal settlement. The maximum debit must fit the remaining budget. Only the amount actually paid counts towards the new balance.

These limits govern swaps routed through this deployment. They do not restrict direct transfers, the older guard, externally submitted Meteora trades or other programs. The guard binds signed amounts, pool and model commitments and verifies token deltas. Market fairness and the correctness of the entire Rust binary are outside the formal claims.

## Models and assurance

Lean 4 and AnTT run off-chain over the original settlement models plus the new budget, delay, tightening and fee lemmas. The build hashes the exact combined sources and embeds the digest in the SBPF image. A signature covers that commitment, the snapshot hash and both revisions. The guard checks arithmetic on Solana. It does not run the full AnTT kernel on-chain.

The [manifest](../src/pilot-network.json) records the deployed slot, policy, three circuit transitions and four signed swaps. The [build record](../src/pilot-build.json) pins the compiler, binary, operators and models. A lookup checks program bytes, authority, signature, instruction ordering, result and balance changes. An exported receipt adds the snapshot required to reproduce pricing. The dashboard samples the latest 12 finalized program records. It separates unavailable records and unrelated instructions, sums settled debit only, and reports signed adverse slippage in basis points. An improvement can be negative. Preflight rejections never appear as on-chain attempts.

## Read API and agents

[GET /api/pilot](https://mki-antt.network/api/pilot) lists the public parameters. The server accepts fixed read actions, validates input and limits concurrent requests per instance. No key, signed bytes, arbitrary RPC method, destination URL or submission endpoint is accepted. Use public addresses only. URL parameters can be logged by web infrastructure.

| action | Additional parameters | Result |
| --- | --- | --- |
| manifest | None | Version, build, pools and network status |
| status | None | Devnet program check, circuit and mainnet lock |
| quote | cluster, pool, mode, amount, tolerance | Exact input or output quote |
| policy | wallet | Current limits, queued changes, spend and remaining budget |
| preview | Same as quote plus wallet | Verified devnet simulation, compute and fees |
| receipt | signature | Signed swap and settlement details |
| activity | None | Bounded finalized feed, cached up to 15 seconds |

```sh
curl -fsS 'https://mki-antt.network/api/pilot?action=quote&cluster=mainnet&pool=5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6&mode=in&amount=1000000&tolerance=50'
```

The TypeScript SDK accepts an order and a public address. MCP exposes `pilot_quote`, `pilot_preview` and `pilot_receipt`. The signing interface is separate from all three.

```ts
import { network, routes, previewPilot } from './src/pilot-sdk.ts'
const plan = await previewPilot({
  cluster: 'devnet', pool: routes.devnet[0].pool,
  mode: 'in', amount: '100000', tolerance: '50',
}, network.devnet.authority)
console.log(plan.paid, plan.received, plan.fee, plan.hash)
```

Server-only configuration supports MKI_HELIUS_RPC_URL, MKI_BACKUP_RPC_URL and MKI_DEVNET_RPC_URL. Without dedicated endpoints the service uses public RPCs with their rate limits. Do not prefix credentials with VITE_. The browser refreshes the data directly on devnet before wallet review, even when a server quote is available.

## Verification and release boundaries

Use Node 24, the root and lab lockfiles, and the pinned Lean, AnTT and Anza platform tools described in [Transactions](transactions.md).

```sh
npm ci --ignore-scripts
npm ci --prefix lab --ignore-scripts
npm run test:pilot
npm run pilot:proofs
npm run pilot:build
npm run test:pilot-native
npm run test:pilot-rehearsal
npm run test:pilot-deployed
npm run build
npm run test:pilot-api
npm run test:pilot-ui
npm run test:pilot-wallet
```

The rehearsal compiles the mainnet mint and pool configuration with temporary test identities, loads captured mainnet program bytes and accounts into LiteSVM and discards the temporary build. Its synthetic payer and circuit state exist only in memory. Network tests need RPC access. The two browser provider adapters stop at a declined signature. Test the real wallet extensions independently before any funded rollout.

Production custody must be reviewed separately. The read-only command below checks a finalized loader account and exact binary against a self-governed [Squads v4 vault](https://docs.squads.so/main/navigating-your-squad/developers-assets/programs). It requires at least three distinct voters, a threshold of two or more and viable proposer and executor permissions. The public JSON contains program, multisig, index and binary (SHA-256). The command cannot transfer control, approve a report, certify signer independence or unlock execution.

```sh
npm run pilot:custody -- public-config.json reviewed-mainnet.so
```

Before a funded pilot, resolve independent review findings, approve a distinct operator set, configure monitored RPC capacity, verify the reviewed build and vault on-chain, exercise pause and recovery with independent signers and obtain specific approval for a limited real-funds deployment. Activation requires a separate code release.
