import assert from 'node:assert/strict'
import { PublicKey } from '@solana/web3.js'
import { key, wallet, compileTest, cluster } from './devnet-vm.mjs'
import { inspect, review, execute } from '../src/deployment.ts'
const a = key(),
  b = key(),
  first = wallet(a),
  second = wallet(b, false),
  rpc = cluster(a, b)
const hello = await compileTest(),
  updated = await compileTest('hello.rt', true),
  large = await compileTest('counter.rt')
assert.notEqual(updated.hash, hello.hash)
let last
const run = (plan, build = hello, w = first) =>
  execute(
    rpc,
    w,
    build,
    plan,
    (x) => {
      last = structuredClone(x)
    },
    () => {},
  )
const form = { mode: 'deploy', target: '', recipient: '', accounts: '', hex: '', extra: 2000 }
const deploy = await review(rpc, a.publicKey, hello, form)
const receipt = await run(deploy)
assert(receipt.verified.matches)
assert.equal(receipt.verified.authority, a.publicKey.toBase58())
form.target = receipt.verified.program
console.log('Loader-v3 deploy and padded bytes verified')
form.mode = 'invoke'
await run(await review(rpc, a.publicKey, hello, form))
assert(rpc.logs.some((x) => x.includes('hello from Rattle')))
await assert.rejects(review(rpc, a.publicKey, updated, form), /blocked/)
await assert.rejects(review(rpc, a.publicKey, hello, { ...form, accounts: 'payer r' }), /writable signer/)
await assert.rejects(review(rpc, a.publicKey, hello, { ...form, hex: 'xyz' }), /hex/)
form.mode = 'upgrade'
await assert.rejects(review(rpc, b.publicKey, updated, form), /authority/)
await run(await review(rpc, a.publicKey, updated, form), updated)
assert(!(await inspect(rpc, form.target, hello)).matches)
await run(await review(rpc, a.publicKey, updated, { ...form, mode: 'invoke' }), updated)
assert(rpc.logs.some((x) => x.includes('MKI after upgrade')))
console.log('Invoked two different binaries at the same address')
form.mode = 'transfer'
form.recipient = b.publicKey.toBase58()
const moved = await run(await review(rpc, a.publicKey, updated, form), updated)
assert.equal(moved.verified.authority, form.recipient)
await assert.rejects(review(rpc, a.publicKey, updated, { ...form, mode: 'upgrade' }), /authority/)
await run(await review(rpc, b.publicKey, hello, { ...form, mode: 'upgrade' }), hello, second)
console.log('New authority upgraded, prior authority rejected')
form.mode = 'deploy'
const upload = await review(rpc, b.publicKey, large, form)
const flaky = {
  ...second,
  async signTransaction(tx) {
    if (last?.buffer === upload.journal.buffer && last.txs.length === 2) throw Error('User rejected')
    return second.signTransaction(tx)
  },
}
await assert.rejects(run(upload, large, flaky), /User rejected/)
assert.equal(last.txs.length, 2)
assert(!JSON.stringify(last).includes('secret'))
await assert.rejects(review(rpc, b.publicKey, hello, form, last), /same wallet/)
const resume = await review(rpc, b.publicKey, large, form, last)
assert.notEqual(resume.journal.target, upload.journal.target)
assert(resume.count < upload.count)
const resumed = await run(resume, large, second)
assert(resumed.verified.matches)
assert.equal(last.txs.filter((x) => x.step === 'Write 0').length, 1)
await assert.rejects(review(rpc, b.publicKey, large, form, last), /already confirmed/)
const abandoned = await review(rpc, b.publicKey, large, form)
await assert.rejects(
  run(abandoned, large, {
    ...second,
    signTransaction: (tx) =>
      last?.buffer === abandoned.journal.buffer
        ? Promise.reject(Error('Reject'))
        : second.signTransaction(tx),
  }),
  /Reject/,
)
const pk = new PublicKey(last.buffer)
assert(await rpc.getAccountInfo(pk))
assert(
  (await run(await review(rpc, b.publicKey, large, { ...form, mode: 'close' }, last), large, second))
    .closed,
)
assert.equal(await rpc.getAccountInfo(pk), null)
console.log('Repaired interrupted buffer, skipped matching chunks, recovered abandoned rent')
const next = await review(rpc, a.publicKey, hello, form)
await assert.rejects(run(next, hello, second), /Wallet changed/)
await assert.rejects(
  run(next, hello, {
    ...first,
    signAllTransactions: async (txs) => {
      txs[0].instructions.pop()
      return txs
    },
  }),
  /changed a message/,
)
await assert.rejects(
  review({ ...rpc, getGenesisHash: async () => 'mainnet' }, a.publicKey, hello, form),
  /devnet/,
)
await assert.rejects(review(rpc, a.publicKey, { ...hello, hash: 'invalid' }, form), /digest/)
const network = rpc.sendRawTransaction
rpc.sendRawTransaction = async (bytes) => {
  await network(bytes)
  throw Error('Lost confirmation')
}
await assert.rejects(run(await review(rpc, a.publicKey, hello, form)), /Lost confirmation/)
assert.equal(last.txs[0].state, 'pending')
rpc.sendRawTransaction = network
await run(await review(rpc, a.publicKey, hello, form, last))
assert(last.txs.every((x) => x.state === 'confirmed'))
console.log('Lost RPC reply reconciled. Wrong chain, wallet, digest and unsigned mutation rejected')
