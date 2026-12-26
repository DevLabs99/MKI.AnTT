# Fee rehearsal · v0.9.0

Open **Compiler → Fee rehearsal** or follow **Rehearse this payout** in Compare. Start with 101 lamports and a creator rate of 5,000 basis points. The creator gets 50 and the treasury receives 51. **Round up** preserves the total while moving one lamport to the creator. **Swap recipients** leaves both amounts intact and sends them to the wrong addresses. **Drop 1** breaks conservation.

## Check an observation

Supply a policy from a trusted source. Use a whole fee from 0 through 18,446,744,073,709,551,615 and a creator rate from 0 through 10,000. Specify distinct public keys for the expected creator and treasury. Enter the observed amount and destination for each role. Editing any observed field fixes both observed payouts while the policy changes. **Use expected** links them to the policy again. **Reset example** restores the fixture.

The checker compares role-labelled outputs. It validates canonical 32-byte public keys and excludes the system program. It cannot determine who controls a key, whether an account exists or what a transaction actually did. Inputs stay in the browser until you export them. Reports include the public addresses. No wallet, RPC or worker is required.

For a numerator `n = total × bps`, the creator amount `c` must satisfy `10000 × c ≤ n < 10000 × (c + 1)`. The treasury receives `total − c`. The reported remainder is `n % 10000` in ten-thousandths of one lamport. A nonzero fraction gives the treasury one more lamport than separately rounding both shares down.

## Recheck a saved report

Use Node 24. From the repository or the extracted developer kit, run the following commands.

```sh
npm ci
npm run test:payout
node scripts/payout.mjs --demo
node scripts/payout.mjs mki-payout.json
```

The demo deliberately returns exit code 1. A matching split returns 0, a mismatch returns 1, and malformed input returns 2. Pass a JSON object of up to 16 KiB with `policy` and `observed` fields. The CLI recomputes every check and ignores any saved verdict. All numbers must be canonical decimal strings. Reports are unsigned and the caller must establish the source of both inputs.

## Reproduce the native evidence

Follow [native setup](native.md) for Lean 4.36.0 and the AnTT checkout at 3237c14, then run the checks from the same directory.

```sh
source .tools/env
npm run lab:prepare
npm run test:payout-native
```

Both checkers accept the eight natural-number claims in the [Lean](../proofs/Payout.lean) and [AnTT](../proofs/Payout.antt) models. Both must also reject a changed implementation that pays the treasury amount to the creator. The claims include a quotient and remainder decomposition that avoids first multiplying a full-width fee by its rate. The key lookup model assumes distinct natural-number identifiers. It does not prove the application, address decoder, compiled binary or arbitrary Solana programs correct.

The runner compiles [payout.rt](../lab/fixtures/payout.rt) twice with Rattle 0.4.0 and loads the programs in LiteSVM 1.6.4. The baseline checks the signer, account layout and conservation. The candidate adds recipient and rounding checks. A baseline transfer of 40 lamports seeds the snapshot. Two fresh VMs restore the same four business accounts, including their data and balances, at the same program address. Each replays the same ordered instructions with fresh local signatures. A different account pays transaction fees.

The runner checks the expected program code, simulation and execution agreement, compute units and complete account changes at every step. It compares the results with [the saved record](../src/payout-record.json). Run `npm run payout:record` only to refresh that record after reviewing an intentional change. In the full repository, build with `npm run build` and run `npm run test:payout-ui` with Chromium installed.

Only this fixture has a stateful replay. The browser displays the recorded run independently of custom comparisons. The sample accepts no deposits from the network and is for local tests only. The recorded compute units measure the payout instructions. On-chain AnTT verification, arbitrary account migration and external protocol integrations remain outside this release.
