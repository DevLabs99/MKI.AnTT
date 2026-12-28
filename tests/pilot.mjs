import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { Keypair } from '@solana/web3.js'
import { getTransactionDecoder } from '@solana/kit'
import { Clock, LiteSVM, FailedTransactionMetadata } from '../lab/node_modules/litesvm/dist/index.js'
import {
  build,
  policyTx,
  decodePolicy,
  limits,
  pilotAddress,
  defaultPolicy,
  circuitTx,
  circuitAddress,
  decodeCircuit,
} from '../src/pilot-policy.ts'
import { network, pilotOrder, publicIntent, routes, reviewPilot, previewPilot } from '../src/pilot-sdk.ts'
import { pilotApi } from '../src/pilot-api.ts'
import { aggregate } from '../src/pilot-records.ts'
import { readFrom, computeLimit, priorityPrice, reconcilePilot, endpoints } from '../src/pilot-rpc.ts'
import { genesis } from '../src/deployment.ts'
import { digest } from '../src/engine.ts'
const { program } = network.devnet
const payer = Keypair.generate(),
  user = String(payer.publicKey)
const guard = fs.readFileSync('public/builds/pilot-guard.so')
const now = 1800000000n
const main = {
  cluster: 'mainnet',
  pool: routes.mainnet[0].pool,
  mode: 'in',
  amount: '1000000',
  tolerance: '50',
}
const at = (vm, t) => vm.setClock(new Clock(11n, 0n, 0n, 0n, t))
const decode = getTransactionDecoder()
function bank() {
  const vm = new LiteSVM()
  vm.addProgram(program, guard)
  vm.airdrop(user, 1000000000n)
  at(vm, now)
  return vm
}
const send = (vm, tx, code = 0, sign = payer) => {
  vm.expireBlockhash()
  tx.recentBlockhash = vm.latestBlockhash()
  if (sign) tx.sign(sign)
  const r = vm.sendTransaction(
    decode.decode(tx.serialize({ requireAllSignatures: !!sign, verifySignatures: !!sign })),
  )
  const failed = r instanceof FailedTransactionMetadata
  assert.equal(
    failed ? (r.err().err?.()?.code ?? -1) : 0,
    code,
    failed ? r.meta().logs().join('\n') : 'unexpected success',
  )
}
test('pinned release, model digest, instruction image and devnet-only custody', async () => {
  assert.equal(await digest(guard), build.binary)
  const sources = Object.fromEntries(
    ['lean', 'antt'].map((k) => [
      k,
      fs.readFileSync('proofs/transactions/Guard.' + k, 'utf8') +
        '\n' +
        fs.readFileSync('proofs/pilot/Policy.' + k, 'utf8'),
    ]),
  )
  assert.equal(build.models, await digest(JSON.stringify(sources)))
  assert(guard.includes(Buffer.from(build.models, 'hex')))
  assert.equal(network.mainnet.execution, false)
  assert.equal(network.mainnet.program, null)
  assert.equal(new Set(build.operators).size, 3)
})
test('activation at the exact 24h boundary, pause, resume, cancellation and replay', () => {
  const vm = bank(),
    addr = String(pilotAddress(program, user))
  const tx = (rev, action, p = defaultPolicy) => policyTx(program, user, String(rev), action, p)
  const read = (t = now) => decodePolicy(Buffer.from(vm.getAccount(addr).data), t)
  const tight = { ...defaultPolicy, perTrade: '900000', daily: '3000000', pools: [defaultPolicy.pools[0]] }
  send(vm, tx(0, 'save'))
  assert.equal(read().revision, '1')
  send(vm, tx(0, 'save'), 7405)
  send(vm, tx(1, 'save', tight))
  assert.deepEqual(read().policy, tight)
  send(vm, tx(2, 'save'))
  assert.equal(read().pending.effectiveAt, Number(now) + 86400)
  assert.deepEqual(read().policy, tight)
  at(vm, now + 86399n)
  send(vm, tx(3, 'activate'), 7502)
  assert.equal(read().revision, '3')
  at(vm, now + 86400n)
  send(vm, tx(3, 'activate'))
  assert.deepEqual(read().policy, defaultPolicy)
  send(vm, tx(4, 'pause'))
  assert(read().paused)
  send(vm, tx(5, 'save'))
  assert(read().paused)
  assert(read().pending)
  send(vm, tx(6, 'cancel'))
  assert(!read().pending && read().paused)
  send(vm, tx(7, 'activate'), 7502)
  send(vm, tx(7, 'save'))
  at(vm, now + 172800n)
  send(vm, tx(8, 'activate'))
  assert(!read().paused)
  const other = Keypair.generate()
  vm.airdrop(String(other.publicKey), 100000000n)
  const forged = policyTx(program, String(other.publicKey), '9', 'pause')
  forged.instructions[0].keys[1].pubkey = pilotAddress(program, user)
  send(vm, forged, 7402, other)
  assert.equal(read().revision, '9')
})
test('2 of 3 checks reject an outsider and a duplicated operator', () => {
  const vm = bank()
  assert.throws(() => circuitTx(program, [user, user], '0', true))
  const forged = circuitTx(program, build.operators.slice(0, 2), '0', true)
  forged.feePayer = payer.publicKey
  for (const k of forged.instructions[0].keys.slice(0, 2)) k.pubkey = payer.publicKey
  send(vm, forged, 7503)
  assert(!vm.getAccount(String(circuitAddress(program))).exists)
  assert.throws(() => decodeCircuit(Buffer.alloc(48)))
})
test('256 policy vectors agree with the executable Rust guard', () => {
  const vm = bank()
  let rev = 0
  const seen = [0, 0]
  for (let i = 0; i < 256; i++) {
    const p = {
      ...defaultPolicy,
      perTrade: String(1 + ((i * 17539) % 1000000)),
      maxSlippageBps: String(i % 101),
    }
    const tx = policyTx(program, user, String(rev), 'save', p)
    const bytes = tx.instructions[0].data
    if (i % 2) {
      const j = (i >> 1) % 5
      const invalid = [1000001n, 4000001n, 9999999n, 101n, 4n][j]
      bytes.writeBigUInt64LE(invalid, 9 + 8 * j)
      const target = ['perTrade', 'daily', 'reserve', 'maxSlippageBps', 'pools'][j]
      assert.throws(() => limits({ ...p, [target]: j === 4 ? [user] : String(invalid) }))
      send(vm, tx, 7500)
      seen[1]++
    } else {
      send(vm, tx)
      rev++
      seen[0]++
    }
  }
  assert.deepEqual(seen, [128, 128])
})
test('fail closed before touching a wallet or RPC for mainnet', async () => {
  let touched = false
  const trap = new Proxy(
    {},
    {
      get() {
        touched = true
        throw Error('unexpected access')
      },
    },
  )
  for (const intent of [
    { kind: 'swap', order: main },
    { kind: 'policy', cluster: 'mainnet', revision: '0', action: 'save', policy: defaultPolicy },
  ]) {
    assert.throws(() => publicIntent(intent), /locked/)
    await assert.rejects(reviewPilot(intent, trap, true, trap), /locked/)
  }
  await assert.rejects(previewPilot(main, user, trap), /locked/)
  assert(!touched)
  for (const change of [
    { amount: '0' },
    { amount: '1000001' },
    { amount: '-1' },
    { mode: 'unknown' },
    { tolerance: '101' },
    { pool: defaultPolicy.pools[0] },
    { cluster: 'testnet' },
  ])
    assert.throws(() => pilotOrder({ ...main, ...change }))
  assert.equal(pilotOrder(main).side, 'AtoB')
})
test('provider isolation, fee bounds and ambiguous signature handling', async () => {
  assert.throws(() => endpoints('mainnet', { MKI_HELIUS_RPC_URL: 'http://example.org' }))
  const opts = { MKI_DEVNET_RPC_URL: 'https://example.org/?api-key=never-print' }
  let tries = 0
  const result = await readFrom(
    'devnet',
    async () => 123,
    opts,
    () => ({ getGenesisHash: async () => (++tries === 1 ? 'wrong' : genesis) }),
  )
  assert.deepEqual(result, { result: 123, provider: 2 })
  await assert.rejects(
    readFrom(
      'devnet',
      async () => {
        throw Error('never-print')
      },
      opts,
      () => ({ getGenesisHash: async () => genesis }),
    ),
    (e) => !e.message.includes('never-print'),
  )
  assert.equal(priorityPrice([]), 1000)
  assert.equal(priorityPrice([1, 2, 3, 999999].map((prioritizationFee) => ({ prioritizationFee }))), 100000)
  assert.equal(computeLimit(100000), 122000)
  assert.equal(computeLimit(399999), 400000)
  assert.throws(() => computeLimit(400001))
  const rpc = {
    getGenesisHash: async () => genesis,
    getSignatureStatuses: async () => ({ value: [null] }),
    getBlockHeight: async () => 51,
  }
  assert.equal((await reconcilePilot(network.devnet.swaps[0], 50, rpc)).state, 'expired or unobserved')
  assert.equal((await reconcilePilot(network.devnet.swaps[0], 52, rpc)).state, 'pending')
  for (const state of ['failed', 'confirmed', 'finalized']) {
    rpc.getSignatureStatuses = async () => ({
      value: [{ confirmationStatus: state, err: state === 'failed' ? {} : null, slot: 1 }],
    })
    assert.equal((await reconcilePilot(network.devnet.swaps[0], 52, rpc)).state, state)
  }
})
test('metrics never count rejected volume, missing CU or incomplete confirmations', () => {
  const a = aggregate([
    { ok: false, paid: '500', received: '9' },
    { ok: true, paid: '3', received: '4', slippageBps: 0.02, compute: null },
  ])
  assert.deepEqual(a, {
    settled: 1,
    rejected: 1,
    volumeLamports: '3',
    outputRaw: '4',
    meanCompute: null,
    meanSlippageBps: 0.02,
  })
})
test('GET API rejects wallet material, duplicate and unknown fields, and closed clusters', async () => {
  const read = (q, method = 'GET') =>
    pilotApi(new Request('https://localhost/api/pilot?' + q, { method }), {
      MKI_HELIUS_RPC_URL: 'https://example.org/secret',
    })
  const result = await read('')
  assert.equal(result.status, 200)
  assert(!(await result.text()).includes('secret'))
  assert.equal((await read('', 'POST')).status, 405)
  for (const q of [
    'action=submit',
    'action=manifest&seed=words',
    'action=quote',
    'action=policy&wallet=bad',
    'action=preview&secret=123',
    'action=receipt&signature=x',
    'action=status&action=quote',
    'action=__proto__',
  ])
    assert.equal((await read(q)).status, 400)
  assert.equal((await read(new URLSearchParams({ action: 'preview', ...main, wallet: user }))).status, 403)
})
test('Squads custody rejects single-voter, external config authority and a mismatched vault', async () => {
  const sq = await import('@sqds/multisig')
  const { verifyVault, checkCustody } = await import('../scripts/pilot-custody.mjs')
  const { PublicKey } = await import('@solana/web3.js')
  const createKey = Keypair.generate().publicKey
  const [key, bump] = sq.getMultisigPda({ createKey }),
    [vault] = sq.getVaultPda({ multisigPda: key, index: 0 })
  const members = [1, 2, 3].map(() => ({ key: Keypair.generate().publicKey, permissions: { mask: 7 } }))
  const acct = (patch = {}) => ({
    owner: sq.PROGRAM_ID,
    executable: false,
    data: sq.accounts.Multisig.fromArgs({
      createKey,
      bump,
      configAuthority: PublicKey.default,
      threshold: 2,
      timeLock: 0,
      transactionIndex: 1,
      staleTransactionIndex: 0,
      rentCollector: null,
      members,
      ...patch,
    }).serialize()[0],
  })
  assert.equal(verifyVault(key, acct(), vault, 0).voters, 3)
  for (const config of [
    { threshold: 1 },
    { configAuthority: createKey },
    { members: [members[1], ...members.slice(1)] },
    { members: members.map((x) => ({ ...x, permissions: { mask: 1 } })) },
  ])
    assert.throws(() => verifyVault(key, acct(config), vault, 0))
  assert.throws(() => verifyVault(key, acct(), vault, 1))
  await assert.rejects(checkCustody({ getGenesisHash: async () => genesis }, {}, guard), /mainnet/)
})
