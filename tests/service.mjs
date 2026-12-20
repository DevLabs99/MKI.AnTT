import { readFileSync as read } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { digest } from '../lab/prove.mjs'
import { loadCompiler } from '../src/vendor/rattlec.js'
import { models, parseClaim } from '../lab/models.mjs'
const origin = process.env.TEST_ORIGIN || 'http://127.0.0.1:5173'
const remote = process.env.TEST_ENDPOINT
let service,
  base = remote
if (!remote) {
  process.env.MKI_ACCESS_CODE = randomBytes(32).toString('hex')
  const { handle } = await import('../lab/server.mjs')
  service = createServer(handle).listen(0, '127.0.0.1')
  await once(service, 'listening')
  base = 'http://127.0.0.1:' + service.address().port
}
const secret = process.env.MKI_ACCESS_CODE
if (!secret) throw Error('Export MKI_ACCESS_CODE privately to test staging')
const data = JSON.parse(read('public/engine/examples.json'))
const compiler = await loadCompiler(read('public/engine/rattlec.wasm'))
async function post(q, status = 200, from = origin, key = secret) {
  const body = JSON.stringify(q)
  const res = await fetch(base + '/v1/check', {
    method: 'POST',
    redirect: 'error',
    headers: { Origin: from, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(91000),
  })
  const out = await res.json()
  assert.equal(res.status, status, JSON.stringify(out).slice(0, 170))
  if (status === 200) assert.equal(out.requestHash, digest(body))
  return out
}
try {
  const health = await (await fetch(base + '/health')).json()
  if (!health.ready) throw Error(JSON.stringify(health))
  assert(health.protected)
  assert(health.proofs)
  console.log('Health, protection and isolation', health)
  const q = { action: 'proof', claim: models.custom.source }
  await post(q, 403, 'https://untrusted.invalid')
  await post(q, 401, origin, 'wrong')
  await post({ ...q, claim: 'theorem false : False := by sorry' }, 400)
  await post({ ...q, methods: { lean: 'by sorry' } }, 400)
  await post({ ...q, methods: { antt: 'admit' } }, 400)
  await post({ action: 'check', claim: q.claim, binary: 'broken' }, 400)
  console.log('Wrong origin, access code, unsupported scripts and malformed input rejected')
  for (const [name, model] of Object.entries(models)) {
    if (name === 'custom') continue
    const filename = 'rattler_' + name + '.rt',
      entry = 'examples/' + filename,
      source = data.examples[filename]
    const bin = compiler.compileFiles(entry, { ...data.lib, [entry]: source })
    assert(bin.ok)
    const payload = {
      action: 'check',
      profile: name,
      claim: model.source,
      binary: Buffer.from(bin.so).toString('base64'),
      binaryHash: digest(bin.so),
    }
    const r = await post(payload)
    if (!r.pass)
      console.log(r.vm?.error, r.trace, r.proof?.lean.log.slice(0, 250), r.proof?.antt.log.slice(0, 250))
    assert(r.pass && r.trace.pass && r.proof.pass && r.vm.pass)
    assert(r.vm.cases.every((x) => x.units > 0 && x.simulationAgrees && x.logs.length > 0))
    assert.equal(r.vm.binaryHash, payload.binaryHash)
    for (const mode of ['lean', 'antt']) {
      const p = r.proof[mode]
      assert.equal(p.source, parseClaim(model.source)[mode])
      assert.equal(p.sourceHash, digest(p.source))
      assert(p.pass)
    }
    console.log(
      name,
      r.vm.cases.length,
      'transactions,',
      r.vm.checks.length,
      'assertions, both proofs and all observed values passed',
    )
    if (name === 'counter') {
      const edited = compiler.compileFiles(entry, {
        ...data.lib,
        [entry]: source.replace('a.counter.count += amount;', 'a.counter.count += 1;'),
      })
      assert(edited.ok)
      assert.notEqual(digest(edited.so), payload.binaryHash)
      const fail = await post({
        ...payload,
        binary: Buffer.from(edited.so).toString('base64'),
        binaryHash: digest(edited.so),
      })
      assert(fail.proof.pass && !fail.vm.pass && !fail.trace.pass && !fail.pass)
      const vacuous = await post({ ...payload, claim: 'current = 0\n=> current = 0' })
      assert(vacuous.vm.pass && vacuous.proof.pass && !vacuous.trace.pass && !vacuous.pass)
      const bad = await post({ ...payload, binaryHash: '0'.repeat(64) }, 422)
      assert.match(bad.error, /digest mismatch/)
      console.log('Wrong increment, false premise and wrong digest detected')
    }
  }
  const invalid = await post({ ...q, claim: 'a + b = c\n=> c <= a' })
  assert(!invalid.pass && !invalid.proof.lean.pass && !invalid.proof.antt.pass)
  const verified = await post({
    ...q,
    claim: 'x <= y\n=> x <= y',
    methods: { lean: 'by exact h0', antt: 'h0' },
  })
  assert(verified.pass)
  console.log('False theorem rejected in both languages, custom proof terms accepted')
} finally {
  service?.close()
}
