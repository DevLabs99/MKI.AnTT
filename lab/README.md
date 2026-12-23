# How a combined check gets its verdict

For a named suite, [job.mjs](job.mjs) collects three results.

- [vm.mjs](vm.mjs) runs the transactions in LiteSVM and checks account state.
- [prove.mjs](prove.mjs) runs Lean 4 and AnTT on the model.
- [models.mjs](models.mjs) substitutes the observed values into the premises and conclusion.

All three must pass. If both provers succeed but the overall check fails, compare the values in `vm.values` with `trace.comparisons`. The [escrow walkthrough](../docs/lab.md) shows how to reproduce that case.
