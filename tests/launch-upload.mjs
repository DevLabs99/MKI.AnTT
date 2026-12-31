import assert from 'node:assert/strict'
import test from 'node:test'
import { Keypair, PublicKey } from '@solana/web3.js'
import { validateWallet } from '../src/launch/client.ts'
import { networks } from '../src/launch/networks.ts'
import { payerProtection, maxPriority } from '../src/launch/operator.ts'
import { blank } from '../src/launch/profile.ts'
import { pack } from '../src/launch/record.ts'
import { canSignUpload, upload, uploadPlan } from '../src/launch/upload.ts'
import { message } from '../src/launch/venue.ts'

const signer = Keypair.generate()
const actor = String(signer.publicKey)
const hash = String(PublicKey.default)
const small = { ...blank, name: 'ABC', symbol: 'CAT', description: 'hello' }
function profile(size) {
  const data = Buffer.alloc(size - pack(small).length, 5)
  data.write('RIFF')
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WEBPVP8 ', 8)
  data.set([157, 1, 42, 0, 1, 0, 1], 23)
  return { ...small, image: data.toString('base64') }
}
const large = profile(8200)
function setup() {
  const state = { singles: 0, batches: 0, sends: 0, height: 1, balance: 1e9, fees: 0, badFee: 0 }
  const client = {
    main: true,
    chain: networks.mainnet,
    readiness: async () => {},
    rpc: async (method) => {
      switch (method) {
        case 'getBalance':
          return { value: state.balance }
        case 'getAccountInfo':
          return { value: null }
        case 'getLatestBlockhash':
          return { value: { blockhash: hash, lastValidBlockHeight: 200 } }
        case 'getBlockHeight':
          return state.height
        case 'getMinimumBalanceForRentExemption':
          return 50_000_000
        case 'getFeeForMessage':
          return { value: ++state.fees === state.badFee ? 5001 : 5000 }
        case 'sendTransaction':
          state.sends++
          throw Error('Unexpected broadcast')
        default:
          throw Error(method)
      }
    },
  }
  const wallet = {
    publicKey: signer.publicKey,
    signTransaction: async () => {
      state.singles++
      throw Error('Unexpected single')
    },
    signAllTransactions: async (txs) => {
      state.batches++
      for (const tx of txs) tx.sign([signer])
      return txs
    },
  }
  const run = async () => {
    const plan = await uploadPlan(actor, large, client)
    assert.equal(plan.steps.length, 10)
    return upload(plan, large, wallet, () => {}, client)
  }
  return { client, wallet, state, run }
}
test('All image chunk boundaries fit the two compute settings and the wallet assertion', async () => {
  const { client } = setup()
  for (const size of [719, 720, 721, 1575, 1576, 1577, 2472, 2473, 8200, 8192 + pack(small).length]) {
    const plan = await uploadPlan(actor, profile(size), client)
    assert.equal(plan.payload.length, size)
    assert.equal(plan.fee, 5000 * plan.steps.length)
    assert.equal(plan.maxFee, (5000 + maxPriority) * plan.steps.length)
    assert.equal(plan.steps.at(-1).kind, 'seal')
    assert.equal(plan.steps.filter((x) => x.kind === 'seal').length, 1)
    for (const { ixs } of plan.steps)
      assert(message(actor, [...ixs, payerProtection(1, actor)], hash).serialize().length <= 1232)
  }
})
test('A wallet without batch support never receives a series of individual approvals', async () => {
  const { wallet, run, state } = setup()
  delete wallet.signAllTransactions
  assert.equal(canSignUpload(wallet, 1), true)
  assert.equal(canSignUpload(wallet, 10), false)
  await assert.rejects(run(), /cannot approve/)
  assert.equal(state.singles + state.batches + state.sends, 0)
})
test('A rejected batch cannot start a fallback approval or send', async () => {
  const { wallet, run, state } = setup()
  wallet.signAllTransactions = async () => {
    state.batches++
    throw Error('Cancelled')
  }
  await assert.rejects(run(), /Cancelled/)
  assert.equal(state.batches, 1)
  assert.equal(state.singles + state.sends, 0)
})
for (const [name, alter, reason] of [
  ['missing transaction', (txs) => txs.pop(), /Incomplete/],
  [
    'sparse response',
    (txs) => {
      delete txs[9]
    },
    /Incomplete/,
  ],
  ['reordered transactions', (txs) => txs.reverse(), /changed/],
  [
    'invalid last signature',
    (txs) => {
      txs[9].signatures[0].fill(0)
    },
    /signature/,
  ],
  [
    'in-place write mutation',
    (txs) => {
      txs[9].message.compiledInstructions[2].data[15] ^= 1
      txs[9].sign([signer])
    },
    /changed/,
  ],
  [
    'wrong blockhash',
    (txs) => {
      txs[9].message.recentBlockhash = actor
      txs[9].sign([signer])
    },
    /changed/,
  ],
  [
    'excess priority fee',
    (txs) => {
      txs[9].message.compiledInstructions[1].data[4] = 1
      txs[9].sign([signer])
    },
    /priority fee/,
  ],
  [
    'last network fee mismatch',
    (_, s) => {
      s.badFee = 10
    },
    /fee changed/,
  ],
  [
    'expired blockhash',
    (_, s) => {
      s.height = 197
    },
    /expired/,
  ],
  [
    'balance changed',
    (_, s) => {
      s.balance = 72_000_000
    },
    /wallet balance/,
  ],
  [
    'wallet switched',
    (_, s, w) => {
      w.publicKey = null
    },
    /Reconnect/,
  ],
]) {
  test(name + ' stops the whole upload before any broadcast', async () => {
    const { wallet, run, state } = setup()
    const approve = wallet.signAllTransactions
    wallet.signAllTransactions = async (txs) => {
      const signed = await approve(txs)
      alter(signed, state, wallet)
      return signed
    }
    await assert.rejects(run(), reason)
    assert.equal(state.batches, 1)
    assert.equal(state.singles + state.sends, 0)
  })
}

async function signedUpload() {
  const { client, wallet } = setup()
  const p = await uploadPlan(actor, large, client)
  const tx = message(actor, p.steps[0].ixs, hash)
  const plan = { actor, wire: Buffer.from(tx.serialize()).toString('base64') }
  tx.sign([signer])
  return { tx, check: () => validateWallet(wallet, plan, tx) }
}

test('Wallet browsers without native Ed25519 still verify every signature', async (t) => {
  const { tx, check } = await signedUpload()
  t.mock.method(crypto.subtle, 'importKey', async () => {
    throw new DOMException('Unsupported', 'NotSupportedError')
  })
  await check()
  tx.signatures[0][0] ^= 1
  await assert.rejects(check(), /signature missing or invalid/)
})

test('Native signature rejection is final, including errors unrelated to support', async (t) => {
  const { check } = await signedUpload()
  const verify = t.mock.method(crypto.subtle, 'verify', async () => false)
  await assert.rejects(check(), /signature missing or invalid/)
  verify.mock.mockImplementation(async () => {
    throw new DOMException('Operation error', 'OperationError')
  })
  await assert.rejects(check(), { name: 'OperationError' })
})
