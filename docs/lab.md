# Transaction lab and paired proofs

Version 0.3.0 includes the multi-file editor and LiteSVM integration from 0.2.

## Run it locally

Use Node 24, npm, and an x86-64 Linux machine with a C compiler. Install the frontend and the separate VM dependencies from the root of the private source checkout.

```sh
npm ci
npm run lab:prepare
npm run dev
```

In another terminal, install the [native tools](native.md) once for both proof languages. With the resulting environment loaded, start the lab.

```sh
source .tools/env
npm run lab
```

The VM can run before the proof tools are installed. Select Local and choose Simulate. The server binds to 127.0.0.1 on port 41919. Open the UI on port 5173. Port 41917 belongs to the separate Java worker for local proof-library jobs. The downloadable public tools kit has a smaller scope than the private checkout.

## Run a complete check

1. Open Compiler and choose rattler_escrow.rt.
2. Compile, open Test & prove, choose the worker and click Run suite.
3. Read the simulated and executed compute units, each result, logs, account checks and the concrete witness.
4. Open the two checker outputs to inspect the exact statements. Save the JSON report.
5. Change the proof premise to `paid = 0` and the conclusion to `=> paid = 0`. Run again. Both proof checkers can accept the implication. The witness fails because the maker received 300, so the combined result fails too.

The staging address has a strict origin list and requires its project-specific access code. The operator can copy MKI_ACCESS_CODE from the service's Variables panel. Enter it in the staging field. This value stays in page memory and is excluded from saved reports, the repository and the build. The server receives the selected binary, fixture, model, proof terms and input digest for a run. The complete GitHub project and wallet material stay out of the request. The server has no RPC transaction submission or wallet access.

| Suite | Actual VM checks | Arithmetic claim checked in both languages |
| --- | --- | --- |
| Counter | Initialize, increment twice, reject a stranger and reject overflow | A sum of natural numbers cannot reduce the old count |
| Vault | Deposit, check the time boundary, reject a different owner and a rent violation | With enough funds for the payout and rent, the remainder covers rent |
| Escrow | Lock A, reject a redirected payment, settle both assets, close the vault and reject repeat settlement | The initial B balance equals the remainder plus the agreed payment |
| AMM | Check slippage, integer quote, balances and reserve product | The user's final balance covers the old balance plus the minimum |
| Multisig | Require a second owner and reject repeat execution | One new approval meets a threshold that was one away |

## Project files

The starter links two modules. Edit the helper, select the entry point and rebuild. The active workspace is stored in IndexedDB on the current origin. Export ZIP before replacing it. Public repository imports resolve a branch, tag or commit to an immutable revision. All 1,200 or fewer regular files are fetched and their Git blob IDs checked before replacing the workspace. Imports are bounded to 8 MiB per file and 24 MiB total. A ZIP from a private checkout can be imported without credentials. Git history, submodules, symlinks and external LFS objects are outside the snapshot. The browser preserves binary file bytes. Edit UTF-8 files of at most 512 KiB. The compiler accepts 131,072 characters at the entry point and up to 4 MiB of project Rattle modules. Interface generation has a 1 MiB input limit.

## Custom transactions

Define 0–12 program-owned or system accounts and up to 12 instructions. The VM creates new in-memory keys. Account 0 is the payer. Each allocated fixture account begins with one simulated SOL. The example below targets counter.rt. Data is hexadecimal. The optional after map uses account indexes and checks the resulting bytes.

```json
{
  "accounts": [{ "owner": "program", "data": "0000000000000000" }],
  "instructions": [
    {
      "keys": [{ "index": 1, "writable": true, "signer": false }],
      "data": "",
      "expect": "success",
      "after": { "1": "0100000000000000" }
    }
  ]
}
```

## Custom statements

Prover → Custom proof accepts up to four premises followed by one conclusion marked with =>. Each clause compares two sums with = or <= over natural numbers. Use up to 12 lowercase variable names and natural literals up to nine digits. Both proof sources are generated from the same parsed clauses. Each checker receives only supported syntax. The UI offers exact proof terms for individual premises and small bounded tactic choices. Use the local CLI for unrestricted source you have reviewed.

```text
spent + fill <= cap
=> spent <= cap
```

A model-only pass means both tools accepted the generated implication. In a fixed suite the VM supplies actual values. Every premise and the conclusion must also hold for that sample, independently of the instruction and state assertions. Changing a project file, compiler, fixture, suite, term or statement clears the affected report. The report includes the compiler digest, per-input hashes, binary digest, observations, proof sources, checker output and the scope of the result. Generic custom simulations have no automatic model mapping. The reports are unsigned. They establish neither correctness for every possible input nor equivalence to deployed bytecode.

## Operator checks

```sh
npm run build
npm test
npm run test:workspace
npm run test:lab
npm run test:api
npx playwright install chromium
npm run test:release
```

Set TEST_GITHUB=1 for a live 186-file repository test. Set TEST_ENDPOINT to the approved staging origin and inject MKI_ACCESS_CODE from your secret manager to run the service tests remotely. Keep secrets out of shell history and logs. Use local mode for routine development.

The staging app runs as a non-root user. It accepts JSON only, checks the origin and bearer code, limits concurrent requests and starts a new process for each job. The Linux guard denies new sockets, sets CPU, file and descriptor limits and prevents privilege gain. Native checkers get their own temporary directories with a reduced environment. The server checks only the small proof language above. This is process-level isolation, without a separate VM for each job. Review the sandbox and third-party components before allowing untrusted public traffic.
