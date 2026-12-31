// Offline integration. Only temporary test keys and LiteSVM can sign or execute here.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LiteSVM, FailedTransactionMetadata } from '../lab/node_modules/litesvm/dist/index.js'
import { getBase58Decoder, getTransactionDecoder } from '@solana/kit'
import { ComputeBudgetProgram, Keypair, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import { acct, mainnet } from '../src/launch/client.ts'
import { checkProtection, payerProtection, protection } from '../src/launch/operator.ts'
import { blank } from '../src/launch/profile.ts'
import { recordProgram, unpack } from '../src/launch/record.ts'
import { upload, uploadPlan } from '../src/launch/upload.ts'
import { checkTransaction } from '../src/launch/relay-policy.ts'
import { message } from '../src/launch/venue.ts'

globalThis.fetch = () => {
  throw Error('Network disabled')
}
const dir = '.build/launch-mainnet/'
const raw = JSON.parse(readFileSync(dir + 'protection.json'))
const accounts = raw.value.map(acct)
mainnet.multiple = async ([program]) => {
  assert.equal(program, protection)
  return { accounts, slot: raw.context.slot }
}
await checkProtection()
const vm = new LiteSVM().withLogBytesLimit(12000n)
vm.addProgram(recordProgram, readFileSync(dir + 'record.so'))
vm.addProgram(protection, accounts[1].data.subarray(45))
const key = Keypair.generate()
const actor = String(key.publicKey)
vm.airdrop(actor, 1_000_000_000n)
const balance = () => Number(vm.getBalance(actor))
const receipts = new Set()
const batched = []
let singles = 0,
  interrupt = false,
  pending = false,
  lag = false
const client = {
  ...mainnet,
  readiness: async () => {},
  rpc: async (method, [v, opts], seed) => {
    if (['getFeeForMessage', 'sendTransaction'].includes(method)) {
      const headers = new Headers({ 'x-mki-record': seed })
      await checkTransaction(method, [v, opts], headers, async () => assert.fail('Not a market request'))
    }
    switch (method) {
      case 'getAccountInfo': {
        const a = vm.getAccount(v)
        if (pending && opts.commitment === 'finalized') return { value: null }
        if (lag && receipts.size === 9 && opts.commitment === 'confirmed' && a?.exists) {
          lag = false
          return { value: null }
        }
        return {
          value: a?.exists
            ? {
                data: [Buffer.from(a.data).toString('base64'), 'base64'],
                owner: a.programAddress,
                executable: a.executable,
              }
            : null,
        }
      }
      case 'getBalance':
        return { value: balance() }
      case 'getMinimumBalanceForRentExemption':
        return Number(vm.minimumBalanceForRentExemption(BigInt(v)))
      case 'getLatestBlockhash':
        return { value: { blockhash: vm.latestBlockhash(), lastValidBlockHeight: 200 } }
      case 'getBlockHeight':
        return 10
      case 'getFeeForMessage':
        return { value: 13000 }
      case 'sendTransaction': {
        if (interrupt && receipts.size >= 4) throw Error('Offline mid-upload')
        assert.equal(opts.skipPreflight, false)
        const wire = Buffer.from(v, 'base64')
        assert(wire.length <= 1232)
        const receipt = getBase58Decoder().decode(VersionedTransaction.deserialize(wire).signatures[0])
        assert(!receipts.has(receipt))
        const result = vm.sendTransaction(getTransactionDecoder().decode(wire))
        if (result instanceof FailedTransactionMetadata)
          throw Error(String(result.err()) + ' ' + result.meta().logs().join(' '))
        receipts.add(receipt)
        return receipt
      }
      case 'getSignatureStatuses':
        return {
          value: v.map((id) =>
            receipts.has(id) ? { slot: 88, confirmationStatus: 'finalized', err: null } : null,
          ),
        }
      default:
        throw Error(method)
    }
  },
}
function sign(tx) {
  const { instructions, recentBlockhash } = TransactionMessage.decompile(tx.message)
  instructions[1] = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 100000 })
  instructions.push(payerProtection(20_000_000, actor))
  const signed = message(actor, instructions, recentBlockhash)
  signed.sign([key])
  return signed
}
const wallet = {
  publicKey: key.publicKey,
  signTransaction: async (tx) => {
    singles++
    return sign(tx)
  },
  signAllTransactions: async (txs) => {
    batched.push(txs.length)
    return txs.map(sign)
  },
}
// Deterministic 8.1 kB profile image fixture for a ten-transaction upload.
const picture = Buffer.alloc(8100, 5)
picture.write('RIFF')
picture.writeUInt32LE(picture.length - 8, 4)
picture.write('WEBPVP8 ', 8)
picture.set([157, 1, 42, 0, 1, 0, 1], 23)
const profile = {
  ...blank,
  name: 'ABC',
  symbol: 'CAT',
  description: 'hello',
  image: picture.toString('base64'),
}
const planFor = (p) => uploadPlan(actor, p, client)
const run = (plan, p) => upload(plan, p, wallet, () => {}, client)
const verify = async (plan, p, before) => {
  assert.equal(before - balance(), plan.deposit + 13000 * plan.steps.length)
  assert.equal(receipts.size, plan.steps.length)
  assert.deepEqual(unpack(vm.getAccount(plan.record).data), p)
  const sealed = await planFor(p)
  assert.equal(sealed.steps.length, 0)
  assert.equal(sealed.deposit, 0)
  assert.equal(await run(plan, p), plan.uri)
}
const original = await planFor(profile)
assert.equal(original.steps.length, 10)
const start = balance()
assert.equal(await run(original, profile), original.uri)
await verify(original, profile, start)
assert.deepEqual(batched, [10])
assert.equal(singles, 0)
console.log(
  '10 protected transactions, 1 batch request, correct wallet debit, sealed profile verified and reused',
)

receipts.clear()
const second = { ...profile, name: 'DEF' }
const next = await planFor(second)
const prior = balance()
interrupt = true
await assert.rejects(run(next, second), /Offline mid-upload/)
assert.equal(receipts.size, 4)
interrupt = false
pending = true
await assert.rejects(run(next, second), /still finalizing/)
assert.deepEqual(batched, [10, 10])
assert.equal(receipts.size, 4)
pending = false
const remaining = await planFor(second)
assert.equal(remaining.steps.length, 6)
assert.equal(remaining.deposit, 0)
assert.equal(remaining.uri, next.uri)
lag = true
assert.equal(await run(remaining, second), next.uri)
assert(!lag)
await verify(next, second, prior)
assert.deepEqual(batched, [10, 10, 6])
assert.equal(singles, 0)
console.log('Interrupted after 4 writes, resumed 6 in one request, no repeated deposit or writes')

receipts.clear()
const small = { ...profile, image: '' }
const single = await planFor(small)
const before = balance()
assert.equal(single.steps.length, 1)
assert.equal(await run(single, small), single.uri)
await verify(single, small, before)
assert.equal(singles, 1)
console.log('Small profile created, written, sealed and verified in one transaction')
