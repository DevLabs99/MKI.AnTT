# Upgrade rehearsal · 0.8.0

## Try it offline

Open **Compiler → Upgrade rehearsal** or append `#compiler?view=rehearsal` to the workbench URL. The first run compares the original counter with a deliberate edit that always adds one. Both versions compile twice. The comparison uses recorded LiteSVM, Lean 4 and AnTT results for those exact builds. It opens without a wallet or lab connection.

| Observation | Original | Edited |
| --- | --- | --- |
| Counter after +5 and +7 | 0 → 5 → 12 | 0 → 1 → 2 |
| Second call, full amount assumed | 5 + 7 = 12 | 1 + 7 would give 8, observed 2 |
| Second call, nondecreasing | 5 ≤ 12 | 1 ≤ 2 |
| Overflow attempt | Rejected | Succeeded |
| Both proof checkers | Pass | Pass |

The edited program fails a premise even though the count went up. Six byte positions differ, starting at offset 14416. Enter 190 under **Extra CU per transaction** to flag the 191-unit increase on the overflow attempt. **Restore original** followed by **Compare builds** checks the unchanged pair.

## Compare your programs

1. Build the reviewed release. Under **Check release**, save the lock and executable together. A lock records a build identity and an unsigned checksum. Keep both files from a trusted revision.
2. Compile the proposed revision. In its release check, choose **Use as candidate**. The snapshot stays in memory on the compiler desk and leaves your source files alone. Reopen it from the editor after changing your code.
3. Choose the compatible suite. Use **Load lock and .so** to import either side. A lock can be up to 2 MiB and a program up to 8 MiB. The live lab allows 512 KiB per executable. Both files are checked against their locks before the first lab request.
4. Choose **Recorded samples**, **Local lab** or **Staging lab**. Recorded results require matching compiler, sources, executable and suite for each side. A changed comment can make an otherwise identical executable ineligible. For fresh results, start the full transaction lab and run both jobs. Staging requires an approved origin and a private code.
5. Set optional nonnegative limits on extra bytes and additional compute units for any one transaction. Zero disallows growth. An empty field disables that limit. Equality passes. Changing a limit reevaluates the existing observations without sending a job.
6. Filter the comparison with **Changes only**. A missing transaction or assertion is marked missing and has no compute delta. The byte count compares positions and includes added or removed tails. The first 16 differing positions are shown with zero-based decimal offsets and hexadecimal values. Two dashes mark a missing byte.

Live mode sends the two executables, input digests, suite and model to the selected worker in sequence. A cancelled or failed job clears the decision. The service can finish a submitted job. The unsigned JSON download contains locks, input paths and digests, check results, times, observed values, offsets and limits. It excludes code, program bytes, private access codes and raw logs.

Both sides must pass the same selected suite. A failed baseline blocks approval even when the candidate fixes it. A changed program is allowed if the checks and limits pass. Review every changed observation. Each side runs with independent test accounts. This is a sampled behavioral comparison. It does not test in-place account migration, on-chain state, signing, deployment or every possible input.

## CI

Run `npm ci` in the checkout or extracted developer kit with Node 24. Try `node scripts/rehearse.mjs --demo` first. Exit 1 is expected for this deliberately broken candidate.

The following commands write a new pair of files and compare them with a freshly built bundled counter. Output files must have unused names.

```sh
node scripts/release.mjs --example rattler_counter.rt --write-lock candidate.json --write-so candidate.so
node scripts/rehearse.mjs --suite counter --candidate-lock candidate.json --candidate-so candidate.so --max-extra-cu 0 --max-extra-bytes 0
```

For your own projects, run each build against a separate directory. Start the full transaction lab on loopback port 41919 from the full checkout for the last command. Select one of counter, vault, escrow, amm and multisig. The programs must implement that suite's interface.

```sh
node scripts/release.mjs --project ./old --entry src/lib.rt --write-lock old.json --write-so old.so
node scripts/release.mjs --project ./new --entry src/lib.rt --write-lock new.json --write-so new.so
node scripts/rehearse.mjs --suite counter --baseline-lock old.json --baseline-so old.so --candidate-lock new.json --candidate-so new.so --max-extra-cu 50 --lab > rehearsal.json
```

| Exit | JSON status | Interpretation |
| --- | --- | --- |
| 0 | `live_pass` | Both fresh jobs and limits passed. |
| 0 | `sample_pass` | Both historical samples and limits passed. |
| 1 | `blocked` | At least one release failed a check or exceeded a limit. |
| 2 | `incomplete` or diagnostic on stderr | A sample was missing or the comparison could not finish. |

For a CI job requiring fresh evidence, use `--lab`, require exit 0 and check for `live_pass`. The CLI sends live jobs only to the local full lab. The report schema is `mki.upgrade-rehearsal/1`.

Run `npm run test:rehearsal` to test the comparison and CLI offline. In the full repository, `npm run test:rehearsal-live` uses the native lab to verify that an extra log can pass the proofs yet exceed a compute limit. After a production build, `npm run test:rehearsal-ui` covers browser imports, results and live jobs. Set `OFFLINE=1` to exercise just the offline browser path. The live tests start their own server and require the worker port to be free.
