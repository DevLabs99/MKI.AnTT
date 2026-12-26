import { sequence } from './sequence.mjs'
import { checker, digest } from './prove.mjs'
import { parseClaim, testWitness } from './models.mjs'
import { checkpoints, validate } from '../src/verified.ts'
import { requestFor } from '../src/replay.ts'

export async function collect(plan, pair) {
  const claims = validate(plan)
  const proofs = []
  for (const claim of claims) {
    const parsed = parseClaim(claim)
    const lean = await checker('lean', parsed.lean),
      antt = await checker('antt', parsed.antt)
    for (const c of [lean, antt]) {
      if (c.exitCode === null) throw Error('Checker interrupted or timed out.')
      if (c.pass) c.log = ''
    }
    proofs.push({
      claim,
      methods: parsed.methods,
      variables: parsed.variables,
      lean,
      antt,
      pass: lean.pass && antt.pass,
    })
  }
  function run(side) {
    const { binary, build } = pair[side]
    const vm = sequence(plan.suite, binary)
    const carry = sequence(plan.suite, pair.baseline.binary, binary, checkpoints[plan.suite], plan.claim)
    const receipts = proofs.map((proof) => {
      const { body } = requestFor(build, plan.suite, proof.claim)
      const trace = testWitness(parseClaim(proof.claim), vm.values)
      return {
        version: '0.3.0',
        action: 'check',
        requestHash: digest(body),
        generatedAt: new Date().toISOString(),
        scope: 'Model and sampled LiteSVM traces',
        vm,
        proof,
        trace,
        pass: proof.pass && vm.pass && trace.pass,
      }
    })
    return { receipts, carry }
  }
  return { baseline: run('baseline'), candidate: run('candidate') }
}
