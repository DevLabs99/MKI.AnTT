import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { Keypair, VersionedTransaction } from '@solana/web3.js'
import {
  decodeProfile,
  defaults,
  reserves,
  supplies,
  wholeTarget,
  validate,
  rules,
} from '../src/launch/policy.ts'
import { pk, instructions, message } from '../src/launch/venue.ts'
import { checkBinary, payer, loader } from '../src/launch/mainnet.ts'
import { uploadStep, feesPaid } from '../src/launch/deploy.ts'
import { reconstruct, payerProtection } from '../src/launch/operator.ts'
import {
  costs,
  steps,
  uploads,
  checkMember,
  voteInstructions,
  checkUpgradeEffect,
} from '../src/launch/upgrade.ts'
import pins from '../src/launch/mainnet.json' with { type: 'json' }
import plan from '../src/launch/upgrade-plan.json' with { type: 'json' }
import build from '../src/launch/graduation.json' with { type: 'json' }
const elf = readFileSync('public/builds/launch-guard-v2.so')
const rent = { buffer: 42881475, data: 42902075, tx: 1302950, proposal: 1251450, existing: 28523275 }
const account = (owner, lamports, data = Buffer.alloc(0)) => ({
  owner: pk(owner),
  lamports,
  data,
  executable: false,
})
const system = '11111111111111111111111111111111'

test('every whole graduation target round trips without colliding with a v1 receipt', () => {
  const ids = new Set()
  for (const supply of supplies) {
    for (const reserve of reserves) {
      const index = validate({ ...defaults, supply, reserve })
      assert.deepEqual(decodeProfile(1, index), { supply, reserve })
    }
    for (let n = 100; n <= 500; n++) {
      const reserve = String(n)
      assert(wholeTarget(reserve))
      const spec = { ...defaults, supply, reserve }
      const index = validate(spec)
      assert.equal(index, 0x2000 + ids.size)
      assert.deepEqual(decodeProfile(index >> 8, index & 255), { supply, reserve })
      assert.equal(rules(spec).threshold, BigInt(n) * 1000000000n)
      ids.add(index)
    }
  }
  assert.equal(ids.size, 802)
  for (const s of [
    '',
    null,
    100,
    '1',
    '10',
    '99',
    '501',
    '100.00',
    '277.5',
    '1e2',
    ' 100',
    '100 ',
    '+500',
    '0100',
  ])
    assert(!wholeTarget(s))
  for (const id of [0, 0x108, 0x1fff, 0x2322, 0xffff]) assert.throws(() => decodeProfile(id >> 8, id & 255))
})
test('v2 instructions fit the largest metadata packet and are confined to mainnet', async () => {
  const [actor, cfg, mint, partner] = Array.from({ length: 4 }, () => String(Keypair.generate().publicKey))
  for (const supply of supplies)
    for (const reserve of ['100', '237', '500']) {
      const spec = {
        ...defaults,
        reserve,
        supply,
        partner,
        name: 'X'.repeat(32),
        symbol: 'Y'.repeat(10),
        uri: 'https://mki-antt.network/t/' + 'a'.repeat(43),
      }
      assert.equal(spec.uri.length, 70)
      const { terms, ixs } = await instructions(spec, actor, cfg, mint, 'mainnet')
      assert.equal(terms.version, 2)
      assert.equal(terms.threshold, BigInt(reserve) * 1000000000n)
      assert.equal(ixs[4].data.length, 3)
      assert.deepEqual(decodeProfile(...ixs[4].data), { supply, reserve })
      assert(message(actor, ixs, pins.genesis).serialize().length <= 1232)
      await assert.rejects(
        instructions({ ...spec, uri: '' }, actor, cfg, mint, 'devnet'),
        /require mainnet/,
      )
    }
})
test('upgrade limits include both members, failed attempts and adjusted priority fees', async (t) => {
  assert.equal(steps, 22)
  assert.deepEqual(costs(rent, 0, 0), {
    upfront: 45567875,
    net: 17065200,
    refund: 28502675,
    debit: 42887475,
    cost: 6000,
  })
  assert.equal(costs(rent, 21 * 65000, 21, 65000).upfront, 46865875)
  assert.equal(costs(rent, 21 * 65000, 21, 65000).net, 18363200)
  assert.throws(() => costs(rent, 21 * 65000, 21, 65001))
  assert.throws(() => costs(rent, 1432126, 0))
  assert.throws(() => costs({ ...rent, existing: rent.existing - 1934801 }, 0, 0))
  assert.throws(() => costs(rent, 0, 1))
  const attempts = pins.operators.map((actor, i) => ({ actor, signature: String(i + 1).repeat(88) }))
  t.mock.method(globalThis, 'fetch', async (_, o) => {
    const { params, method } = JSON.parse(o.body)
    assert.equal(method, 'getTransaction')
    const { actor, signature } = attempts.find((a) => a.signature === params[0])
    return Response.json({
      jsonrpc: '2.0',
      id: 1,
      result: {
        meta: { fee: 65000, err: { InstructionError: [2, 1] } },
        transaction: { signatures: [signature], message: { accountKeys: [actor, plan.buffer] } },
      },
    })
  })
  assert.equal(await feesPaid(attempts, 0, plan.buffer, pins.operators), 195000)
})
test('resume checks each finalized buffer write, deposit and actor before signing', async () => {
  await checkBinary(elf, build)
  await assert.rejects(checkBinary(elf))
  let buf = null
  const balances = [184747026, 64321121, 0]
  for (let index = 0; index < uploads; index++) {
    const upload = uploadStep(elf, buf, rent.buffer, pk(plan.buffer), plan.seed)
    assert.equal(upload.index, index)
    const quote = costs(rent, index * 6000, index)
    const review = { index, upload, balances, quote, rent, executing: false }
    assert.throws(() => checkMember(review, pins.operators[1]))
    const owner = account(system, balances[0] - quote.debit)
    buf = account(
      pins.loader,
      rent.buffer,
      Buffer.concat([Buffer.from([1, 0, 0, 0, 1]), pk(payer).toBuffer(), upload.after]),
    )
    await checkUpgradeEffect(review, payer, [owner, buf], 488020000)
    await assert.rejects(
      checkUpgradeEffect(review, payer, [owner, { ...buf, lamports: rent.buffer - 1 }], 488020000),
    )
    balances[0] = owner.lamports
    assert(message(payer, [...upload.ixs, payerProtection(1)], pins.genesis).serialize().length <= 1232)
  }
  assert.equal(uploadStep(elf, buf, rent.buffer, pk(plan.buffer), plan.seed), null)
  buf.data[51] ^= 1
  assert.throws(() => uploadStep(elf, buf, rent.buffer, pk(plan.buffer), plan.seed))
  assert.equal(String(loader), pins.loader)
})
test('proposal and execution cannot interchange signers or substitute instructions', () => {
  const review = { executing: true, balances: [100000, 100000, 0], quote: costs(rent, 126000, 21) }
  assert.throws(() => checkMember(review, payer))
  assert.throws(() => checkMember(review, pins.operators[2]))
  assert.equal(checkMember(review, pins.operators[1]), 1)
  for (const actor of pins.operators) {
    const execute = actor !== payer
    assert.throws(() => voteInstructions(actor, !execute))
    const ixs = voteInstructions(actor, execute)
    const tx = VersionedTransaction.deserialize(
      message(actor, [...ixs, payerProtection(1, actor)], pins.genesis).serialize(),
    )
    assert.equal(reconstruct(ixs, pins.genesis, tx, actor).cost, 6000)
    tx.message.compiledInstructions.at(-2).data[0] ^= 1
    assert.throws(() => reconstruct(ixs, pins.genesis, tx, actor))
  }
})
