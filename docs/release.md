# Deployment and service guide

## 0.4 · Devnet

The compiler and project workspace use the same Deploy panel. The only write endpoint is the Solana devnet RPC. Use a disposable wallet on devnet with test SOL. Never enter a seed phrase in this app.

1. Compile hello.rt. Choose **Deploy**, connect Phantom or Solflare and choose **Deploy new**. Extra space reserves room for a later upgrade. The funding estimate includes temporary buffer rent and the base fee estimate.
2. Review the address and SHA-256 digest before opening the wallet. The wallet pays fees and receives upgrade authority. A temporary key signs the buffer creation and a second signs the new program account. These keys live in memory.
3. Wait for the byte comparison. The client checks the loader, executable flag, ProgramData derivation, authority, compiled bytes and all trailing zeroes. The receipt records confirmed transaction signatures, an observed slot and SHA-256 over the full padded region. A snapshot can become stale after an upgrade.
4. Choose **Invoke** with empty data and accounts for hello.rt. For other programs enter hex bytes and one ordered account per line. Use r for read-only and w for writable. Only the connected fee payer can sign. Include it explicitly as payer ws if required. Inspect every writable account and transaction.
5. Edit the log text, compile again and choose **Upgrade**. Paste the original program ID. Re-enter the address to confirm. The new binary must fit the original capacity. A successful upgrade repeats the byte comparison.
6. To hand control to another wallet, select **Transfer authority**. Confirm the receiving address twice and verify it in the wallet. Only signable, on-curve addresses are accepted. Transferring control to the wrong address can permanently lock a program. The previous authority cannot reverse the transfer by itself.

### Recovering after interruption

Reopen the same build with the same wallet in the same browser. **Transaction history** links to each signature. **Refresh signatures** reconciles unknown results before another attempt. Avoid resubmitting an invocation while its outcome is unknown. The client waits for a confirmed result or a finalized block height beyond the validity window.

Choose **Resume upload** to check the buffer owner, authority and size, then repair missing or mismatching byte ranges. Resuming a new deployment uses a fresh program address because the previous temporary signing key was never stored. Resuming an upgrade keeps the target. **Close buffer** returns its rent to the payer after address confirmation. Closing an upload discards the staged bytes. The workbench has no program destruction or permanent authority revocation button.

## 0.5 · Directory, HTTP tools and SDK

Run Node 24 with npm. For a local checkout use the following commands from the repository root. The two role codes can be provided by a secret manager. The example creates new codes for a local session. Keep the terminal private.

~~~sh
npm ci
npm run lab:prepare
export MKI_SUBMIT_CODE="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
export MKI_DIRECTORY_CODE="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
npm run lab
~~~

Run npm run dev in another terminal. The workbench on localhost or 127.0.0.1 uses http://127.0.0.1:41919 for directory and analytics requests. Hosted builds use the staging origin in the SDK. Local reads accept CLI clients and the configured browser origins. The optional Java team catalogue uses a separate database and port. For VM checks and paired proof setup, see [the lab guide](lab.md).

### Operator settings

| Variable | Purpose |
| --- | --- |
| MKI_DATA_DIR | SQLite directory, normally ~/.mki-antt locally and /opt/mki/community on the staging volume. Back up the database with SQLite-aware tooling. Run a single writer service. |
| MKI_PUBLIC_READS | Set to 1 on a hosted service to enable public REST reads and stateless MCP. Hosted reads require the directory moderator code by default. Local reads are enabled unless set to 0. |
| MKI_SUBMIT_CODE | Submission bearer credential, minimum 32 characters. |
| MKI_DIRECTORY_CODE | Separate moderator credential for pending entries and decisions. |
| MKI_ORIGINS | Comma-separated trusted browser origins. Required for browser calls to private routes and MCP. |
| MKI_ACCESS_CODE | Existing private VM and proof credential. Independent of directory roles. |

Use distinct, randomly generated credentials. Omitted role credentials disable those routes. The public API accepts no executable input. A hosted service requires HTTPS, ingress request limits, an origin allowlist, a persistent filesystem and a trusted ingress supplying the real client address. The built-in limiter allows 100 reads and 20 directory administration or submission calls per minute per client. These limits are per process.

### Directory lifecycle

In Archive, open **Community directory**. Submissions contain only a name, description, cluster and program address. The service checks that the deployed program uses loader-v3 and stores a deployment snapshot with the submission. A second operator can inspect the pending queue with the moderator code. Approval re-reads the deployment. Changes in authority, bytes or deployment slot require a new submission. Approved entries can be withdrawn.

The four bundled examples are reference entries. They support a live inspection from the directory. For source matching, use the original devnet shelf. Moderation and byte matching give no assurance of safety, provenance or ownership. Treat project text as untrusted.

### REST and MCP

The API exposes GET /v1/openapi.json and GET /v1/about for discovery. Cluster values are devnet (default) and mainnet. Project search covers both clusters by default.

| Read path | MCP tool | Inputs |
| --- | --- | --- |
| /v1/projects | search_projects | q, cluster, offset, limit |
| /v1/project | get_project | id |
| /v1/program | inspect_program | address, cluster |
| /v1/activity | get_program_activity | address, cluster |
| /v1/network | get_cluster_status | cluster |
| /v1/validators | get_validators | q, status, limit, cluster |
| /v1/clients | get_client_mix | cluster |
| /v1/blocks | get_recent_blocks | cluster |
| /v1/about | about | None |

RPC snapshots are cached for 15–60 seconds. Program SHA-256 includes padding. Performance comes from the latest twelve available RPC samples. Vote lag is measured against a sampled confirmed slot. Top-ten concentration is by vote account and may include multiple votes controlled by one entity. Peer versions are self-reported and counted by node. Activity lists signatures mentioning an address, including failed transactions.

The separate POST /v1/submit, GET /v1/pending and POST /v1/moderate routes require role-specific bearer codes. The private /v1/check payload retains the 0.3.0 wire format for compatibility. Neither interface is available through hosted MCP.

~~~sh
claude mcp add --transport http mki http://127.0.0.1:41919/mcp
codex mcp add mki --url http://127.0.0.1:41919/mcp
~~~

Use the HTTP address shown under Agents for a configured remote service. The [stdio server](agents.md) keeps its 23 local tools, including compilation and proof checks.

### TypeScript

Download mki-sdk.ts under Agents or import src/mki-sdk.ts. The client uses fetch and has no runtime dependencies. Keep role credentials in server-side secrets or supply them interactively. No key is required for enabled public reads.

~~~ts
import { createMki } from './src/mki-sdk.ts'
const mki = createMki({ base: 'http://127.0.0.1:41919' })
const { items } = await mki.projects({ q: 'counter', cluster: 'devnet' })
if (items[0]) console.log(await mki.program(items[0].address))
console.log(await mki.validators({ status: 'delinquent', limit: 5 }))
~~~

### Verification

| Command | Coverage |
| --- | --- |
| npm run test:deploy | Signed loader instructions in LiteSVM, wallet changes, interruption, mismatched bytes and recovery |
| npm run test:community | Temporary SQLite, moderation, access control, RPC fixtures, MCP validation and throttling |
| npm run build then npm run test:flows | Chromium with injected test wallets and LiteSVM, directory, program inspection, responsive analytics and SDK download |
| npm run test:http | Official MCP client calls all nine tools and compares SDK responses using read-only public Solana RPCs |
| npm run test:clients | Installed Claude Code and Codex CLIs in temporary profiles, no model requests |

The last two tests start an isolated local HTTP server by default. Set TEST_ENDPOINT to a configured service origin for read-only remote integration tests. Wallet adapter tests use ephemeral keys. They do not exercise the browser extension approval screens or submit public transactions.

### Disposable devnet run

Run `node tests/lifecycle.mjs` for the in-memory rehearsal. Only `MKI_LIVE_DEVNET=1 node tests/lifecycle.mjs` sends public devnet transactions. This command prints a new disposable public address and estimates the minimum balance. Request free test SOL for that address from the [Solana faucet](https://faucet.solana.com/) while the command is running. Never send mainnet funds. The live test waits up to 30 minutes and never loads an existing wallet.

The test deploys a small program, checks its output, upgrades it, rechecks the new output, transfers authority, tests the former authority and attempts to close the temporary ProgramData account. The two keypairs exist only in memory. Any remaining test SOL is inaccessible after exit. A stopped process may leave open accounts. Inspect the printed devnet signatures if the run is interrupted.

The browser and live test share a paced RPC connection. A rate-limited request waits for the server's Retry-After period or uses bounded exponential backoff. The same serialized request is retried. An ambiguous transport error leaves the transaction in the journal for reconciliation.
