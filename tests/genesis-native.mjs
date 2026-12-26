import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checker } from '../lab/prove.mjs'
import { generateSettlement, reference } from '../src/genesis.ts'
const code = randomBytes(24).toString('hex')
process.env.MKI_ACCESS_CODE = code
process.env.MKI_ORIGINS = 'http://127.0.0.1:4173'
process.env.MKI_HOSTED = '1'
process.env.MKI_DATA_DIR = ':memory:'
const { handle } = await import('../lab/server.mjs')
const server = createServer(handle).listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const send = (order, token = code, origin = process.env.MKI_ORIGINS) =>
    fetch('http://127.0.0.1:' + server.address().port + '/v1/check', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token, origin },
      body: JSON.stringify({ action: 'genesis', order }),
    })
  assert.equal((await send(reference, 'wrong')).status, 401)
  assert.equal((await send(reference, code, 'https://example.invalid')).status, 403)
  assert.equal((await send({ ...reference, quote: '-1' })).status, 400)
  const r = await send(reference)
  const report = await r.json()
  assert.equal(r.status, 200, report.error)
  assert.deepEqual(report, JSON.parse(readFileSync('src/settlements.json'))[0])
  console.log('Restricted worker reproduced the receipt. Invalid code, origin and policy rejected.')
} finally {
  server.close()
}
for (const [mode, proof] of Object.entries(generateSettlement(reference).proofs)) {
  const invalid = proof.replace(
    'quote ≤ discount + (afterOut - beforeOut)',
    'quote + 1 ≤ discount + (afterOut - beforeOut)',
  )
  assert.notEqual(invalid, proof)
  const result = await checker(mode, invalid)
  assert.equal(result.pass, false)
  assert.equal(result.exitCode, 1, result.log)
  assert.match(
    result.log,
    /unsolved|failed|cannot prove|counterexample|contradiction|TacticRefused|satisf/i,
  )
  console.log(mode, 'rejected a stronger false bound.')
}
