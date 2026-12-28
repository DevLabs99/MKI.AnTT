import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { digest } from '../src/engine.ts'
import { checker } from '../lab/prove.mjs'
const sources = Object.fromEntries(
  ['lean', 'antt'].map((k) => [
    k,
    readFileSync('proofs/transactions/Guard.' + k, 'utf8') +
      '\n' +
      readFileSync('proofs/pilot/Policy.' + k, 'utf8'),
  ]),
)
const models = await digest(JSON.stringify(sources))
if (!process.argv.includes('--compile-only')) {
  for (const mode of ['lean', 'antt']) {
    const r = await checker(mode, sources[mode])
    console.log(mode, r.version, r.sourceHash, r.log)
    if (!r.pass || /sorry|admit|axiom /i.test(r.source)) throw Error('Model check failed')
  }
}
if (process.argv.includes('--check')) {
  const meta = JSON.parse(readFileSync('src/pilot-build.json'))
  const elf = readFileSync('public/builds/pilot-guard.so')
  if (
    meta.version !== '1.5.0' ||
    meta.cluster !== 'devnet' ||
    meta.operators.join('\n') !== readFileSync('native/pilot-guard/operators.txt', 'utf8').trim() ||
    meta.target !== 'sbpfv3-solana-solana' ||
    elf.readUInt32LE(48) !== 3 ||
    elf.length !== meta.bytes ||
    !elf.includes(Buffer.from(models, 'hex')) ||
    meta.models !== models ||
    meta.binary !== (await digest(elf))
  )
    throw Error('Transaction build mismatch')
  // Tighten the conclusion by one unit, keeping all premises identical.
  for (const mode of ['lean', 'antt']) {
    const broken = sources[mode].replace('requested + 86400 ≤ now', 'requested + 86401 ≤ now')
    if (broken === sources[mode]) throw Error('Missing cooldown test target')
    const result = await checker(mode, broken)
    if (
      result.pass ||
      result.exitCode !== 1 ||
      !/unsolved|failed|cannot prove|counterexample|contradiction|TacticRefused|satisf/i.test(result.log)
    )
      throw Error(mode + ' expected the stronger claim to fail. ' + result.log)
    console.log(mode, 'rejected a one-unit stronger bound.')
  }
  process.exit(0)
}
const root = resolve(process.env.SBF_TOOLS ?? '.tools/sbf')
const cargo = root + '/rust/bin/cargo'
const env = { ...process.env, PATH: root + '/rust/bin:' + process.env.PATH, MKI_MODELS: models }
const crate = 'native/pilot-guard'
const compile = () => {
  execFileSync(
    cargo,
    [
      'build',
      '--manifest-path',
      crate + '/Cargo.toml',
      '--target',
      'sbpfv3-solana-solana',
      '--release',
      '--locked',
    ],
    { stdio: 'inherit', env },
  )
  const dest = crate + '/target/guard.so'
  execFileSync(root + '/llvm/bin/llvm-objcopy', [
    '--strip-all',
    crate + '/target/sbpfv3-solana-solana/release/mki_pilot_guard.so',
    dest,
  ])
  return readFileSync(dest)
}
const elf = compile()
// SBPF v3 identifies itself in ELF64 e_flags. Reject accidental legacy builds.
if (elf.readUInt32LE(48) !== 3 || !elf.includes(Buffer.from(models, 'hex')))
  throw Error('Expected an SBPF v3 image containing the checked models.')
const info = {
  version: '1.5.0',
  cluster: 'devnet',
  operators: readFileSync(crate + '/operators.txt', 'utf8')
    .trim()
    .split('\n'),
  models,
  binary: await digest(elf),
  bytes: elf.length,
  tools: 'anza-xyz/platform-tools v1.59',
  target: 'sbpfv3-solana-solana',
  lean: '4.36.0',
  antt: '3237c14',
}
console.log(info)
if (!process.argv.includes('--compile-only')) {
  execFileSync(cargo, ['clean', '--manifest-path', crate + '/Cargo.toml'], { env })
  if (!elf.equals(compile())) throw Error('Clean build differs')
  writeFileSync('public/builds/pilot-guard.so', elf)
  writeFileSync('src/pilot-build.json', JSON.stringify(info, null, 2) + '\n')
}
