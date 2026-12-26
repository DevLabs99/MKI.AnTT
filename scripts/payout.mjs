import { readFileSync, statSync } from 'node:fs'
import { audit, example, sample } from '../src/payout.ts'
try {
  const [path, ...other] = process.argv.slice(2)
  if (!path || other.length) throw Error('Use node scripts/payout.mjs --demo or supply one JSON file.')
  if (path !== '--demo' && statSync(path).size > 16 * 1024) throw Error('Maximum report size is 16 KiB.')
  const { policy, observed } =
    path === '--demo'
      ? { policy: sample, observed: example(sample, 'up') }
      : JSON.parse(readFileSync(path, 'utf8'))
  // Never trust the saved verdict. Emit only the recognized fields.
  const { total, bps, creator, treasury } = policy
  const { creatorPaid, treasuryPaid, creatorTo, treasuryTo } = observed
  const result = audit(
    { total, bps, creator, treasury },
    { creatorPaid, treasuryPaid, creatorTo, treasuryTo },
  )
  console.log(JSON.stringify(result, null, 2))
  process.exitCode = result.pass ? 0 : 1
} catch (e) {
  console.error(e.message)
  process.exitCode = 2
}
