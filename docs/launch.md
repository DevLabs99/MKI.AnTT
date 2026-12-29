# [MKI.Launch] on Solana devnet

[Open the launchpad](https://mki-antt.network/#launch) or [inspect the completed test launch](https://mki-antt.network/#launch/2bxWmHikGXNuAay8FMes1L2SbJ8g9KR3mHFv5DFuGb3R1m82dk3BrPRztMKDpFjdbpCFniAozikXNntrkjNp9TTd). Anyone can open a report without a wallet. This version uses only Solana devnet. Use a separate test wallet and [free test SOL](https://faucet.solana.com/).

## Try a launch

1. Set a name, ticker and fee split. The partner address defaults to the creator. An optional HTTPS metadata URL is public and its contents can change. The client does not upload or host metadata.
2. Choose a fixed supply of 1 million or 1 billion SPL tokens with six decimals. Choose 0.01, 0.1, 1 or 10 test SOL as the graduation reserve. The reserve is separate from account deposits and network fees.
3. Try shifting one lamport, graduating one lamport early and unlocking 1% of the LP. Each local example must block launch. Reset to the published terms. Save the specification to keep the draft and four scenarios.
4. Select devnet in Phantom or Solflare and connect. Simulate the launch, review the recipient, addresses, amounts and specification digest, then approve the exact transaction. The browser generates temporary mint and configuration signers locally. The test wallet signs as payer. A changed transaction, missing signature, expired blockhash or changed debit stops submission. Recheck the saved signature before retrying after a timeout.
5. When finalized, check the report. To exercise the full flow on a fresh curve, review the separate purchase to fill the remaining reserve. Use a test wallet without an existing wrapped SOL associated account. Check the maximum SOL input, minimum token output and 0.5% slippage tolerance before signing.
6. After the threshold is reached, review and sign the separate DAMM v2 migration. The report reads the resulting pool and compares permanently locked liquidity with total liquidity. Later external deposits can change the ratio. Save the report JSON or copy its public link.

The test launch used 0.018406925 test SOL for creation, 0.010860486 for the purchase and 0.008378600 for graduation including deposits and fees. These are historical examples. Review the simulation for your own amounts.

## What is checked

The DBC profile has one price segment, a fixed 1% trading fee, no dynamic fee and a DAMM v2 migration with a 1% pool fee. Approximately 25% of the initial tokens are allocated to migration with integer rounding. The creator is the beneficiary of the permanently locked LP position. The creator percentage applies to net distributable curve fees after protocol deductions. Each swap rounds the creator share down and assigns the entire remainder to the partner. Unclaimed balances can fall after a claim.

The client checks the devnet genesis hash and the deployed guard bytes. It constructs a v0 transaction locally. Meteora creates the configuration and initializes the SPL pool. The [Rust guard](../native/launch-guard/src/lib.rs) runs last in the same transaction and checks the instruction order, account owners and identities, mint supply and authorities, fee schedule, split, price and liquidity parameters and permanent lock policy. A failed guard rolls back the creation instructions. Network fees can still apply. The separate purchase and migration use Meteora directly and are simulated and checked by the client. The guard has no custody or control over later external transactions.

The [Lean 4](../proofs/launch/Rules.lean) and [AnTT](../proofs/launch/Rules.antt) files check nine arithmetic statements each under explicit premises. These include floor rounding, conservation, the one-unit discrepancy, reserve and supply bounds, price direction under a positive step, and lock allocation. Their combined digest is embedded in the guard. The checkers run off-chain. The scope excludes equivalence to the full venue implementation, economic outcomes, and independent security review. The in-browser scenario table is an arithmetic illustration. LiteSVM runs in the native test suite. The signing screen simulates the exact transaction via devnet RPC.

## Public evidence

| Finalized step | Slot | Evidence |
| --- | ---: | --- |
| Guard deployment | 538436484 | [Program](https://explorer.solana.com/address/7K9MFMsKpSSoad5UQZ5TbAGLr9n8KWrPFSCRdaGxhtzf?cluster=devnet) |
| MKITEST issuance | 538436534 | [Launch](https://explorer.solana.com/tx/2bxWmHikGXNuAay8FMes1L2SbJ8g9KR3mHFv5DFuGb3R1m82dk3BrPRztMKDpFjdbpCFniAozikXNntrkjNp9TTd?cluster=devnet) |
| Purchase to fill 0.01 SOL | 538436584 | [Swap](https://explorer.solana.com/tx/5bs9iV48MvToibFhs3Ti6sF4cMC537EnRDGzXFvRhpQS4tooq9awoqPNtJYE3kLxLkpwETra1PTRvE32Lz4xH36M?cluster=devnet) |
| DAMM v2 graduation | 538436625 | [Migration](https://explorer.solana.com/tx/4dKgS5jxU1YLEEDZb9NEStwATe7QQijCKiDgpGQSYWxYoopWzkjtPMnJm3L5k9vMVfSs69Kddrg1C2cTDXvt3JC5?cluster=devnet) |

The [fixture](../src/launch/flight.json) stores only public identifiers. The test swap accrued 16,161 creator lamports and 64,648 partner lamports. The [position](https://explorer.solana.com/address/9yp34YC87GQaQPsobv3k4R8KT83n5fW2yP1dKtS7nYYL?cluster=devnet) held all initial liquidity in a permanent lock. Devnet history may be pruned or reset. A missing transaction is reported as unavailable.

## Reproduce the checks

Use Node 22.18 or newer. Install Chromium for Playwright or set CHROMIUM_PATH to the browser executable. The web test uses simulated wallet adapters and never submits a transaction.

```sh
npm ci
npm run build
npm run test:launch
npm run test:launch-devnet -- --simulate
npm run test:launch-ui
```

The devnet test reads the four finalized transactions, the deployed guard, mint, curve, pool and LP position. The optional simulations submit no signatures. They exercise eight profiles, one invalid supply configuration rejected by Meteora and three changes rejected by the MKI guard.

For native testing, point LEAN_SYSROOT at Lean 4.36.0, ANTT at the AnTT checkout built at 3237c14 with target/release/antt, and SBF_TOOLS at the extracted Anza platform-tools v1.59 directory. The build runs both checkers and compares two clean builds. Check the resulting [manifest](../src/launch/build.json) before using a locally compiled program. Capture fetches current devnet programs and accounts into the ignored .build directory. If an upstream program hash changes, inspect the change before updating the fixture.

```sh
npm ci --prefix lab --ignore-scripts
npm run launch:build
npm run launch:capture
npm run test:launch-native
```

The native suite checks negative proof controls and runs all eight templates, six creation rollback cases, a purchase and a migration in LiteSVM. No test requires a real wallet key.
