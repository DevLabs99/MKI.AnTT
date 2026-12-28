import { unzipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { deepStrictEqual, ok } from 'node:assert'
const kit = unzipSync(readFileSync('public/mki-tools.zip'))
for (const required of [
  'src/pilot-api.ts',
  'src/pilot-sdk.ts',
  'src/pilot-records.ts',
  'src/pilot-policy.ts',
  'src/pilot-rpc.ts',
  'src/pilot-build.json',
  'src/pilot-network.json',
  'scripts/pilot-build.mjs',
  'scripts/pilot-custody.mjs',
  'proofs/pilot/Policy.lean',
  'proofs/pilot/Policy.antt',
  'public/builds/pilot-guard.so',
  'native/pilot-guard/operators.txt',
  'native/pilot-guard/src/lib.rs',
  'tests/pilot.mjs',
  'tests/pilot-native.mjs',
  'tests/pilot-rehearsal.mjs',
  'tests/pilot-deployed.mjs',
  'docs/pilot.md',
  'src/transaction-sdk.ts',
  'src/transactions.ts',
  'src/transaction-explorer.ts',
  'src/transaction-build.json',
  'src/transaction-network.json',
  'tests/transactions-deployed.mjs',
  'scripts/transaction-build.mjs',
  'scripts/transactions.mjs',
  'proofs/transactions/Guard.lean',
  'proofs/transactions/Guard.antt',
  'native/transaction-guard/src/lib.rs',
  'public/builds/transaction-guard.so',
  'docs/transactions.md',
  'tests/transactions-native.mjs',
  'tests/transactions.mjs',
  'src/execution.ts',
  'src/market.mjs',
  'src/execution-records.json',
  'lab/execution.mjs',
  'scripts/execution.mjs',
  'tests/execution.mjs',
  'tests/execution-native.mjs',
  'docs/execution.md',
  'scripts/verified.mjs',
  'scripts/verified-tools.sh',
  'scripts/verified-local.mjs',
  'lab/evidence.mjs',
  'lab/sequence.mjs',
  'lab/vm.mjs',
  'src/verified.ts',
  'src/verified-records.json',
  'release/counter.json',
  'docs/verified.md',
  'tests/verified.mjs',
  'tests/guards.mjs',
  'tests/guards-native.mjs',
  'src/guard-source.json',
  'src/guard-record.json',
  'src/guard-client.ts',
  'src/guards.ts',
  'src/deployment.ts',
  'lab/fixtures/guard.rt',
  'lab/guard-run.mjs',
  'scripts/guards.mjs',
  'scripts/guard-devnet.mjs',
  'scripts/guard-pilot.mjs',
  'scripts/guard-build.mjs',
  'scripts/guard-sources.mjs',
  'proofs/guards/Claim.lean',
  'proofs/guards/Claim.antt',
  'docs/guards.md',
  'docs/genesis.md',
  'src/genesis.ts',
  'scripts/compile-native.mjs',
  'public/builds/anchor.json',
  'lab/genesis.mjs',
  'native/guard-sdk/src/lib.rs',
  'src/settlements.json',
]) {
  ok(Object.hasOwn(kit, required), 'Missing ' + required)
}
for (const [file, data] of Object.entries(kit)) {
  ok(
    !file.startsWith('/') &&
      !file.includes('..') &&
      !file.includes('\\') &&
      !file.includes('.env') &&
      !file.includes('keypair'),
    'Unexpected path in developer kit',
  )
  const src = file === 'src/models.mjs' ? 'lab/models.mjs' : file
  deepStrictEqual(Buffer.from(data), readFileSync(src), 'Outdated developer kit file ' + file)
}
console.log('Developer kit contents match the checkout.')
