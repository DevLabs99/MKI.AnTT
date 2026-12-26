# Verified Release · 1.0.0

In Compiler, open **Verified Release**. Select **Try faulty counter** and **Check release**. Both proof checkers accept the conditional theorem. Its premise requires the program to add the requested amount. From zero, the changed implementation writes 2 after requests for 5 and 7. Upgrading after the first increment gives 6. The reference reaches 12 in both runs. Both comparisons block this candidate. Reset the example to see a passing control.

Recorded examples recompile in the browser and validate saved observations. Editing either source or the statement requires a fresh run. **Export plan** saves both source texts, program family, invariant and budgets. **Export report** includes the same inputs, both executable files, tool and source identities, generated proofs, account data and costs. Keep private plans and reports out of public repositories.

## Run locally

Use Linux x86-64, Node 24, a C compiler, Cargo with rustup, curl, tar and zstd. Work from the repository root or the extracted developer kit. Use a clean environment without wallet files or production credentials. The installer downloads the pinned Lean archive and Rattle source archive, checks both hashes and builds AnTT with a pinned nightly Rust toolchain. This can take several minutes.

```sh
npm ci --ignore-scripts
npm ci --prefix lab --ignore-scripts
bash scripts/verified-tools.sh .tools/verified
export LEAN_SYSROOT="$PWD/.tools/verified/lean"
export ANTT="$PWD/.tools/verified/antt"
npm run test:verified
npm run test:verified-native
npm run verified -- --plan release/counter.json --out report.json
npm run verified -- --plan release/counter.json --verify report.json
```

The setup script expects an empty directory. Reuse the exports on later runs. The CLI runs offline after installation. It returns 0 on a pass, 1 for a blocked candidate, and 2 for incomplete checks or invalid input. Output files are created exclusively. Use a fresh path for each run. A failing or missing step must stop a release.

For a browser pairing, run `npm run verified:serve`. Choose **Local runner**, enter the session code and click **Run locally**. The runner only listens on 127.0.0.1 port 41920. It accepts one job at a time from the production origin or the listed local development origins. It receives the whole plan and starts a bounded subprocess. Stop the runner to invalidate the code. If browser policy blocks loopback, use the export and CLI flow instead.

## Review a program

The checked-in counter plan changes the creation log and adds a second theorem. Edit the two single-file Rattle 0.4.0 programs in the browser, then export the plan for CI. Each must implement the selected instruction and account layout. The bundled library is fixed. New layouts need new clients, expected transactions, state decoders and an observation mapping before they can qualify.

| Family | Switch programs immediately before | Example state |
| --- | --- | --- |
| Counter | Increment by 7 | Count and authority after adding 5 |
| Vault | One second early | Unlock time, owner and funded balance |
| Escrow | Reject redirected payment | Locked tokens and recipients |
| AMM | One unit above quote | Seeded reserves |
| Multisig | Below quorum | Funded vault and pending proposal |

Each side compiles twice in fresh WASM instances. Source manifests, compiler digest and executable bytes must agree across repeated builds of the same input. The baseline and candidate can differ. Each runs a clean LiteSVM suite. Two additional instances run identical baseline setup transactions using deterministic fixture keys. At the checkpoint one reloads the baseline and the other loads the candidate at the same program address. The runner compares the starting snapshots and ordered instruction data, signer and writable flags, execution outcomes, serialized lengths and resulting state. It records the addresses, owners, flags, lamports, lengths and complete data of observed writable and signing accounts, including closures. Internal authorities are covered by comparing those bytes. This deliberately rejects layout migrations or intentional state changes until a separate policy models them.

Budgets are integers. **Extra CU** limits positive growth per transaction on both paths. **CU ceiling** caps each transaction on both sides. **Extra executable bytes** limits binary growth. A saving in one instruction cannot mask a regression elsewhere.

The original model always runs. A custom statement adds a second model over the observed natural-number fields, with up to four premises followed by a conclusion beginning with `=>`. For example, the counter also supports

```text
prior + delta = current
=> delta <= current
```

Lean 4 and AnTT check the generated statements off-chain. The checker then evaluates every premise and conclusion on each observed state. Formal results are conditional on the model. Sampling cannot establish that all bytecode paths implement that model.

## Reproduce evidence

An unsigned report can be edited by its author. Its checksum detects accidental corruption. Import rebuilds the supplied sources, compares executable bytes and checks internal consistency. Imported evidence stays labelled untrusted. A reviewer should get the expected plan and toolchain independently and run the CLI with both `--plan` and `--verify`. It rebuilds from source and reruns both native checkers and all VM paths, comparing the evidence except for timestamps, elapsed times and diagnostic text. Saved binaries are never executed by the verifier. The review checks the selected toolchain and trusted local installation, without attesting the machine that produced the original report.

## Automation and remaining review

The Verified Release workflow runs on pull requests and pushes to main. It checks the bundled records, browser and negative controls, runs each release/*.json plan, repeats each verification and retains passing reports for 14 days. Only commit inputs suitable for that repository's audience. Configure the workflow as a required check in repository rules if enforcement before merging is needed. The scheduled production smoke test compares the public kit with main and exercises both release outcomes every six hours. Review failures in Actions. Neither workflow signs or submits a transaction.

Before relying on these checks for valuable deployments, have an independent reviewer reproduce the toolchain and plans, review the account coverage and economic assumptions, check deployment authority and upgrade paths, and document findings and remediation against a commit. Independent review is outstanding.

## Separate experiment

`npm run research:guards` measures seven local payout scenarios. It reports wire size and compute costs for compiled sBPF guards on recipient identity and rounding. No proof checker runs inside the program. This experiment makes no deployment and has no bearing on whether the release gate passes a custom plan.
