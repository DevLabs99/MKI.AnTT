# Native tools

Use an isolated x86-64 Linux workspace with a C/C++ build toolchain, git, JDK 21, curl, Python 3, rustup, cargo and elan on PATH. Reserve at least 25 GB free space and preferably 16 GB or more memory. The two versions of Lean each need several GB. Source builds can take considerable time. Only the JS app and MCP client need Node 22.18 or newer.

## Install the optional toolchain

Review the pinned checkouts in [the setup script](../scripts/native-setup.sh). Run from the root of the extracted kit. Never put wallet material in the checkout.

```sh
scripts/native-setup.sh
source .tools/env
scripts/mki lean proofs/Fee.lean
scripts/mki antt proofs/Fee.antt
scripts/mki translate proofs/Fee.lean feeConserved
scripts/mki compile proofs/programs/Noop.lean Examples.Noop.entrypoint
scripts/mki compile proofs/programs/Counter.lean Examples.Counter.entrypoint
scripts/mki serve
```

The worker listens on 127.0.0.1 port 41917. Its default web origin is http://127.0.0.1:5173. Paste the one-time session code from the terminal into Prover → Local worker. It is kept in memory for the current view. Stop the worker with Ctrl+C to revoke the code. To allow one specific HTTPS preview, use the exact origin that the Prover panel reports as MKI_ORIGIN. Some browsers block a web preview from reaching loopback, especially inside an embedded editor. Open the local app directly in that case.

By default the worker accepts only the shipped files. A revised Lean or AnTT source can be checked on disk with the CLI. In an isolated environment with a local copy of the UI, you can use `scripts/mki serve --trusted-local-source`. This allows arbitrary code execution under your account. Lean can run commands and access files. Use only your own trusted code, without secrets or wallet extensions. Do not proxy the worker to a network. There is no sandbox.

## Regenerate the records

```sh
source .tools/env
node scripts/registry.mjs
node tests/tools.mjs
node tests/interfaces.mjs
node tests/worker.mjs
```

The generator replaces the JSON registry after all listed jobs pass. If any fail it exits with an error, leaving the last complete build on disk. The browser compares the exact UTF-8 source and selected name with a recorded build. A matching digest establishes identity with this copy of the registry. The JSON is unsigned and must come from a trusted checkout. Rerun a native checker to obtain independent confirmation.

Lean 4.36 checks the hand-written sources. The pinned translator uses Lean 4.35 to dump the declaration, runs the upstream translator with its overrides and rechecks translated declarations through AnTT and antt-core. Inspect the output for translated statements and axioms. Each hand-written AnTT file is independently checked using the natural number extension. This does not establish general equivalence between the two type theories or a refinement theorem for the executable.

`scripts/bridge.sh proofs/Fee.lean feeConserved .build/translated` retains the translated statement artifacts. Use a new output directory when changing the declaration.

## Rattler and discovery

`scripts/rattler.sh` installs the pinned Rattler framework locally with cargo, separately from the browser compiler.

```sh
export PATH="$PWD/.tools/bin:$PATH"
rattle new lab-counter --template counter
cd lab-counter
rattle test
rattle client
rattle idl --format anchor
```

Framework builds can create local program keypairs. Do not commit or share them. This kit has no automatic deploy step.

`scripts/discovery.sh fetch` prepares the separate upstream experimental Rattle client. Read the pinned checkout's build instructions and bootstrap the client before calling `scripts/discovery.sh devnet`. Its discovery handshake exposes the node's network address to devnet entrypoints. The M0 client discovers peers and the shred version. Replay, voting and running a production validator are outside this build.

## Inspect a file offline

Use `scripts/mki inspect example.so` for the ELF64 header, executable segment size and SHA-256. Supply a second file to compare against deployed bytes after removing the upgradeable loader's program-data header. Only trailing zero padding is accepted. This check reports file structure and byte identity. Solana's validator still decides whether a program loads.

Run `node tests/inspect.mjs` for a local regression with matching, truncated, padded and modified binaries.

## Certificates

The compiled Lean examples are rebuilt with the pinned lean-svm compiler in certified mode. The worker runs a second check against the emitted file using the compiler's frame-layout replay option. The .cert download contains the binary LSVMART artifact. It is paired with the .so and a SHA-256 digest in the JSON record. This certificate depends on the toolchain, trusted base and stated model. It supplies no evidence about different programs or unrelated deployment state.
