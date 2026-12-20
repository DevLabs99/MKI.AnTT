// Integration test. The only external operation is a read of the public unlock example on devnet.
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { once } from 'node:events'
const url = 'http://127.0.0.1:41918/api/catalogue'
const store = mkdtempSync(join(tmpdir(), 'mki-test-'))
const env = { ...process.env, MKI_CATALOGUE_DIR: store, MKI_ORIGIN: 'http://127.0.0.1:5173' }
const app = spawn('scripts/mki', ['catalogue', 'serve'], { env })
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Catalogue startup timeout')), 15000)
    app.stderr.on('data', (b) => {
      if (b.toString().includes('listening')) {
        clearTimeout(timer)
        resolve()
      }
    })
    app.once('exit', () => reject(Error('Catalogue exited')))
  })
  const get = async () => await (await fetch(url)).json()
  const send = (entry, origin = env.MKI_ORIGIN) =>
    fetch(url, {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify(entry),
    })
  const { examples } = JSON.parse(readFileSync('public/engine/examples.json'))
  const card = {
    name: 'unlock.rt',
    source: examples['unlock.rt'],
    address: 'AFTvzSSvefzUSKLEouedr2RBiitVyoeoAx5h16n6JnkC',
  }
  assert.deepEqual(await get(), [])
  assert.equal((await send(card, 'http://example.invalid')).status, 403)
  assert.equal((await send({ ...card, source: 'bad' })).status, 422)
  assert.equal((await send({ ...card, source: examples['hello.rt'] })).status, 422)
  const pending = await send(card)
  assert.equal(pending.status, 202)
  const { id } = await pending.json()
  assert.match(id, /^[0-9a-f]{64}$/)
  assert.deepEqual(await get(), [])
  const approve = spawnSync('scripts/mki', ['catalogue', 'approve', id], {
    env,
    encoding: 'utf8',
    timeout: 60000,
  })
  assert.equal(approve.status, 0, approve.stderr)
  const rows = await get()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].compiler, '0.1.0')
  assert.equal(rows[0].address, card.address)
  console.log(
    'Catalogue rejected bad input, mismatched bytes and unapproved origin. Approval rechecked bytes on devnet at slot',
    rows[0].verifiedSlot,
  )
} finally {
  if (app.exitCode === null) {
    app.kill()
    await once(app, 'exit')
  }
  rmSync(store, { recursive: true, force: true })
}
