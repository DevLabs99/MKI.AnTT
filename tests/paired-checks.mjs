import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { models, parseClaim } from '../src/models.mjs'

const origin = 'http://127.0.0.1:5173'
const server = spawn(process.execPath, ['scripts/proof-worker.mjs'], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
const sha = (s) => createHash('sha256').update(s).digest('hex')
async function send(data, site = origin) {
  return fetch('http://127.0.0.1:41919/v1/check', {
    method: 'POST',
    headers: { Origin: site, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(85000),
  })
}
function job(profile, claim = models[profile].source, lean = '') {
  return { action: 'proof', profile, claim, methods: { lean, antt: '' } }
}
async function run(data, a, b) {
  const r = await send(data)
  assert.equal(r.status, 200)
  const receipt = await r.json(),
    parsed = parseClaim(data.claim, data.methods)
  assert.equal(receipt.requestHash, sha(JSON.stringify(data)))
  assert.equal(receipt.pass, a && b)
  for (const [key, ok] of [
    ['lean', a],
    ['antt', b],
  ]) {
    const check = receipt.proof[key]
    assert.equal(check.sourceHash, sha(parsed[key]))
    assert.equal(check.pass, ok, key + ' ' + check.log)
  }
}
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Worker did not start.')
    }),
  ])
  assert.equal((await send(job('counter'), 'http://example.invalid')).status, 403)
  assert.equal((await send(job('counter', undefined, 'by sorry'))).status, 400)
  assert.equal((await send({ ...job('counter'), action: 'simulate' })).status, 400)
  for (const key of Object.keys(models)) await run(job(key), true, true)
  await run(job('counter', 'a + b = c\n=> c <= a'), false, false)
  await run(job('counter', undefined, 'by rfl'), false, true)
  console.log('Six paired models, false claim, disagreement and input checks passed.')
} finally {
  server.kill()
}
