import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseClaim, models } from '../src/models.mjs'
import { classify, explore, preset, proofDiff, suggest } from '../src/invariants.ts'
import {
  changes,
  compareVerdicts,
  decisions,
  localWorker,
  readShelf,
  replay,
  seal,
  sha,
  storeShelf,
  unseal,
  verifyResponse,
  verdict,
} from '../src/verification.ts'

const draft = preset('counter')
const body = JSON.stringify({ action: 'proof', ...draft })
const parsed = parseClaim(draft.claim)
async function receipt() {
  async function check(mode) {
    const source = parsed[mode]
    return { mode, source, sourceHash: await sha(source), pass: true, elapsedMs: 1, log: 'private output' }
  }
  return {
    version: '0.3.0',
    pass: true,
    action: 'proof',
    scope: 'model',
    generatedAt: new Date().toISOString(),
    requestHash: await sha(body),
    proof: {
      claim: draft.claim,
      variables: parsed.variables,
      lean: await check('lean'),
      antt: await check('antt'),
      pass: true,
    },
  }
}

for (const [profile, model] of Object.entries(models)) {
  test(profile + ' suggestions preserve premises and introduce a different goal', () => {
    const p = parseClaim(model.source)
    const list = suggest(p)
    assert(list.length > 0)
    for (const x of list) {
      const candidate = parseClaim(x.claim)
      assert.deepEqual(candidate.clauses.slice(0, -1), p.clauses.slice(0, -1))
      assert.notDeepEqual(candidate.clauses.at(-1), p.clauses.at(-1))
      assert.equal(explore(candidate).counterexample, undefined)
    }
  })
}

test('cancels repeated terms one at a time', () => {
  const list = suggest(parseClaim('apples + x + x = pears + x\n=> apples <= pears'))
  assert(list.some((x) => x.goal === 'apples + x = pears'))
})

test('ignores ineligible samples and finds a genuine counterexample', () => {
  const c = parseClaim('prior + delta = current\n=> current <= prior')
  assert.equal(classify(c, { prior: '0', delta: '1', current: '0' }), 'Outside premises')
  const scan = explore(c)
  assert.equal(classify(c, scan.counterexample), 'Counterexample')
  assert.deepEqual(explore(c), scan)
})

test('empty test domains have no witness', () => {
  const x = explore(parseClaim('x + 1 = x\n=> x = 0'))
  assert.equal(x.matched, 0)
  assert.equal(x.witness, undefined)
})

test('preserves precision past u64 and rejects incomplete or malformed values', () => {
  assert.equal(
    classify(parsed, { prior: '18446744073709551615', delta: '1', current: '18446744073709551616' }),
    'Holds on sample',
  )
  for (const x of ['', 'x', '-1', '0'.repeat(41), '2.0'])
    assert.throws(() => classify(parsed, { prior: x, delta: '1', current: '1' }))
  assert.throws(() => classify(parsed, { prior: '0' }))
})

test('bounds work for twelve variables', () => {
  const p = parseClaim('a + b + c + d + e + f = g + h + i + j + k + l\n=> 0 <= a')
  assert.equal(explore(p, 100).tried, 100)
})

test('distinguishes premise, conclusion, tactic and spelling edits', () => {
  const next = {
    ...draft,
    claim: 'prior + 2 = current\n=> prior = current',
    methods: { lean: 'by rfl', antt: '' },
  }
  assert.deepEqual(
    proofDiff(draft, next).map((x) => x.field),
    ['Premise h0', 'Conclusion', 'Lean 4 tactic'],
  )
  assert.equal(
    proofDiff(draft, { ...draft, claim: draft.claim.replace('<=', '≤') })[0].field,
    'Statement spelling',
  )
  assert.deepEqual(proofDiff(draft, draft), [])
})

test('distinguishes disagreement, regression and recovery', async () => {
  const result = await receipt()
  await verifyResponse(result, body, draft, 'proof')
  const v = decisions(result.proof)
  assert.equal(verdict(v), 'Both passed')
  assert.equal(verdict({ ...v, lean: false }), 'Disagreement')
  assert.match(compareVerdicts(v, { lean: true, antt: false }), /Regression · AnTT/)
  assert.match(compareVerdicts({ lean: false, antt: false }, v), /Improved/)
})

test('rejects mixed jobs, changed proof terms, swapped checkers and incorrect summaries', async () => {
  const r = await receipt()
  await assert.rejects(verifyResponse(r, body + ' ', draft, 'proof'))
  await assert.rejects(verifyResponse({ ...r, pass: false }, body, draft, 'proof'))
  for (const patch of [
    { mode: 'antt' },
    { source: 'changed' },
    { sourceHash: 'f'.repeat(64) },
    { pass: false },
  ]) {
    const clone = structuredClone(r)
    Object.assign(clone.proof.lean, patch)
    await assert.rejects(verifyResponse(clone, body, draft, 'proof'))
  }
})

test('rejects the wrong build and a combined pass when the witness fails', async () => {
  const r = {
    ...(await receipt()),
    action: 'check',
    vm: { pass: true, binaryHash: 'id', cases: [], checks: [], values: {} },
    trace: { pass: false },
  }
  const built = { hash: 'id' }
  await assert.rejects(verifyResponse(r, body, draft, 'check', built))
  await assert.rejects(verifyResponse({ ...r, pass: false }, body, draft, 'check', { hash: 'other' }))
  await verifyResponse({ ...r, pass: false }, body, draft, 'check', built)
})

test('does not send staging credentials to loopback, follow redirects or accept failed HTTP status', async (t) => {
  const fake = t.mock.method(globalThis, 'fetch', async () => new Response('busy', { status: 429 }))
  await assert.rejects(replay(draft, localWorker, 'private', new AbortController().signal), /429/)
  const args = fake.mock.calls[0].arguments
  assert.equal(args[1].redirect, 'error')
  assert.equal(args[1].credentials, 'omit')
  assert.equal(args[1].referrerPolicy, 'no-referrer')
  assert(!JSON.stringify(args).includes('private'))
})

test('round trips an unsigned record without logs, generated source or additional fields', async () => {
  const r = Object.assign(await receipt(), { code: 'access-secret' })
  const box = await seal(draft, null, r, true)
  const json = JSON.stringify(box)
  assert.deepEqual(await unseal(json), box)
  for (const s of ['access-secret', 'private output', 'theorem claim']) assert(!json.includes(s))
  assert.equal((await seal(draft, null, undefined, true)).passport.receipt, null)
})

test('rejects unrelated receipts and malformed, edited or rehashed passports', async () => {
  await assert.rejects(seal(preset('amm'), null, await receipt(), true))
  const box = await seal(draft, null, await receipt(), true)
  await assert.rejects(unseal(JSON.stringify(box).replace('prior', 'start')), /checksum/)
  for (const text of ['', '[]', '{}', 'z'.repeat(30000)]) await assert.rejects(unseal(text))
  for (const patch of [
    { draft: preset('vault') },
    { credential: 'no' },
    { format: 'v0' },
    { build: { binary: 'x' } },
    { receipt: { lean: true, antt: true } },
  ]) {
    const passport = { ...box.passport, ...patch }
    await assert.rejects(unseal(JSON.stringify({ passport, digest: await sha(JSON.stringify(passport)) })))
  }
})

test('caps history, validates saved records and reports exhausted storage', async () => {
  const row = await seal(draft, null, undefined, true)
  let data = ''
  const storage = {
    getItem: () => data,
    setItem: (_k, v) => {
      data = v
    },
  }
  storeShelf(storage, [row])
  assert.deepEqual(await readShelf(storage), [row])
  assert.throws(() => storeShelf(storage, Array(13).fill(row)))
  assert.throws(
    () =>
      storeShelf(
        {
          setItem() {
            throw Error('quota')
          },
        },
        [row],
      ),
    /quota/,
  )
  data = data.replace('prior', 'other')
  await assert.rejects(readShelf(storage))
})

test('ignores ordinary slot advancement and refuses stale or unrelated observations', () => {
  const a = {
    cluster: 'devnet',
    slot: 100,
    observedAt: 'now',
    address: 'addr',
    authority: 'alice',
    accountHash: 'a',
    deployedSlot: 9,
    programData: 'pd',
    capacity: 10,
  }
  assert.deepEqual(changes(a, { ...a, slot: 102 }), [])
  assert.deepEqual(changes(a, { ...a, authority: null, deployedSlot: 54, accountHash: 'b' }), [
    'Account bytes',
    'Deployment slot',
    'Upgrade authority',
  ])
  assert.throws(() => changes(a, { ...a, slot: 99 }))
  assert.throws(() => changes(a, { ...a, address: 'other' }))
})
