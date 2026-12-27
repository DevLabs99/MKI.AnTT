import test from 'node:test'
import assert from 'node:assert/strict'
import { atOneSlot } from '../src/browser-quote.ts'
const keys = Array.from({ length: 14 }, (_, i) => i)
test('a quote retries the complete read after a slot change and preserves address order', async () => {
  const slots = [11, 12, 13, 13]
  const received = []
  const result = await atOneSlot(keys, async (page) => {
    received.push(page.length)
    const slot = slots.shift()
    return { context: { slot }, value: page.map((k) => k + '@' + slot) }
  })
  assert.deepEqual(received, [10, 4, 10, 4])
  assert.deepEqual(
    result.value,
    keys.map((k) => k + '@13'),
  )
  assert.equal(result.context.slot, 13)
})
test('never combine mismatched, oversized or incomplete quote responses', async () => {
  let i = 0
  await assert.rejects(
    atOneSlot(keys, async (page) => ({ context: { slot: ++i }, value: page })),
    /changed/,
  )
  assert.equal(i, 6)
  await assert.rejects(
    atOneSlot(keys, async () => ({ context: { slot: 1 }, value: [] })),
    /Incomplete/,
  )
  await assert.rejects(
    atOneSlot([...keys, ...keys], () => assert.fail()),
    /count/,
  )
  const small = keys.slice(0, 6)
  assert.deepEqual(
    (await atOneSlot(small, async (page) => ({ context: { slot: 100 }, value: page }))).value,
    small,
  )
})
