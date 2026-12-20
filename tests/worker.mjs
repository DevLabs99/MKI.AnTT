// Integration test for origin, pairing, immutable inputs and editor checks.
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { once } from 'node:events'
const origin = 'http://127.0.0.1:5173'
const fee = readFileSync('proofs/Fee.lean', 'utf8')
const bad = 'theorem wrong : (1:Nat) = 2 := by decide\n'
const srcHash = (code) => createHash('sha256').update(code).digest('hex')
async function oneRun(trusted) {
  const command = ['serve']
  if (trusted) command.push('--trusted-local-source')
  const worker = spawn('scripts/mki', command, {
    env: { ...process.env, MKI_ORIGIN: origin },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  try {
    const pair = await new Promise((resolve, reject) => {
      let text = ''
      const timeout = setTimeout(() => reject(Error('No pairing code')), 15000)
      worker.stderr.on('data', (chunk) => {
        text += chunk
        const found = text.match(/Pair in this tab only: ([\w-]{32})/)
        if (found) {
          clearTimeout(timeout)
          resolve(found[1])
        }
      })
      worker.on('exit', () => {
        clearTimeout(timeout)
        reject(Error('Worker exited early'))
      })
    })
    const send = async (task, body = '', token = pair, site = origin, method = 'POST') => {
      const resp = await fetch('http://127.0.0.1:41917/v1/' + task, {
        method,
        headers: {
          origin: site,
          authorization: 'Bearer ' + token,
          'content-type': 'text/plain',
          'X-MKI-Name': 'feeConserved',
        },
        body,
        signal: AbortSignal.timeout(100000),
      })
      if (method === 'OPTIONS') return [resp.status]
      return [resp.status, await resp.json()]
    }
    assert.equal((await send('health', '', pair, 'https://example.invalid'))[0], 403)
    assert.equal((await send('health', '', pair, origin, 'OPTIONS'))[0], 204)
    assert.equal((await send('health', '', 'bad'))[0], 401)
    assert.equal((await send('health'))[1].trusted, trusted)
    assert.equal((await send('unknown'))[0], 404)
    const checked = await send('lean', fee)
    assert.equal(checked[0], 200)
    assert.equal(checked[1].ok, true)
    assert.equal(checked[1].sourceHash, srcHash(fee))
    const invalid = await send('lean', bad)
    if (!trusted) assert.equal(invalid[0], 403)
    else {
      assert.equal(invalid[0], 200)
      assert.equal(invalid[1].ok, false)
      assert.equal(invalid[1].sourceHash, srcHash(bad))
      assert.equal((await send('lean', 'theorem gap : False := by sorry\n'))[1].ok, false)
    }
  } finally {
    if (worker.exitCode === null) {
      worker.kill()
      await once(worker, 'exit')
    }
  }
}
await oneRun(false)
await oneRun(true)
const remote = spawnSync('scripts/mki', ['serve', '--trusted-local-source'], {
  env: { ...process.env, MKI_ORIGIN: 'https://example.invalid' },
  timeout: 5000,
})
assert.equal(remote.status, 1)
assert.match(String(remote.stderr), /only a local app/)
console.log('Worker origin, pairing, trusted mode, invalid proof and sorry checks passed.')
