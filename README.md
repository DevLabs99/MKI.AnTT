# [MKI.AnTT] · 1.5.0

A darkroom for Solana development. Flick through seven photographs, compile a Rattle program, check a theorem and compare the build with bytes on devnet. The portable edition runs locally. The full source includes the Java worker, Rust modules, Lean 4 and AnTT examples, MCP server and optional team catalogue.

## What changed

[MKI.Launch](https://mki-antt.network/#launch) opens on Solana devnet. The [mainnet launchpad](https://mki-antt.network/#launch/mainnet) requires verified guard v3 for new launches. Copy the generated `MKi` mint, choose a graduation target between 100 and 500 SOL and optionally include a creator buy in the launch transaction. The opening market cap is 30 SOL before trades. The token page displays artwork, trading and creator claims. See the [operator review](https://mki-antt.network/#launch/mainnet/upgrade) for deployment status and the [launch guide](docs/launch.md) for costs, tests and proof scope.

[Mainnet Pilot](docs/pilot.md) adds read-only mainnet SOL/USDC pricing and a separately deployed devnet guard. Set persistent limits, simulate spending, verify finalized swaps and inspect the [public API](https://mki-antt.network/api/pilot). Funded mainnet execution is locked pending review and independent custody.

[Verified Transactions](docs/transactions.md) adds a Solana devnet swap desk, a Rust transaction guard, per-wallet daily counters, a TypeScript SDK and a signature explorer. Compare live DLMM and DAMM v2 quotes with either the input or the output fixed. A connected Phantom or Solflare wallet must approve each submission. The [devnet guard](https://explorer.solana.com/address/6ijWABxArwnnyvJs6SZtYqYjTB5GduDUa7ENLd9jsgTS?cluster=devnet) is preselected. Run `npm run test:transactions-deployed` to check the deployed bytes and four signed swaps without a wallet. The account checks and model commitments are described in the guide. Lean 4 and AnTT run off-chain. Mainnet stays read-only. From a full checkout with dependencies installed, run `node tests/transactions-flow.mjs` to rehearse a deployment and two signed swaps in LiteSVM, reconstruct both receipts, and check the third swap against the daily budget.

[Verified Execution](docs/execution.md) rehearses exact-input Meteora DLMM and DAMM v2 swaps in LiteSVM using confirmed Solana accounts. Rebuild a recorded quote and the Rattle guard, compare an exact fill with a one-unit rollback, or pair a native runner to recheck the arithmetic in Lean 4 and AnTT. Export a receipt, replay it and inspect versioned devnet registry commitments. Mainnet access is read-only.

[Genesis](docs/genesis.md) remains available under Settlement with a settlement rehearsal. Try the 9,950 and 9,949 presets to compare an atomic token transfer with a rollback. Rebuild in the browser, run fresh Lean 4, AnTT and LiteSVM checks locally, or inspect a release record. **Studio** adds Rust and Anchor projects with a trusted local compiler. **DeFi lab**, **Replay** and **Proof explorer** read Solana state without signing. Open **Album** for the seven original desks.

Version 1.1 introduced [On-chain guards](docs/guards.md). Open **Compiler → On-chain guards** to set a fee split and payout limit, build a Solana program, and inspect the generated Lean 4 and AnTT proofs. Try changing the remainder by one. Replay signed transactions in LiteSVM or compare a devnet release against its registry account. The model checkers run off-chain. The program checks a small arithmetic certificate before moving lamports. This prototype is for testing only.

Version 1.0 adds [Verified Release](docs/verified.md). Open **Compiler → Verified Release** and try the faulty counter. Both arithmetic proofs pass, yet the candidate writes 2 instead of 12 on a clean run and 6 after an upgrade. Compare account bytes and compute costs, add a custom invariant, or replay a complete report with the local native tools and CI. Reports cover the tested model and traces. Independent security review is outstanding.

Version 0.9 adds [Fee rehearsal](docs/payout.md). Open **Compiler → Fee rehearsal** and try **Round up** or **Swap recipients**. Check custom payouts offline, compare a seven-step LiteSVM replay across two builds, and inspect the eight Lean 4 and AnTT model claims. Verification runs off-chain.

Version 0.8 adds [Upgrade rehearsal](docs/rehearsal.md). Open Compiler → Upgrade rehearsal to compare a baseline with a candidate. Inspect changed bytes, compute costs, state assertions and the assumptions behind both model proofs. Use your own lock and executable pairs with the same comparison in CI. The opening example intentionally fails.

Version 0.7 adds [Release checks](docs/release-checks.md). Open Compiler → Release checks and switch the counter to **Always add 1**. Inspect the failed premise alongside both passing proofs. Compare an executable or build lock with a fresh build, then run the same checks in CI. Use `node scripts/release.mjs --all --reference` to reproduce all 18 examples offline.

Version 0.6 brings the [verification lab](docs/verification.md) to Prover. Generate candidate invariants from premises, look for counterexamples and check the same claim with Lean 4 and AnTT. Save a baseline to compare changes, replay a regression suite and export an unsigned verification passport. The optional devnet monitor flags changes to a program while the panel is open.

Version 0.5 adds a persistent SQLite community directory with approval and withdrawal, a read-only HTTP API, nine hosted MCP tools, a downloadable TypeScript client and network analytics. Version 0.4 adds wallet-reviewed devnet invocation, upgrades, authority transfer, resumable buffers and automatic byte comparison. See the [deployment and service guide](docs/release.md) for setup, recovery and tests.

Version 0.2 adds the project editor, pinned GitHub and ZIP snapshots, transaction simulation, compute measurements and account assertions. Version 0.3 pairs live Lean 4 and AnTT jobs with VM results for five supported program types. See the [transaction lab guide](docs/lab.md) for setup, test fixtures, evidence limits and release checks.

## Open the workbench

Use Node 24 and npm. Run the following commands in this directory.

```sh
npm ci
npm run dev
```

Open [127.0.0.1:5173](http://127.0.0.1:5173). Choose Album to use the arrow keys or drag a slide, press Enter to open it and Escape to return. Press Ctrl or Command + K to switch tools. The shutter starts muted. You can also review the portable HTML offline by running `npm run portable` and opening `.build/MKI-AnTT.html`. External RPCs and GitHub imports need internet access. Wallet extensions and loopback pairing work best from the served app. Source editing and local drafts use browser storage.

## Try a complete example

1. In Compiler, select **rattler_counter.rt**. Compile with Ctrl or Command + Enter. Inspect the assembly, hex and SHA-256 digest. Save the .so. Open IDL & client to generate TypeScript and Anchor or Rattle interfaces.
2. In Verify, build the same file and compare the saved executable. Try a recheck of the upstream unlock program. The shelf compares deployed bytes, ignores only trailing zero padding and identifies the matching compiler version.
3. In Prover, review **Fee conservation** in Lean and AnTT. A stored result disappears when the file changes. With the native toolchain configured, the worker can run fresh checks. Select **Lean SVM · Counter** for the compiled Lean example and binary certificate.
4. In Compare, try 101 base units at 5,000 basis points. Rounding down gives 50 to the creator, rounding up gives 51. Both splits conserve the fee. The claim alone cannot select a rounding convention.

## What's included

| Desk | Capabilities |
| --- | --- |
| Compiler | Rattle WASM 0.4.0 and historical 0.1.0, 18 examples, multi-file builds, GitHub and ZIP import, LiteSVM, IDL, generated clients, download and devnet deployment, invocation, upgrades and authority transfer |
| Prover | Custom arithmetic claims, five transaction suites, four paired library models, translated declarations rechecked with both AnTT kernels, two Lean SVM builds, binary certificates, checker output, optional native reruns |
| Compare | Exact fee splits, a bounded Rust pool calculator, compiler benchmarks and byte differences |
| Verify | Local executable equality, program-data comparisons, public GitHub file import, upgrade authority and portable receipts |
| Network | Mainnet and devnet reads, epoch, validators, reported versions, TPS, vote lag, concentration, recent blocks, account activity and an optional M0 discovery client checkout |
| Archive | Search and export example sources and saved devnet matches. Moderated community directory and optional team catalogue |
| Agents | Nine HTTP tools, OpenAPI, TypeScript SDK, 32 local stdio tools and upstream connection instructions |

### Checks and trust boundaries

These are developer tools for research and devnet testing. A proof is scoped to the statement, definitions and premises shown in its log. The hand-written AnTT models are independent of the translated Lean declarations. The sBPF certificates apply to the two Lean builds and their respective compiler checks. They do not certify arbitrary Rattle output, an external compiler, wallet behavior or the chain. A stored record is unsigned. Only use records from a trusted checkout or rerun the checks.

The browser uses PublicNode for mainnet and the public Solana RPC for devnet. Network lookups may be throttled. On the mainnet launchpad, an unavailable public RPC can trigger a verified same-origin Helius fallback. The production server handles POST requests at `/api/launch-rpc` with `launchRpc(request, env.MKI_HELIUS_RPC_URL)` from `src/launch/gateway.ts`. Keep this binding server-side. The fallback limits reads, validates MKI instructions for previews, requires every signature before relaying a submission, and never resends it. A connection change after review requires a new review. The network's version counts are based on self-reported peer versions. Always review the wallet, full devnet genesis hash, program digest and rent estimate. Only a user signature can submit the deployment. A failed batch can leave accounts funded with test SOL. No payment, mainnet write or private key is required to use the developer tools.

### Developer guides

[Browse by task](docs/README.md) or go straight to [release checks and build locks](docs/release-checks.md).

- [Verification lab, local proofs and devnet monitoring](docs/verification.md)
- [Native worker, Lean compiler, AnTT translation and Rattler](docs/native.md)
- [Devnet lifecycle, community API and hosted MCP](docs/release.md)
- [Local MCP server](docs/agents.md)
- [Optional team submissions](docs/catalogue.md)
- [Third-party sources and notices](NOTICE.md)

The native installer downloads pinned upstream projects. It is optional for browser compilation, stored evidence and read-only chain queries. The live project has no automatic background signing. Avoid storing private application keys or wallet files in this repository.

## Test and build

```sh
npm test
node --test tests/verification.mjs
npm run test:replay
npm run test:rehearsal
npm run lab:prepare
npm run test:lab
npm run test:deploy
npm run test:community
npm run build
npx playwright install chromium
OFFLINE=1 npm run test:rehearsal-ui
npm run test:flows
# With npm run dev running in a separate terminal
npm run test:browser
```

Use `npm run test:rpc` for optional public RPC checks. Run `npm run test:inspect` with JDK 21. After native setup, run `node tests/paired-checks.mjs`, `npm run test:worker`, `npm run proofs`, then `npm run kit` to refresh the downloadable kit. For a complete browser regression with the native service and live data, run `TEST_WORKER=1 TEST_RPC=1 npm run test:browser`. The test opens the deployment panel without signing. Tests use temporary directories under .build.

`npm run build` writes a static production site to dist. Deploy it at the domain root so the compiler, records and photo paths resolve. Serve over HTTPS or loopback for the browser digest API. The Java catalogue, Java proof worker and transaction lab are separate processes. The proof worker must remain on loopback.

## Source map

| Follow a workflow | Where to look |
| --- | --- |
| Build a program | [Browser and compiler worker](src/README.md) · [Local MCP client example](agents/README.md) |
| Examine a result | [Transaction lab](lab/README.md) · [Lean and AnTT proofs](proofs/README.md) · [Stored evidence](public/README.md) |
| Work on the toolchain | [Rust and Java](native/README.md) · [Regression tests](tests/README.md) · [Build scripts](scripts/README.md) |
