# [MKI.AnTT] 0.6.0

Open **Prover → Custom proof** or use **Compiler → Test & prove** for a supported program. The model editor accepts sums, equality and upper bounds on natural numbers. A model proof is conditional on the assumptions you give it.

## A first experiment

1. Load Counter. Check both proofs, inspect the two files and save a version. Both checkers should accept the monotonicity claim.
2. Change the goal to `=> current <= prior`. Proof Diff displays the change. The old result is no longer current.
3. In Regression Lab search for counterexamples. With prior 0, delta 1 and current 1 the premise holds and the conclusion fails. Test those values manually. Samples outside the premises do not count.
4. Restore the saved claim in Proof Diff. Enter `by rfl` for Lean only. This should surface a disagreement with the default AnTT method. A failed tactic does not disprove a theorem.
5. Use Invariant Generator to replace the goal with a candidate. It derives bounds, substitutions and cancellations from parsed premises. The generated goals need new checks.
6. Export a Verification Passport. It contains the claim and both methods, source digests and an optional build identity and receipt. The file is unsigned. A checksum detects accidental edits. Rerun the model with your own worker and verify the deployed bytes independently.

## Versions and monitoring

Save up to 12 versions per browser origin. Proof Monitor compares saved and current inputs. Use Remove to delete a version. Regression Lab can replay all saved statements or five built-in examples sequentially against the selected worker. It stops on service errors and shows missing verdicts separately. Replay sends statements and proof methods only. It does not re-run LiteSVM. Use Run suite with the correct binary to check VM state and the witness.

Model sampling is local and deterministic. It tries at most 4,096 assignments over small values, the u64 boundary and nearby statement constants. Natural numbers do not wrap at u64. Finding no counterexample provides no general proof.

Devnet watch sends only a public program address to the staging read API. Refresh on demand or poll once per minute while the panel stays open. A changed account hash, authority, deployment slot or capacity merits a new inspection. The monitor is read-only and separate from the model. Leaving that panel stops polling. It does not sign, schedule background work or send alerts.

## Local native checks

The private checkout can run the full lab described in [lab.md](lab.md). The downloadable tools include a smaller proof-only option for local use. Use Node 24 and the pinned native environment from [native.md](native.md). Run one service at a time.

```sh
source .tools/env
node scripts/proof-worker.mjs
```

Open the workbench at `http://127.0.0.1:5173/#prover?view=lab` and choose Local. The proof-only service binds to 127.0.0.1 on port 41919. It accepts only the restricted proof language and only the two local browser origins on port 5173. It has no VM, directory service, staging credentials or wallet access. Keep the local service on your own machine and use trusted local software. Stop it with Ctrl+C. Run `node tests/paired-checks.mjs` with the native environment loaded and that port free to test the worker.

The hosted option retains the existing protected 0.3.0 job protocol. Enter the separate staging code only into the staging worker field. It stays in page memory. Only run remote checks when you intend to send the inputs shown. Passports and saved versions omit access codes, source program files, binaries, native logs and private keys.
