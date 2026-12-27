import { runSuite } from './vm.mjs'
import { parseClaim, testWitness } from './models.mjs'
import { checker, digest } from './prove.mjs'
import { readFileSync } from 'node:fs'
const input = JSON.parse(readFileSync(0, 'utf8'))
const mode = input.action
try {
  if (mode === 'execution') {
    const { report } = await (
      await import('./execution.mjs')
    ).execute(input.request, { snapshot: input.snapshot, elf: Buffer.from(input.elf, 'base64') })
    process.stdout.write(JSON.stringify(report))
  } else if (mode === 'genesis') {
    const { report } = await (await import('./genesis.mjs')).genesis(input.order)
    process.stdout.write(JSON.stringify(report))
  } else {
    const result = {
      version: '0.3.0',
      action: mode,
      requestHash: digest(JSON.stringify(input)),
      generatedAt: new Date().toISOString(),
      scope: 'Checked model and sampled VM traces only. No universal bytecode or deployment proof.',
    }
    if (mode !== 'proof') {
      result.vm = runSuite(input)
      if (result.vm.binaryHash !== input.binaryHash) throw Error('Build digest mismatch')
    }
    if (mode !== 'simulate') {
      const claim = parseClaim(input.claim, input.methods)
      const lean = await checker('lean', claim.lean)
      const antt = await checker('antt', claim.antt)
      result.proof = {
        claim: input.claim,
        methods: claim.methods,
        variables: claim.variables,
        lean,
        antt,
        pass: lean.pass && antt.pass,
      }
      if (result.vm && result.vm.profile !== 'custom') result.trace = testWitness(claim, result.vm.values)
    }
    result.pass =
      !!(result.vm || result.proof) &&
      [result.vm, result.proof, result.trace].every((part) => !part || part.pass)
    process.stdout.write(JSON.stringify(result))
  }
} catch (e) {
  process.stdout.write(JSON.stringify({ error: String(e.message).slice(0, 480) }))
}
