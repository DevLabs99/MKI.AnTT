// A real candidate that passes the model but costs more to execute.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const dir = await mkdtemp(join(tmpdir(), 'mki-change-'))
process.env.MKI_DATA_DIR = ':memory:'
const { handle } = await import('../lab/server.mjs')
const service = createServer(handle)
const cli = async (command, args, expected = 0) => {
  let stdout
  try {
    ;({ stdout } = await promisify(execFile)(process.execPath, ['scripts/' + command + '.mjs', ...args], {
      timeout: 200000,
    }))
    assert.equal(expected, 0)
  } catch (error) {
    assert.equal(error.code, expected, error.stderr ?? error.message)
    stdout = error.stdout
  }
  return JSON.parse(stdout)
}
try {
  service.listen(41919, '127.0.0.1')
  await once(service, 'listening')
  const name = 'rattler_counter.rt',
    lock = join(dir, 'reviewed.json'),
    so = join(dir, 'reviewed.so')
  const source = JSON.parse(await readFile('public/engine/examples.json', 'utf8')).examples[name]
  await writeFile(
    join(dir, name),
    source.replace(
      'a.counter.count += amount;',
      'log("increment requested");\n    a.counter.count += amount;',
    ),
  )
  await cli('release', ['--project', dir, '--entry', name, '--write-lock', lock, '--write-so', so])
  const args = ['--suite', 'counter', '--candidate-lock', lock, '--candidate-so', so]
  assert.equal((await cli('rehearse', args, 2)).status, 'incomplete')
  const open = await cli('rehearse', [...args, '--lab'])
  assert.equal(open.status, 'live_pass')
  assert.ok(open.binary.count > 0)
  const tx = open.rows.find((r) => r.label === 'Increment by 7')
  assert.ok(tx.cuDelta > 0)
  const strict = await cli('rehearse', [...args, '--lab', '--max-extra-cu', '0'], 1)
  assert.equal(strict.status, 'blocked')
  assert.ok(strict.baseline.evidence.passed && strict.candidate.evidence.passed)
  assert.ok(strict.issues.some((s) => s.includes('Increment by 7 used')))
  console.log(
    'New build without recorded evidence passed both live suites. Zero extra CU blocked the added log.',
    tx,
  )
} finally {
  service.close()
  await rm(dir, { recursive: true, force: true })
}
