# [MKI.Launch] on Solana

The [default launchpad](https://mki-antt.network/#launch) uses devnet. Select [Mainnet](https://mki-antt.network/#launch/mainnet) explicitly to work with real SOL. Switching networks clears the active review and connected wallet. Each network has separate token profiles, creator preferences, last-launch links, explorer URLs and receipt checks. Existing devnet links keep their meaning.

## Explore mainnet launches

Open [Explore](https://mki-antt.network/#launch/mainnet/explore) without a wallet. Search by full mint address, name or ticker. Use the stage filters and sort by newest, market cap, 24-hour volume or bonding progress. Open a card to verify the receipt and view the token page. The directory refreshes every 30 seconds while visible.

The server handles GET requests to `/api/launches` through `exploreApi(request, env.MKI_HELIUS_RPC_URL)` from `src/launch/explore-api.ts`. Pages follow finalized MKI guard history and reconstruct the launch instructions. A fixed list excludes the original installation test from discovery and saved shortcuts. Its direct receipt remains available to holders. Responses include a cursor and are cached briefly. RPC failures produce an unavailable or incomplete feed.

Market cap in SOL uses the active Meteora pool price and current on-chain mint supply. USD conversions use CoinGecko or the matched DEX Screener pair. DEX Screener 24-hour volume is restricted to the original SOL pools, including the bonding curve during the transition to DAMM v2. A dash means a volume feed is missing. External pool listings do not establish launch identity.

## Original mainnet deployment

[Check deployment status](https://mki-antt.network/#launch/mainnet/deploy) directly on mki-antt.network. Publishing the website or merging this code cannot activate mainnet launches. The operator review reads finalized state, verifies the Squads configuration, checks Meteora, Metaplex and SPL Record deployment slots, and inspects the DAMM v2 migration fee configuration. Any change to the pinned state requires another review. The launch guard has a different address from the trading guard.

| Role | Public address |
| --- | --- |
| MKI deployment payer | `AWirvGYNbpP1na15RvPGfBfKY25HHyC9du27uWab1fqe` |
| Launch guard | `84te49XdKiHeodE6pPDyBd3hTDwPjvZ5GBSDfEpNuf9M` |
| Squads multisig | `2Mw5t7L3PPQui9aj3pRrZb5mCNQGmuVto5rYotS7LZc8` |
| Upgrade vault | `DBLGyG37ivGXqkFNK9usU5Joz2vedxAMCoja9xhwujxX` |

1. Connect the deployment payer in Phantom or Solflare. Check the addresses, current rent, fees and estimated total. The reviewed build uses 14 individual approvals and a 0.030 SOL deployment cap. At 2,575 lamports per rent-exempt byte including overhead and 6,000 lamports per transaction, the estimated total is 0.029029575 SOL. Rent and fees can change.
2. Review one transaction at a time. The first creates the buffer and writes 512 bytes. Twelve more write the remaining code. The last creates the program, deploys from the buffer, reuses its deposit and assigns upgrades to the vault in one atomic transaction. The browser compares finalized bytes to the release after each step. A rejected or expired transaction can be reviewed again. Check the saved signature before retrying if confirmation is uncertain.
3. If the wallet changes compute settings, the client reconstructs the message with a maximum priority fee of 60,000 lamports per step and requires a separate confirmation for any increase over the displayed fee. It permits only the recognised immutable Lighthouse balance assertion for the payer. Unknown instructions, value transfers, changed permissions, blockhash changes and excess fees stop submission. Finalized attempt fees, including failures, count against the deployment cap.
4. Wait for **Deployment verified** and open the mainnet launchpad. The launchpad verifies the program, full executable hash, embedded model digest, upgrade authority and custody before accepting a new launch. A refresh rechecks the network. The operator flow cannot purchase tokens, create a token or sign for a creator.

## Mainnet opening upgrade

The first installation finalized at slot 488012675 and the [v2 graduation upgrade](../src/launch/graduation.json) at 488209170. Both releases remain readable. New mainnet launches wait for v3. Website publication alone leaves the previous on-chain program in place.

1. Open the [upgrade review](https://mki-antt.network/#launch/mainnet/upgrade). Check the program, vault, refund address and [v3 release digest](../src/launch/opening.json). The existing MKI payer uploads the 19,208 bytes in 23 steps. Each review checks the finalized buffer and fees already paid. If a confirmation times out, check the saved signature and refresh before retrying.
2. The payer transfers the completed buffer to the vault, creates Squads vault transaction 2 and casts the first vote in one transaction.
3. Either other voting member opens the same review, checks the refund recipient and approves and executes in one transaction. The existing vault retains upgrade authority. The review checks the proposal, two-member threshold, loader resize support and signed simulation.
4. Wait for **Upgrade verified**. An incomplete upload or unexecuted proposal can leave rent committed. Every transaction requires wallet approval.

The caps across both signers are **0.055 SOL upfront** and **0.012 SOL net after execution**. At 2,575 lamports per byte and the default fee of 6,000 lamports per step, the 25 steps cost 0.052589875 SOL upfront. Execution returns an estimated 0.042922675 SOL to the original MKI payer, leaving 0.009667200 SOL in additional rent and fees. The second signer pays the final fee. Check the current quote in the review.

## Mainnet creators

Connect the wallet that will create the token. Copy the full **Contract address** on the preview before approving anything. The browser generates a fresh mint ending in `MKi` locally. Editing the form preserves it. Refreshing or leaving the page before launch can discard it. Only the public address goes in a saved draft. Each creator pays for their own metadata, launches, purchases and migrations.

**Graduate at** accepts whole amounts from 100 through 500 SOL for either fixed supply, starting at 100. The target is the reserve needed for migration. V3 adjusts the migration allocation to start at a 30 SOL market cap before any trades, to the nearest lamport. A creator buy changes the price, so the first trading candle can be higher. USD values also depend on the SOL exchange rate. Existing pools retain their original curves.

- Leave **Creator first buy** blank to create the configuration, mint and pool in one transaction without buying.
- Enter an amount to review the curve configuration first. Setup creates no mint or pool. Its rent stays on-chain even if you stop. After confirmation, review the launch and exact creator output together. The second transaction creates the mint and pool, buys into the fresh curve, closes its temporary wrapped SOL account and checks the result. A failed buy rolls back creation. A failed transaction can still incur network fees.
- If interrupted after setup, check the last transaction before retrying. With the same wallet, browser and curve settings the app can reuse the verified configuration. Recheck the full mint address. A receipt verifies the signed launch instructions and creator's token credit at launch, even if later trades changed the balance.

The token page shows the verified built-in artwork, mint, graduation progress and trading controls. Open **Token details** for rates and **On-chain record** for the signed transaction and report. External metadata remains a link. Sealed profiles are public and their rent is permanent. Mainnet profiles use `/t/` and devnet profiles use `/m/`. Reports use `#launch/mainnet/<signature>`.

**Profile upload** uses one wallet request for all remaining transactions. For multiple transactions the wallet must support `signAllTransactions`. MKI never falls back to individual prompts. The wallet controls its own review screens. Check the record deposit, base fees and maximum total before approving. MKI requests zero priority fee and permits a wallet adjustment up to 0.00006 SOL per transaction on mainnet. For ten transactions the fee ceiling is 0.00065 SOL including base fees, plus the displayed deposit.

MKI checks all signed messages, fees and any supported wallet protection before sending the first transaction. The upload runs in stages. Confirmed writes and network fees can persist if a later stage fails. Wait for finalization, reconnect the same wallet and review the identical artwork, links and text to resume. MKI checks the stored bytes before sealing and verifies the immutable record again at finalization. Reusing a completed profile requires no signature.

### Creator rewards

For new v2 launches, choose **Pre-bond** and **Post-bond** separately. Each menu offers 0.2% through 3% in steps of 0.2 percentage points. The default is 0.8% after Meteora takes 20% of the 1% swap fee in each phase. The maximum sets the trader fee to 3.75% in that phase. Each trade pays only the fee for its current phase. These are nominal rates on SOL volume. Integer rounding affects actual receipts.

| At the maximum setting on a 1 SOL buy | Trader fee | Protocol share | Remaining reward |
| --- | ---: | ---: | ---: |
| Pre-bond, creator keeps all | 0.0375 SOL | 0.0075 SOL | 0.03 SOL to creator |
| Pre-bond, 60% creator share | 0.0375 SOL | 0.0075 SOL | 0.018 SOL to creator and 0.012 SOL to partner |
| Post-bond, creator holds all liquidity | 0.0375 SOL | 0.0075 SOL | Up to 0.03 SOL to creator |

Before graduation the curve credits the creator and any designated partner separately. The creator keeps the full distributable fee by default. After graduation the original DAMM v2 pool credits the permanently locked creator position in proportion to its share of active liquidity. Additional liquidity can reduce the share. Other pools are excluded. The pre-bond partner split ends at graduation.

Connect the original creator wallet on the finalized token report. Select **Claim rewards** to review the available pre-bond balance, including after graduation. Once the token graduates, the same button checks the locked position when no pre-bond balance remains. If both stages have earnings, **Claim post-bond rewards** opens the separate pool review. Review each payout separately. Fees and any new token account deposit reduce net proceeds. The review checks the payout, token balance and lock, and refuses a transaction that references the wallet's existing wrapped SOL account. A changed amount requires a fresh review. The UI supports a single eligible locked position in the creator wallet.

A matching build and a successful simulation do not guarantee execution, market value or the safety of third-party programs. The arithmetic proofs cover the stated model only. No independent audit of this launch guard is included.

## Mainnet checks

Run the following from a full checkout. Use a current Node.js version meeting the package engine requirement and install Chromium for browser tests. Captures and unsigned simulations use public RPC. Both virtual-machine suites execute locally without a funded key.

```sh
npm ci
npm ci --prefix lab --ignore-scripts
npm run build
npm run test:launch
npm run launch:capture -- --mainnet
npm run test:launch-mainnet
npm run test:launch-graduation
npm run test:launch-opening
npm run test:launch-opening-ui
npm run test:launch-mainnet-live
npm run test:launch-mainnet-ui
npm run test:launch-upload-ui
```

The opening tests check 802 opening valuations, the required mint suffix, atomic creator purchases, rollback on either side of the exact output, wallet retries, both launch paths and receipt reconstruction. Run `node scripts/launch-build.mjs --opening --check` with the pinned tools to reproduce the v3 model and guard checks. The deployment rehearsal checks all 14 loader transactions, the final payer debit, buffer reclamation and the Squads handoff. The venue rehearsal checks the pinned mainnet binaries, sealed metadata, eight profiles, six rollback cases, fee allocation, migration, permanent lock and two-way trading on both venues. The graduation suite checks every SDK rounding entry, the Squads SDK instruction templates, 802 mainnet profile combinations, rollback, early migration rejection, trading, both fee claims, partner allocation and the permanent DAMM v2 lock. The JavaScript VM predates loader auto-resize, so its Squads test preallocates capacity locally with the original rent balance. The operator review requires the actual feature on mainnet and verifies the resulting program, deposit and refund in simulation. The live test reads release state and can simulate the next unsigned payer step. The upload rehearsal executes a ten-part profile in LiteSVM with the pinned wallet protection program, interrupts a second upload and resumes it without a second deposit. The browser tests use non-signing adapters and block broadcasts. Set MKI_LIVE=1 to test the published site.

## Devnet walkthrough

[Open the launchpad](https://mki-antt.network/#launch) or [inspect the completed test launch](https://mki-antt.network/#launch/2bxWmHikGXNuAay8FMes1L2SbJ8g9KR3mHFv5DFuGb3R1m82dk3BrPRztMKDpFjdbpCFniAozikXNntrkjNp9TTd). Anyone can open a report without a wallet. This walkthrough uses Solana devnet. Use a separate test wallet and [free test SOL](https://faucet.solana.com/).

## Try a launch

1. Enter the token name, ticker, supply, graduation target and fee split. The partner defaults to the creator. Choose 1 million or 1 billion tokens, each with six decimals, and a target of 0.01, 0.1, 1 or 10 devnet SOL.
2. In **Token profile**, add a description, HTTPS website, X handle or profile and Telegram channel or invite. All fields are optional. Drop one PNG, JPEG or WebP onto the image area or browse for one. Use up to 5 MB and 24 megapixels. Check the square preview. The browser fits the whole picture on a dark background and compresses it to WebP up to 8 KiB. You can replace or remove the artwork. To use a custom HTTPS metadata URL instead, leave the profile empty and open **Metadata & curve settings**. The external host controls that content.
3. Optionally enter the amount of devnet SOL to spend on a creator buy after launch. Leave it blank to skip. The preference is local to this tab and requires a separate approval after creation. It does not reserve a place in the order of trades. Open **Advanced checks** to try the three failing scenarios, restore the promised terms and save a draft with the specification and artwork.
4. Connect Phantom or Solflare on devnet. For a built-in profile, choose **Review upload**. Check the image, links, record deposit and network fees before signing. Only use material you can share publicly. Uploading creates a public SPL Record and permanently relinquishes its write authority. The deposit stays locked even if you abandon the launch. If interrupted, review the same profile with the same wallet to resume. A completed identical record can be reused.
5. Simulate the launch, check the accounts, amounts and specification digest, then approve the exact transaction. The browser generates temporary mint and configuration signers locally. Changed instructions, missing signatures, an expired blockhash or an unexpected debit stop submission. Recheck your receipt before retrying after a timeout.
6. Once finalized, the token page shows the profile and balances. If the creator requested a first buy and the curve is still empty, select **Review creator buy** or **Skip**. The standard **Buy** and **Sell** controls are available to the creator and other holders. Enter an amount or use 25%, 50%, 75% or Max to sell. Review the 0.5% slippage limit, minimum output and net change before each signature. Use a separate devnet wallet without an existing wrapped SOL associated account. The client refuses to close a pre-existing account.
7. To finish the curve, review the purchase of the remaining reserve. At the threshold, swaps pause until the separate migration finalizes. Check the DAMM v2 pool and initial permanent liquidity lock, then use the same token page to buy or sell there. Later external deposits can change the ratio of locked to total liquidity. Save the report JSON or copy its link.

The test launch used 0.018406925 test SOL for creation, 0.010860486 for the purchase and 0.008378600 for graduation including deposits and fees. These are historical examples. Review the simulation for your own amounts.

## What is checked

Each DBC profile has one price segment and no dynamic fee. Devnet and v1 use 1% fees in both phases. Mainnet v2 commits the two selected fee rates to the guard and verifies the migrated DAMM v2 configuration against the signed terms. Approximately 25% of the initial tokens are allocated to migration with integer rounding. The creator is the beneficiary of the permanently locked LP position. The creator percentage applies to net distributable curve fees after protocol deductions. Each swap rounds the creator share down and assigns the entire remainder to the partner. Unclaimed balances can fall after a claim.

The client checks the devnet genesis hash and the deployed guard bytes. It constructs a v0 transaction locally. Meteora creates the configuration and initializes the SPL pool. The [Rust guard](../native/launch-guard/src/lib.rs) runs last in the same transaction and checks the instruction order, account owners and identities, mint supply and authorities, fee schedule, split, price and liquidity parameters and permanent lock policy. A failed guard rolls back the creation instructions. Network fees can still apply. The separate purchase and migration use Meteora directly and are simulated and checked by the client. The guard has no custody or control over later external transactions.

The [Lean 4](../proofs/launch/Rules.lean) and [AnTT](../proofs/launch/Rules.antt) files check nine arithmetic statements each under explicit premises. These include floor rounding, conservation, the one-unit discrepancy, reserve and supply bounds, price direction under a positive step, and lock allocation. Their combined digest is embedded in the guard. The checkers run off-chain. The scope excludes equivalence to the full venue implementation, economic outcomes, and independent security review. The in-browser scenario table is an arithmetic illustration. LiteSVM runs in the native test suite. The signing screen simulates the exact transaction via devnet RPC.

## Inspect the creator flow

The [artwork demo](https://mki-antt.network/#launch/4Mt8AJ4FEPvSEaucrXYcQcv211htRAscWxF3cWUUJ8dMBtdq7vN2xz9RQD7kyEgL75sXz7yS2zGrrp6odA6MQLU7) links to its [Metaplex JSON](https://mki-antt.network/m/S1xaJEQVtEAE8AvujmDQxA-CSZuyHxLnrpH1bqB22Ig) and [image](https://mki-antt.network/m/S1xaJEQVtEAE8AvujmDQxA-CSZuyHxLnrpH1bqB22Ig.webp). The read-only metadata endpoint decodes sealed, canonical profiles from finalized devnet records. It never fetches a creator's website. Devnet data can be reset. There is no guarantee that other wallets display every social field.

The [trading demo](https://mki-antt.network/#launch/2nBGd3onjZKKHLJSXTeEJHpszqb1dukMKJ5jCLhxTKc7x5XU8xTzcxjp6KoM48WmH9peGg1H4MKS65P78sTjuK7c) includes public receipts for a 0.002 SOL creator purchase, a second buy, a partial sale, a reserve fill, graduation, and a buy and sale on DAMM v2. The [transaction list](../src/launch/examples.json) records the signatures and slots. The separate profile upload and subsequent trades are outside the creation guard's proof scope.

## Public evidence

| Finalized step | Slot | Evidence |
| --- | ---: | --- |
| Guard deployment | 538436484 | [Program](https://explorer.solana.com/address/7K9MFMsKpSSoad5UQZ5TbAGLr9n8KWrPFSCRdaGxhtzf?cluster=devnet) |
| MKITEST issuance | 538436534 | [Launch](https://explorer.solana.com/tx/2bxWmHikGXNuAay8FMes1L2SbJ8g9KR3mHFv5DFuGb3R1m82dk3BrPRztMKDpFjdbpCFniAozikXNntrkjNp9TTd?cluster=devnet) |
| Purchase to fill 0.01 SOL | 538436584 | [Swap](https://explorer.solana.com/tx/5bs9iV48MvToibFhs3Ti6sF4cMC537EnRDGzXFvRhpQS4tooq9awoqPNtJYE3kLxLkpwETra1PTRvE32Lz4xH36M?cluster=devnet) |
| DAMM v2 graduation | 538436625 | [Migration](https://explorer.solana.com/tx/4dKgS5jxU1YLEEDZb9NEStwATe7QQijCKiDgpGQSYWxYoopWzkjtPMnJm3L5k9vMVfSs69Kddrg1C2cTDXvt3JC5?cluster=devnet) |

The [fixture](../src/launch/flight.json) stores only public identifiers. The test swap accrued 16,161 creator lamports and 64,648 partner lamports. The [position](https://explorer.solana.com/address/9yp34YC87GQaQPsobv3k4R8KT83n5fW2yP1dKtS7nYYL?cluster=devnet) held all initial liquidity in a permanent lock. Devnet history may be pruned or reset. A missing transaction is reported as unavailable.

## Reproduce the devnet checks

Use Node 22.18 or newer. Install Chromium for Playwright or set CHROMIUM_PATH to the browser executable. The web test uses simulated wallet adapters and never submits a transaction.

```sh
npm ci
npm run build
npm run test:launch
npm run test:launch-devnet -- --simulate
npm run test:launch-ui
npm run test:launch-market-ui
npm run test:launch-trades
npm run test:launch-trades -- --live
```

The devnet test reads the four finalized transactions, the deployed guard, mint, curve, pool and LP position. The optional simulations submit no signatures. They exercise eight profiles, one invalid supply configuration rejected by Meteora and three changes rejected by the MKI guard.

The market browser test uses the public demonstration wallet address and an adapter that cannot sign. It checks image selection, drag and drop, URL validation, creator intent, responsive layouts, transaction review and rejection of modified instructions. The trades audit validates the finalized receipts and compares the metadata and artwork with the on-chain record. Pass --live to fetch the hosted files.

For native testing, point LEAN_SYSROOT at Lean 4.36.0, ANTT at the AnTT checkout built at 3237c14 with target/release/antt, and SBF_TOOLS at the extracted Anza platform-tools v1.59 directory. The build runs both checkers and compares two clean builds. Check the resulting [manifest](../src/launch/build.json) before using a locally compiled program. Capture fetches current devnet programs and accounts into the ignored .build directory. If an upstream program hash changes, inspect the change before updating the fixture.

```sh
npm ci --prefix lab --ignore-scripts
npm run launch:build
npm run launch:capture
npm run test:launch-native
```

For the whole-SOL release run `node scripts/launch-build.mjs --graduation --check` to check the [Lean](../proofs/launch/Graduation.lean) and [AnTT](../proofs/launch/Graduation.antt) models, their negative controls, the SDK table and the v2 manifest. Omit `--check` to rebuild v2 twice and compare the executables. The v2 guard uses the first two instruction bytes for the target and supply index. The third byte remains the creator percentage of net pre-bond fees. Bytes four through seven hold two little-endian 16-bit trader fees in basis points, curve first. The guard bounds the curve fee to 25–375 bps and the graduated fee to 10–375 bps and verifies both against the exact DBC configuration. The launch packet still fits full-length metadata. The build maps local Cargo registry paths to the original release prefix to keep dependency paths deterministic.

The original native suite checks negative proof controls and runs all eight templates, six creation rollback cases, a purchase and a migration in LiteSVM. No test requires a real wallet key.
