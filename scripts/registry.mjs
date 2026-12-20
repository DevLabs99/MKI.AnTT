// Rebuild receipts with actual tools. Do not preserve a green status after a failed check.
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const hash = (input) => createHash('sha256').update(input).digest('hex')
const read = (name) => readFileSync(name, 'utf8')
const out = 'public/proofs'
mkdirSync(out, { recursive: true })
const models = [
  [
    'Fee',
    'Fee conservation',
    'feeConserved',
    'After a bounded creator payout, the treasury gets the remainder. Their shares sum exactly to the original fee. This leaves the choice of rounding open.',
  ],
  [
    'Budget',
    'Agent budget',
    'budgetBound',
    'Given a valid prior balance and a fill within the remaining limit, the resulting total stays within the cap. This claim covers one transition.',
  ],
  [
    'Liquidity',
    'Reserve product',
    'productBound',
    'After adding non-negative quantities to both reserves, the product cannot decrease. This models a deposit and makes no claim about swaps.',
  ],
  [
    'Escrow',
    'Time lock',
    'lockBound',
    'A release at or after the starting slot plus a non-negative delay cannot precede the starting slot.',
  ],
]
const versions = {
  lean: '4.36.0',
  bridgeLean: '4.35.0',
  antt: '3237c1496bb7566637d2bacf51c67d8c984d4e56',
  leanSvm: 'a35d0e97a56f936c8ea89a77ed597cb1fc9e4d4c',
}
const cache = process.env.MKI_RECEIPTS
function worker(task, file, symbol) {
  const job = spawnSync('scripts/mki', [task, file, symbol], {
    encoding: 'utf8',
    maxBuffer: 4e6,
    timeout: 360000,
  })
  if (job.status !== 0)
    throw new Error(
      task +
        ' ' +
        file +
        '\n' +
        [job.stdout, job.stderr, job.error].filter(Boolean).join('\n').slice(0, 1600),
    )
  const result = JSON.parse(job.stdout)
  if (!result.ok || result.sourceHash !== hash(readFileSync(file)))
    throw new Error('Worker rejected ' + file)
  if (result.binary && hash(Buffer.from(result.binary, 'base64')) !== result.binaryHash)
    throw new Error('Bad binary')
  if (
    task === 'compile' &&
    (!result.certificate || hash(Buffer.from(result.certificate, 'base64')) !== result.certificateHash)
  )
    throw new Error('Bad certificate')
  return { ...result, source: read(file) }
}
const records = []
for (const [key, title, symbol, statement] of models) {
  const lean = worker('lean', 'proofs/' + key + '.lean', symbol)
  const antt = worker('antt', 'proofs/' + key + '.antt', symbol)
  console.log(key, lean.log, antt.log.slice(0, 120))
  let bridge
  if (cache && existsSync(path.join(cache, key + '.json'))) {
    bridge = JSON.parse(read(path.join(cache, key + '.json')))
    if (bridge.sourceHash !== lean.sourceHash || bridge.task !== 'translate')
      throw new Error('Stale translation input')
  } else {
    bridge = worker('translate', 'proofs/' + key + '.lean', symbol)
    if (cache) {
      mkdirSync(cache, { recursive: true })
      writeFileSync(path.join(cache, key + '.json'), JSON.stringify(bridge))
    }
  }
  if (!bridge.ok || !bridge.log.includes('PASSED:') || !bridge.log.includes(symbol))
    throw new Error('Incomplete translation for ' + key)
  delete bridge.source
  records.push({ key, title, symbol, statement, lean, antt, bridge })
}
if (!process.argv.includes('--models-only')) {
  for (const key of ['Noop', 'Counter']) {
    const symbol = 'Examples.' + key + '.entrypoint'
    const lean = worker('compile', 'proofs/programs/' + key + '.lean', symbol)
    console.log(key, lean.binaryHash)
    records.push({
      key,
      title: 'Lean SVM · ' + key,
      symbol,
      statement:
        key === 'Noop'
          ? 'A minimal Lean program which returns success and leaves VM state unchanged in the source model.'
          : 'A checked counter with ownership, length, signature and overflow conditions. See the stated theorem assumptions in the source.',
      lean,
    })
  }
}
const payload =
  JSON.stringify({ format: 1, generated: new Date().toISOString(), versions, records }, null, 2) + '\n'
writeFileSync(out + '/index.next', payload)
renameSync(out + '/index.next', out + '/index.json')
console.log('Registry written', hash(payload))
