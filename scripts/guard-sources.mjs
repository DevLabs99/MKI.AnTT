import { readFileSync, writeFileSync } from 'node:fs'
import { strictEqual } from 'node:assert'
const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const claim = (lang) => read('proofs/Payout.' + lang) + read('proofs/guards/Claim.' + lang)
const model = { program: read('lab/fixtures/guard.rt'), lean: claim('lean'), antt: claim('antt') }
const serialized = JSON.stringify(model, null, 2) + '\n'
if (process.argv[2] === '--write')
  writeFileSync(new URL('../src/guard-source.json', import.meta.url), serialized)
else strictEqual(read('src/guard-source.json'), serialized, 'Guard sources out of date')
