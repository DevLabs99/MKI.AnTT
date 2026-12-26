# On-chain guards · 1.1.0

Open **Compiler → On-chain guards**. The sample splits 101 lamports at 5,000 basis points. The creator gets 50 and the treasury gets 51. Try **Change remainder +1**. The preview rejects that certificate even though the two payout amounts still add up. Restore the remainder, choose **Build guard**, then inspect the generated program, both proof sources and the evidence.

## What runs where

- The browser generates a fixed-rate Rattle program and matching Lean 4 and AnTT arithmetic models. It compiles twice and compares build identities. The bundled example reuses a recorded run only if the plan, build, commitments and expected observations match. Changing a field clears prior results.
- The native runner checks both models off-chain, then simulates and executes signed transactions against the compiled sBPF in LiteSVM. A custom policy needs a fresh run. Exporting a program alone carries no assurance.
- The Solana instruction checks a small arithmetic certificate, the authority, recipient addresses, rate, cap, available balance, rent and next sequence before crediting either recipient. A second instruction records release commitments for later review.

This is a devnet prototype. It has no general on-chain AnTT kernel. The proof is about the modeled arithmetic. Translation to machine code, account constraints and loader behavior still rely on the compiler, runtime and tests. There has been no independent security audit. Keep real funds out of these vaults.

## Reproduce a run

Follow the [native setup](verified.md#run-locally) through the two environment exports. Use Node 24 with the root and lab dependencies installed. In a new directory for outputs, use fresh filenames. The following example runs from the developer kit root.

```sh
npm run test:guards
npm run test:guards-native
npm run guards -- --out default.json --elf guard.so
npm run guards -- --verify default.json
```

For a custom policy save the following JSON as `plan.json` or use **Export policy**.

```json
{"creatorBps":"3333","limit":"1000000","total":"101"}
```

```sh
npm run guards -- --plan plan.json --out custom.json
npm run guards -- --plan plan.json --verify custom.json
```

This credits 33 and 68 lamports. The verifier rebuilds and reruns the suite before comparing the entire report. An invalid plan, failed proof, unexpected result or mismatch exits with a failure. To use the browser, run `npm run verified:serve` and enter the session code under **Run fresh native checks** on the production or supported localhost origins. The server accepts the guard plan on loopback and stops accepting its code on exit. The portable file can export a plan for the CLI.

## Policy and certificate

Use canonical unsigned decimal strings. The rate is 0 through 10,000 basis points. The per-instruction maximum is 1 through 18,446,744,073,709,551,615 lamports. The funded test sample is 1 through 1,000,000 and must fit the maximum. Changing only the sample changes the test data. The executable and proof sources depend on the rate and maximum.

For total n and rate b, the client provides n, creator, treasury and four unsigned 64-bit witnesses q, r, w and s. The instruction checks these equations using bounded intermediates.

1. n = 10,000q + r, with r below 10,000.
2. rb = 10,000w + s, with s below 10,000.
3. creator = qb + w, and treasury = n − creator.

This computes the floor of nb / 10,000 without forming the full product nb on-chain. The program checks q before scaling it, checks remainders and w before their products, and checks subtraction bounds. A read-only instruction checks the certificate at the policy maximum even when the test vault cannot fund that amount.

The vault PDA uses the UTF-8 seed `payout-v1`, authority key and little-endian u64 index. Opening a vault binds two distinct recipients and stores the rate and maximum. Every successful payout advances its sequence. A changed rate or maximum blocks old vault payouts. The authority may close a vault and recover its entire remaining balance. Reopening the same index starts a new sequence. Use a fresh index for each vault. The authority retains control of the balance.

## Review a deployment

```sh
npm run guard:devnet
npm run guard:devnet -- --program PROGRAM_ID
```

The first command queries the devnet genesis hash and rent estimates. The second reads the current deployment and registry. Both are read-only. Add `--plan plan.json` to either for a custom build. You can also paste a program ID into **Check a devnet registry record** in the workbench.

For an explicitly authorised devnet trial, use a disposable devnet-only Solana keypair outside the checkout, with file mode 600. Keep its private bytes out of the browser and source control. Use free test SOL. Check the estimate and the public wallet balance before sending.

```sh
npm run guard:devnet -- --send --payer /private/path/devnet-keypair.json --journal /private/path/first-run.json
```

This action publishes a loader-v3 program to **public devnet** and leaves its upgrade authority with the payer. The command runs fresh checks before submission. It registers the deployment and submits one transaction that opens a vault, funds it, pays temporary recipients, closes the vault and returns their payouts. Program and registry rent and transaction fees remain charged. Use a new journal path for every run. With `--program PROGRAM_ID` the sender requires matching bytes and authority and skips deployment. Include the same `--plan` throughout for a custom build. Check recorded signatures and the current deployment before retrying an interrupted run. An unfinished deployment may leave a funded loader buffer. See [deployment recovery](release.md).

The record PDA uses `release-v1`, the target program key and little-endian u64 deployment slot. The instruction checks the loader, ProgramData linkage, slot and active upgrade authority and initializes the account once. It records the program, publisher, deployment and observation slots, policy version 1, executable length and four SHA-256 commitments. These cover the executable, canonical policy, generated Lean and AnTT source bundle and compiler WASM. The publisher supplies the commitments. Anyone evaluating a release should rebuild, rerun the proofs and compare the bytes independently. The reader checks the deployment, padding, authority, record owner and all four digests at confirmed commitment. A new deployment slot requires a new record even for identical bytes. Authority rotation also invalidates the earlier match. A match describes the observed slot and cannot guarantee later state.

## Measurements and maintenance

The recorded default suite has 21 transactions. The individual payout consumed 3,090 compute units in a 438-byte signed transaction with separate fee payer and authority. The vault uses 128 bytes and the registry uses 232 bytes. These are LiteSVM measurements. A combined devnet transaction includes additional instructions and signatures. At the u64 maximum the suite omits the unrepresentable over-limit case.

The source templates live in `lab/fixtures/guard.rt`, `proofs/Payout.*` and `proofs/guards/Claim.*`. After a reviewed template change, regenerate with `node scripts/guard-sources.mjs --write`, refresh with `node scripts/guards.mjs --record` and run both guard test commands. The repository adds browser checks with `VERIFIED_LOCAL=1 npm run test:guards-ui` after a production build. CI also verifies the developer kit matches the source tree.
