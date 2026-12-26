// Private to the offline runner. Public, reproducible fixture keys have no use outside LiteSVM.
import { Keypair } from '@solana/web3.js'
import { runSuite } from './vm.mjs'
import { digest } from './prove.mjs'
import { parseClaim, testWitness } from './models.mjs'

export function sequence(profile, initial, replacement, checkpoint, claim) {
  let nonce = 0,
    active = false,
    start,
    instruction
  const steps = [],
    addresses = new Set()
  function snapshot(vm) {
    return [...addresses].sort().map((address) => {
      const a = vm.getAccount(address)
      if (!a.exists) return { address, absent: true }
      const data = Buffer.from(a.data)
      return {
        address,
        owner: a.programAddress,
        executable: a.executable,
        lamports: String(a.lamports),
        size: data.length,
        data: data.toString('base64'),
        sha256: digest(data),
      }
    })
  }
  const result = runSuite(
    { profile, binary: initial },
    {
      key: () =>
        Keypair.fromSeed(
          Buffer.from(digest('MKI LiteSVM fixture only / ' + profile + ' / ' + nonce++), 'hex'),
        ),
      before(vm, pid, label, ix, payer) {
        addresses.add(payer.toBase58())
        for (const k of ix.keys) if (k.isWritable || k.isSigner) addresses.add(k.pubkey.toBase58())
        if (label === checkpoint) {
          start = snapshot(vm)
          vm.addProgram(pid, Buffer.from(replacement, 'base64'))
          active = true
        }
        if (active)
          instruction = {
            label,
            program: ix.programId.toBase58(),
            keys: ix.keys.map((k) => [k.pubkey.toBase58(), k.isSigner, k.isWritable]),
            data: ix.data.toString('base64'),
            payer: payer.toBase58(),
            before: snapshot(vm),
          }
      },
      after(vm, c, wireBytes) {
        if (active)
          steps.push({
            ...instruction,
            wireBytes,
            units: c.units,
            simulationUnits: c.simulationUnits,
            observed: c.observed,
            pass: c.pass,
            after: snapshot(vm),
          })
      },
    },
  )
  // Do not include logs, blockhashes, signatures, environment or timing in a replay.
  for (const c of result.cases) {
    c.logs = []
    c.explanation = ''
  }
  if (result.error) result.error = 'Suite stopped early.'
  if (!replacement) return result
  return {
    programId: result.programId,
    start,
    steps,
    values: result.values,
    checks: result.checks,
    pass: result.pass,
    witness: testWitness(parseClaim(claim), result.values),
  }
}
