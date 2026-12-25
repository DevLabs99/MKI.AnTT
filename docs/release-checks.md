# Release checks · 0.7.0

Open **Compiler → Release checks** or use `#compiler?view=release`. Switch the bundled counter from **Original counter** to **Always add 1**. This changes a temporary copy of one instruction. It leaves your editor and project files alone.

| What the lab observes | Original counter | Always add 1 |
| --- | --- | --- |
| Counter after adding 5 | 5 | 1 |
| Requested increment | 7 | 7 |
| Counter after the second transaction | 12 | 2 |
| Premise that the full increment was applied | 5 + 7 = 12 holds | 1 + 7 = 2 fails |
| Conclusion that the count did not decrease | Holds | Holds |
| Lean 4 and AnTT on the conditional theorem | Both pass | Both pass |
| LiteSVM and the observed premise | Both pass | Both fail |

A theorem can be correct even when a program violates its assumptions. Open the transaction list to see the failed sum check and the overflow transaction that unexpectedly succeeded. A suite covers those concrete cases. It cannot establish equivalence of an executable to the model across every input.

## Check your own build

1. Compile an example or choose **Project files** and build a project. Select **Check release** in the result tabs. Each pass uses a new WebAssembly compiler instance. The browser compares the executable byte by byte, the compiler digest, entry point, compiler version and all supplied Rattle modules, including unused modules. The two runs use the same toolchain.
2. Download a build lock. Keep it with the reviewed source revision. Under **Compare local files**, choose that lock, an executable, or both. A changed comment may change a source digest without changing the executable. A shorter executable differs at the first missing byte. Offsets start at zero.
3. Pick a compatible suite if the filename does not identify one. A **Recorded sample** comes from the bundled lab run and appears only for a matching program, compiler, inputs, output and suite. **Build only** covers the two local compilations. **Check all 18 examples** uses bundled files and records, without launching live jobs.
4. **Run live suite** sends the executable, build digests and statement to the chosen lab. Choose the full local transaction service or protected staging from an approved origin. The staging code is used for that request and excluded from downloads. Switching examples or editing a draft clears old results. Cancelling stops the browser from waiting. A submitted job may finish on the service.
5. Download the report for observed values, individual conditions, transaction outcomes and comparison results. Both JSON exports contain file paths and SHA-256 digests. They omit program source, executable contents, raw logs and credentials. The separate executable download contains the program itself. Review paths and test values before sharing.

The build lock has a checksum for detecting changes. Records and reports are unsigned. Trust depends on who supplied the reference, compiler and execution environment. The check does not sign, deploy, query a wallet, or certify an on-chain program. Use Verify separately to compare deployed bytes.

Use **Use as candidate** to carry a snapshot into [Upgrade rehearsal](rehearsal.md). To compare two revisions from CI, add `--write-so program.so` to a single successful build with `--write-lock`.

## Command line

Use Node 24 with dependencies installed using `npm ci` from the repository or extracted developer kit. The CLI uses the same compiler path, manifest format, byte comparison and model evaluator as the browser.

```sh
node scripts/release.mjs --all --reference
node scripts/release.mjs --example rattler_counter.rt --write-lock reviewed.json
node scripts/release.mjs --example rattler_counter.rt --lock reviewed.json --artifact candidate.so
node scripts/release.mjs --project ./program --entry src/lib.rt --write-lock local.json
node scripts/release.mjs --project ./program --entry src/lib.rt --lock local.json
```

Use `--version 0.1.0` only for compatible legacy inputs. The default is 0.4.0. Local projects include UTF-8 `.rt` modules, up to 1,200 files and 4 MiB total. Keep the entry point relative. Symbolic links are rejected. A new lock is written only on success and never overwrites an existing file.

### CI with fresh transactions and proofs

Start the [full lab](lab.md) in another terminal with its native tools available. The standalone proof worker only handles model proofs. The release CLI sends jobs exclusively to the loopback transaction service on port 41919 when `--lab` is supplied.

```sh
node scripts/release.mjs --all --reference --lab > results.json
node scripts/release.mjs --project ./program --entry src/lib.rt --lock local.json --lab --suite counter
```

For the full batch, five examples run live suites and thirteen receive build checks. Named suites are counter, vault, escrow, amm and multisig. A single live job needs a supported filename or an explicit suite. A reference or local file mismatch fails the command even if a live suite passes.

| Exit | Meaning |
| --- | --- |
| 0 | All requested comparisons succeeded. Inspect each row for `live_pass` or `build_only`. |
| 1 | A requested comparison or suite failed. Inspect the `blocked` row in standard output. |
| 2 | The run could not complete. Read the diagnostic on standard error and fail the job. |

For a CI job that requires live evidence, request `--lab` and require `live_pass` for every covered target. Build checks alone do not establish transaction or proof success. The CLI does not enable any hosted workflow.

In the full checkout, use `npm run test:replay` for local checks. Run `npm run build` and `npm run test:replay-ui` with Chromium and the native tools to exercise the UI. To regenerate records after reviewing the pinned tools and fixtures, maintainers can run `npm run release:record` in the full checkout, inspect the changes and rebuild the kit with `npm run kit`.
