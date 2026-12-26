# Genesis · 1.2.0

Open the root page or `#genesis`. The seven original desks remain under `#album`.

## Rehearse settlement

1. Choose **At minimum**. The order quotes 10,000 output units with 50 bps of tolerance. The discount is 50 units. The minimum is 9,950.
2. **Run checks** rebuilds the program twice in the browser and matches the selected order to a recorded native run. Inspect the generated program, Lean and AnTT sources, commitments, VM logs and committed deltas.
3. Choose **One unit short**. With 9,949 output units the guard returns 7108. Both transfers roll back. Fees can still apply to failed transactions on a cluster.
4. Change any input to clear previous evidence. Save the order and run it with the CLI or a paired runner. Reopen a check link to reconstruct the inputs and compare the expected receipt ID. The URL reveals all four numbers. Keep private orders offline.

Each job compiles the same Rattle sources twice with the bundled WASM compiler. It runs Lean 4.36.0 and AnTT 3237c14 on generated natural-number theorems and exercises the sBPF program in LiteSVM. The model covers quotient and remainder arithmetic, the debit limit and minimum output under stated assumptions. It does not establish a formal refinement between arbitrary Rust and bytecode. The VM executes signed synthetic transactions with real SPL Token instructions. No live pool, funds or chain writes are required.

A receipt binds its exact serialized body to a SHA-256 identifier. It is unsigned. An imported file can establish internal consistency only. Recompute a receipt with a trusted runner before relying on it. The browser never offers deployment from imported evidence.

## Run fresh checks

Use Linux x86-64, Node 24, Rustup, a C compiler, curl, tar and zstd. On memory-constrained x86-64 machines, set MKI_LOW_MEMORY=1 for a single-job Cranelift build of the AnTT elaborator. The kit contains the CLI and pinned compiler assets. The web application source lives in the repository.

```sh
npm ci --ignore-scripts
npm run lab:prepare
bash scripts/verified-tools.sh .tools/verified
export LEAN_SYSROOT="$PWD/.tools/verified/lean" ANTT="$PWD/.tools/verified/antt"
npm run genesis -- --out receipt.json --elf settlement.so
npm run genesis -- --verify receipt.json
npm run verified:serve
```

Pair the displayed temporary code in **Local runner**. Stop the server to revoke the code. For a custom order add `--plan order.json`. Input values must be canonical decimal strings. The CLI exits 0 on settlement, 1 on a blocked order and 2 on incomplete verification or a mismatched receipt. Output files must be new.

```json
{ "quote": "10000", "tolerance": "50", "cap": "1000000", "received": "9950" }
```

The **Check settlement** workflow accepts the same four public inputs and saves the order, receipt and executable for 14 days. A blocked order fails the job and preserves evidence. The protected service accepts `POST /v1/check` with a private bearer code, an approved Origin and a JSON body containing action `genesis` and the order object. Hosted operators need the matching kit files, both native toolchains and the compiled process guard. Do not send source, wallet data or arbitrary commands. A staging server running an older revision cannot process this action.

## Program integration

Use `src/settlement-client.ts` or `native/guard-sdk`. The guard is a postcondition instruction. Pin the correct program bytes, policy, token accounts, owner, mints and starting balances in your signing client. The client must validate the complete message and append the guard last in the same transaction. The guard trusts the provided starting balances. It cannot protect a transaction that omits it or changes balances afterwards.

Instruction 5 receives the signer, debit account, credit account, input mint, output mint and classic SPL Token program. Its 73 bytes encode a tag plus nine little-endian u64 values. The first two are starting balances. The other seven are quote, discount, minimum, quotient, remainder and the quotient and remainder of the scaled residual. The rate is fixed at compile time. The same numeric cap limits the quote and the debit in each leg's own raw units. It is not a price. Token-2022 extensions are outside the guard. No Lean or AnTT runtime runs on Solana.

The deployment panel uses devnet only, with wallet review, resumable uploads and byte comparison. Registering a release publishes four commitments under the upgrade authority for the exact deployment slot. A record is a publisher statement. Check the source, proofs, compiler and binary independently. Upgrades require a new record.

## Edit Rust and Anchor

**Studio** supports one local draft, ZIP import and export, public GitHub snapshots, Rust syntax highlighting and Rattle WASM builds. The portable file uses a plain text editor. Both native samples illustrate signer and minimum checks on instruction data. Only the generated settlement program reads token balances.

Export and unpack the project, inspect it and fetch dependencies with `cargo fetch --locked` in the checkout. Install cargo-build-sbf 4.6.0 and platform tools v1.58. Cargo may execute build scripts, so use a checkout you trust. From the developer kit run one of the following commands.

```sh
npm run genesis:build -- --project samples/anchor --out anchor.json
MKI_PROJECT="$PWD/samples/rust" npm run verified:serve
```

Select **Import build** for JSON or **Build locally** for a paired checkout. The latter sends only a source digest and the pairing code. It cannot select a path, command or Cargo flags. Use `--manifest` and `--program` or operator variables `MKI_MANIFEST` and `MKI_PROGRAM` for workspaces. The digest covers Rust files, Cargo and Anchor manifests, Cargo locks and Rust toolchain files. Check other inputs such as build-script assets separately. Repeated local compilation can reuse Cargo caches. It is not independent reproduction or proof of program behaviour.

## Read chain state

**DeFi lab** validates supported Meteora DLMM and DAMM v2 accounts at one confirmed slot. Compare vault balances to recorded protocol fees, inspect raw data and save the snapshot. This is a reserve check, not an executable swap quote. **Replay** reads confirmed transactions, nested calls, balance changes and logs. An unsigned simulation replaces the blockhash against current state. It cannot recreate a historical bank or prove that the original signatures were valid.

**Proof explorer** supports loader-v3 deployments. Pin a baseline to compare the slot, authority, full ProgramData payload and current MKI record. Monitoring polls every minute while the tab runs. For an unattended process use the CLI. It emits one JSON line per observation. A one-shot check exits 1 for drift and 2 for an error.

```sh
npm run genesis:watch -- --program PROGRAM_ID --network devnet --once --save baseline.json
npm run genesis:watch -- --program PROGRAM_ID --network devnet --baseline baseline.json
```

The local MCP server adds `genesis_policy`, `genesis_verify` and `genesis_inspect`. They accept the four order fields or a program address and cluster. No signing is available through these tools.
