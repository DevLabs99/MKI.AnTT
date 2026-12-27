# Verified Execution · 1.3.0

Open [Execution](https://mki-antt.network/#genesis/execution). Choose DLMM or DAMM v2, then **Rebuild example**. Each example is a recorded mainnet snapshot. The browser recalculates the quote and instruction with the official Meteora SDKs, compiles the generated Rattle guard twice and checks the unsigned receipt. Select a trace for the token deltas, compute units, size and transaction logs. A receipt can be saved and imported on another device.

**Get live quote** reads confirmed accounts over Solana's public RPC. Use classic SPL mints, an exact positive input in base units, A to B or B to A and integer slippage from 0 to 9,999 basis points. The fee is in the named mint and already reflected in the quote. Each fresh rehearsal requotes at its own bank slot. Public endpoints can rate limit reads. If a read fails the workbench leaves the result empty.

**Run a fresh simulation** uses a paired local runner or the protected hosted worker. The worker accepts only the four order fields. It reads pool state and venue code itself. In the hosted worker the computation runs in a network-denied child. No user-provided endpoint, program bytes, keypair or signed transaction is needed.

## Reproduce an example

Use Node 24 and Linux x64. Start in the repo root or extracted developer kit.

```sh
npm ci --ignore-scripts
npm run lab:prepare
npm run test:execution
bash scripts/verified-tools.sh .tools/verified
export LEAN_SYSROOT="$PWD/.tools/verified/lean" ANTT="$PWD/.tools/verified/antt"
npm run test:execution-native
node -e 'require("fs").writeFileSync("example.json",JSON.stringify(require("./src/execution-records.json")[0]))'
npm run execution -- --verify example.json
npm run execution -- --verify example.json --replay
npm run verified:serve
```

The first verification is offline. The replay fetches the current program from the upgradeable loader, requires the recorded deployment slot and executable hash to match and reruns both proofs and all six cases against the saved accounts. It fails on a deployment change. A match cannot establish who supplied the accounts or prove that Solana finalised a swap. The local server prints a one-session pairing code. Use Local in the simulation panel.

## Fresh quotes and receipts

```sh
pool=5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6
npm run execution -- --pool "$pool" --side AtoB --amount 10000000 --tolerance 50 --quote
npm run execution -- --pool "$pool" --side AtoB --amount 10000000 --tolerance 50 --out swap.json --elf guard.so --source guard.rt
npm run execution -- --verify swap.json --replay
```

CLI plans, local stdio MCP tools `execution_quote` and `execution_rehearse`, and the paired endpoint `POST /execution` accept the following JSON. Use `--plan order.json` in place of individual CLI inputs.

```json
{"pool":"12cTeBM55qhZgifE3RL6DY2ybHbJgygGtAJNdH98DWxN","amount":"10000000","side":"BtoA","tolerance":"50"}
```

Use `Authorization: Bearer <pairing code>` and `Content-Type: application/json` from an approved origin. Hosted applications send `{"action":"execution","request":…}` or the lighter `quote` action to `POST /v1/check` with their private worker code. Never embed a code in client source. Both MCP tools are local and have no signing capability. The GitHub **Rehearse a Meteora swap** workflow accepts the same inputs and saves the receipt and guard as artifacts.

## What runs

1. Confirm the mainnet genesis hash. Discover mint and vault addresses. For DLMM, derive the bitmap, oracle and up to five directional bin arrays. Fetch the final pool, mint, vault, clock and auxiliary accounts at one confirmed context slot. A native run also reads the loader program and ProgramData in that batch. Validate owners, discriminators, linked addresses and the loader payload.
2. Use the 2.0.1 SDKs with a frozen account reader. Require a full exact-input fill. Assemble one swap instruction and require its minimum to equal `quote - floor(quote * bps / 10000)`. This rounds the floor up when the fractional discount is less than a whole unit. The debit cap is independent of the output denomination.
3. Load the venue and compiled guard into LiteSVM 1.6.4. Seed synthetic trader accounts, including prewrapped WSOL where applicable. Sign only inside the in-memory bank. Check signed starting balances, run the swap and enforce the final SPL balances. First simulate, then execute each case. Check logs, compute use and final account state, including rollback of pool data.
4. Run Lean 4 and AnTT off-chain against the arithmetic model. The guard enforces the bounds and checks a division witness on Solana. Neither checker runs in the SVM. This is not a proof of Meteora, the compiler or economic outcomes.
5. Bind the request, SDK quote, instruction, deployment, account snapshot, tool versions, build and traces into an unsigned SHA-256 receipt. A fresh run can be used with the wallet-approved devnet deployment flow. The registry PDA for that program and deployment slot commits to the binary, specification, proof sources, compiler, guard source and rehearsal. The explorer compares program bytes and authority. The record is a publisher claim. Watch upgrades with `npm run genesis:watch -- --program PROGRAM_ID --network devnet`.

| Case | Expected outcome |
| --- | --- |
| Quoted swap | Exact debit and quoted output |
| At the minimum | Additional SPL transfer leaves exactly the floor |
| One unit short | Successful swap followed by a transfer, then 7108 and rollback |
| Extra debit | One excess input unit, 7107 and rollback |
| Stale balance | 7110 before venue execution |
| Altered certificate | Malformed rounding witness, 7005 and rollback |

The TypeScript functions `capture` and `quote` live in `src/market.mjs`. Use only the freshly generated instruction for the same pool, trader and snapshot with `composeExecution` in `src/execution.ts`. The no_std Rust crate in `native/guard-sdk` encodes the matching before and after instructions. Both checks require identical trader, debit, credit, input mint, output mint and classic SPL program accounts. Place the precheck first and settlement last. The policy enforces balances for the composed transaction. It does not force an arbitrary caller to include both checks, pin a venue through instruction introspection or protect later instructions. Verify the entire message and deployed guard independently before any external use.

Exact-output, partial fills, Token-2022 extensions, automatic wrapping, address lookup tables and funded mainnet submission are outside this release. A route must fit a 1,232-byte legacy packet including the test transfers. Test accounts reserve two extra raw input units and the WSOL rent reserve. Imported receipts never enable deployment.
