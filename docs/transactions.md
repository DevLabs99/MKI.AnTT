# Verified Transactions · 1.4.0

## Try a devnet transaction

1. Open **Transactions** at the workbench root. Quotes and signature lookup need no wallet. All amounts are integer base units. A million native lamports is 0.001 SOL. Test tokens and prices are for development.
2. Choose exact input or exact output. Compare the default DLMM and DAMM v2 pools or enter both mint addresses and discover pools. Select up to four. Discovery uses the program, account size, mint offsets and discriminator. Pricing checks the token program and liquidity separately. A pool may have insufficient liquidity or an unsupported token. Each quote reads one confirmed slot. Different routes may use different slots.
3. Select a route. The highest minimum output ranks first for exact input. The lowest maximum input ranks first for exact output. Network costs and account rent are separate from the pool quote. There is no multi-hop routing.
4. Set the per-trade limit and UTC day budget in input units, the maximum slippage in basis points and the desired SOL reserve in lamports. The selected pair and checked pools are the SDK allowlist. **Export policy** saves this configuration for the SDK.
5. Switch your wallet to devnet. Connect Phantom or Solflare. The release program is prefilled for new browsers. If you have saved a custom ID, check its authority and code before signing. To deploy one, expand **Deploy a guard with test SOL**, check the file, review the cost and approve deployment with a devnet wallet. Retain your program ID. The publisher keeps upgrade authority. Use an authority you trust. This release does not require or handle a wallet secret.
6. **Simulate & review** recalculates the selected pool quote for the signer and compares deployed bytes. Review both mint addresses, the refreshed limits, authority, fees, SOL wrapping, up-front rent and simulated changes. Sign only after reviewing. If the transaction expires, get a fresh review. Rejected wallet requests send nothing.
7. Store the receipt. The client saves a public signature and snapshot before broadcasting. If submission times out, look up the signature before retrying. A signature alone does not prove settlement. The explorer checks the signature, message, deployment, status, return data and token balances. Importing the saved receipt also rebuilds the SDK instruction from the snapshot. Snapshot authenticity depends on the RPC. A receipt cannot submit a transaction.

## Deployed guard

The v1.4.0 release uses [`6ijWABxArwnnyvJs6SZtYqYjTB5GduDUa7ENLd9jsgTS`](https://explorer.solana.com/address/6ijWABxArwnnyvJs6SZtYqYjTB5GduDUa7ENLd9jsgTS?cluster=devnet). The [deployment](https://explorer.solana.com/tx/3JgHWA97srwjKnUZJHJVDLZ8za2pct2tyCY5q68nwf361xEfpJ3AYrcdRxwEAQsFRbXvk4f2dLgDjXJFFbaywYjL?cluster=devnet) was finalized at slot 538048156. It is upgradeable. The SDK checks the executable before review and again around signing. Check the authority shown in your review.

Run `npm run test:transactions-deployed` for a read-only check of the deployment and four signed swaps. No wallet or private key is required. These examples use test tokens on Solana devnet. Amounts are raw base units. The links open the transaction explorer and query devnet again.

| Venue | Order | Paid in lamports | Received in USDC base units | Receipt |
| --- | --- | ---: | ---: | --- |
| DLMM | Exact input | 1000000 | 141220 | [Inspect slot 538048219](https://mki-antt.network/#genesis/transactions?signature=kXdQ942dNFzmTYjjQ6athdWjGeVufLHDBf7SxEzTyTAkZvzH3y5A2fejrNLDZCqmd6U1mL93FGtqpfe1xtdDZN6) |
| DAMM v2 | Exact input | 1000000 | 2095631 | [Inspect slot 538048254](https://mki-antt.network/#genesis/transactions?signature=3mkL4hAseRViKxNxiUs5atRh5RadKapAwksbNashMxJtPzkCcHkTQs3Lj8ggRsT5SYkjzAm83sZs11UZANttAMqR) |
| DLMM | Exact output | 70813 | 10000 | [Inspect slot 538048297](https://mki-antt.network/#genesis/transactions?signature=p5YWUWw9YqmURUBQd1wwxik9GLtUggwcKowMfEt248tcq4oTwfE5jx1DW3uwoCP9anHsysANSDXvnLSsnPiJprS) |
| DAMM v2 | Exact output | 4777 | 10000 | [Inspect slot 538048332](https://mki-antt.network/#genesis/transactions?signature=5FjB5VWMGpMSHnXU5kroPTXNuJxhcywNKWhZkiTd1saS6x1qtSDJy9HBrwjnVjx62352KsFhMSVBM3b9zGjQp9tH) |

The deployment and signature references are in `src/transaction-network.json`. A reset of devnet, an upgrade, or missing RPC history can prevent replay. A signature lookup checks the signed transaction and reported settlement. Import a locally saved receipt to also reproduce its quote from the committed snapshot.

## What the program enforces

The only accepted top-level order is optional associated token account creation, optional SOL funding and SyncNative, precheck, one approved Meteora swap and final settlement. Both guard instructions require the same accounts in the same order. The guard reads the instructions sysvar, rejects nested entry, checks the venue program, pool, mints, reserves, token accounts and signed trader, and rejects quotes older than 150 slots. It checks initial balances and both final deltas. A failed instruction reverts the swap and spending counter. Network fees may still apply.

Classic SPL only. Existing WSOL is used first, with any shortfall wrapped. A new WSOL account closes by CPI inside settlement and returns lamports to the signer. Pre-existing accounts stay open. A delegated account or one with a close authority is rejected. The SOL reserve must remain even while temporary rent and wrapped funds are outstanding. A new 16-byte spend account requires rent. Its PDA seeds are the bytes of "daily", the trader address and the input mint. It stores the UTC day number and actual cumulative debit as little-endian u64s. Each signed transaction chooses limits. The counter covers this guard instance only. Trading elsewhere, or signing a higher cap, is outside the policy. No agent can sign through the SDK.

A rounding witness binds the quoted amount, slippage, integer discount and remainder. Exact input requires the input debit and a credit of at least quote minus floor(quote × bps / 10000). Exact output requires the requested credit and a debit of at most quote plus floor(quote × bps / 10000). Both guard and SDK check overflow. The wallet signs the pool, instructions, limits, starting balances, fee estimate, snapshot hash and model hash. Pool fees are SDK estimates. Settlement checks net token deltas.

The 168-byte precheck starts with version 14, venue, exact-output flag, WSOL mode, slippage and policy slippage (the last two are u16). The next 12 u64 words contain quoted input, quoted output, slack, remainder, two starting balances, per-trade and daily caps, reserve, quote slot, estimated fee and fee mint index. The final two 32-byte fields commit to the model sources and snapshot. The terminal instruction is byte 15. Successful return data carries paid, received, UTC day and cumulative spend.

## Reproduce

Use Linux x86-64, Node 24, Rustup, curl and zstd. Run from the checkout or extracted developer kit.

```sh
npm ci --ignore-scripts
npm ci --prefix lab --ignore-scripts
npm run test:transactions
npm run transactions -- --discover
npm run transactions -- --mode out --amount 10000
npm run test:transactions-native
bash scripts/verified-tools.sh .tools/verified
export LEAN_SYSROOT="$PWD/.tools/verified/lean" ANTT="$PWD/.tools/verified/antt"
npm run transactions:proofs
```

The native test fetches current devnet account snapshots and executable images. It sends signed synthetic transactions only to an in-memory LiteSVM bank. The public RPC or pool availability may change.

The guard targets SBPF v3 (`sbpfv3-solana-solana`). The build checks the ELF version flag and embedded model digest. Lean 4 and AnTT check the arithmetic models off-chain. Rebuild the guard with the pinned platform tools.

```sh
mkdir -p .tools/sbf
curl -fLsS https://github.com/anza-xyz/platform-tools/releases/download/v1.59/platform-tools-linux-x86_64.tar.bz2 -o .tools/platform.tar.bz2
echo '638ec41a63206a612885bfa8622c75f175f02a39d18f37e765b77b19f3bd7e0a  .tools/platform.tar.bz2' | sha256sum -c -
tar -xjf .tools/platform.tar.bz2 -C .tools/sbf
npm run transactions:build
npm run transactions -- --program PROGRAM_ID
npm run transactions -- --verify TRANSACTION_SIGNATURE
npm run transactions -- --receipt receipt.json
```

The build runs Lean 4 and AnTT on the two general models off-chain, embeds their combined SHA-256 hash in the Rust program and compares two builds. The model checks cover rounding, bounded spend, fees, balance conservation, liquidity and ordering under stated premises. They do not prove the compiler, the entire Rust implementation, the venue, economic value, or execution of the checkers on-chain. Approval of a snapshot hash does not establish the historical source of the snapshot. Independent review remains outstanding. Mainnet access in the separate Execution room is read-only.

## TypeScript client

```ts
import * as mki from './src/transaction-sdk.ts'
import { defaultPools, USDC, WSOL } from './src/transactions.ts'

// Supply a connected devnet wallet, a reviewed program ID, a human review
// callback and durable receipt storage. The callback must resolve to true.
const evidence = await mki.verifyAndExecute({
  wallet, program, requireWalletApproval: true,
  order: {pool: defaultPools[1], side: 'AtoB', mode: 'in', amount: '1000000', tolerance: '50'},
  policy: {pools: defaultPools, mints: [WSOL, USDC], perTrade: '10000000',
           daily: '50000000', maxSlippageBps: '100', reserve: '10000000'}
}, showReviewAndWaitForConsent, storeReceipt)

// After confirmation
const result = await mki.inspectSwap(evidence)
```

A signature and confirmation are distinct. The explorer rejects incomplete metadata or a current guard deployed after the transaction. Legacy single-signer transactions of up to 1,232 bytes are supported. No Token-2022 extensions, partial fills, lookup tables, custodial signing or mainnet submission.
