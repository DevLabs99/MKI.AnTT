# Local MCP server

Install dependencies from the root with `npm ci`. Use Node 22.18+ and configure a stdio server. For a standalone tools kit without the app manifest, use the included manifest and lockfile. Replace the absolute path below with the extracted folder. Keep credentials out of the configuration.

```json
{
  "mcpServers": {
    "mki-antt": {
      "command": "node",
      "args": ["/absolute/path/to/MKI-AnTT/agents/mki.mts"]
    }
  }
}
```

```sh
claude mcp add --transport stdio mki-antt -- node "$PWD/agents/mki.mts"
codex mcp add mki-antt -- node "$PWD/agents/mki.mts"
```

| Area | Calls |
| --- | --- |
| Documentation | about, read_explore_entry, search_docs, read_doc, search_explore, get_example |
| Rattle | explain_failure, compile_rattle, generate_client, compare_programs |
| Evidence | inspect_proofs, prove_lean, check_antt, translate_proof, compile_lean |
| Settlement | genesis_policy, genesis_verify, genesis_inspect |
| Execution | execution_quote, execution_rehearse |
| Transactions | transaction_discover, transaction_quote, transaction_simulate, transaction_inspect |
| Pilot | pilot_quote, pilot_preview, pilot_receipt |
| Network | get_rattle_node_report, get_cluster_status, get_validator, get_client_mix, get_recent_blocks, get_program_activity, inspect_program, verify_program |

Start with get_example and compile_rattle using name `rattler_escrow.rt`. generate_client returns the TypeScript client and IDL. For verification use cluster `devnet`, program address, name and actual source. Inspect both the current match and matchedCompiler fields, since some deployments use 0.1.0. RPCs see the program address and your network address. Compilation remains local.

Proof tools default to stored, hash-matched results. Use a bundled key such as `Fee` and rerun true to start a native check after following the native guide. Native commands accept the built-in sources only through MCP. A broken setup reports a tool error. The agent server has no signing, deployment or wallet methods.

The optional get_rattle_node_report call uses the upstream public MCP endpoint and returns its availability flag. It sends no local source. For multi-file builds, pass a relative .rt root and a files map. The compiler field accepts 0.1.0 or 0.4.0. Calls that read upstream data can fail or return unavailable while a service is offline.


Use `transaction_discover` with `from` and `to` mint addresses. Pass one returned `pool` and `side` to `transaction_quote` with `mode` set to `in` or `out`, an integer string `amount` and `tolerance` in basis points as a string. For `transaction_simulate`, also supply `trader` and `program` public addresses and the exported `policy` JSON object. This reads confirmed devnet accounts, checks the program image and spend ledger and simulates the full order without a signature. Simulation requires a funded devnet address. The wallet must independently refresh and approve any submission. Look up a `signature` after confirmation with `transaction_inspect`.
