import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { digest } from '../src/engine.ts'
import { checker } from '../lab/prove.mjs'
const opening = process.argv.includes('--opening')
const graduation = process.argv.includes('--graduation')
const name = opening ? 'Opening' : graduation ? 'Graduation' : 'Rules'
const manifest = opening
  ? 'src/launch/opening.json'
  : graduation
    ? 'src/launch/graduation.json'
    : 'src/launch/build.json'
const binary = opening
  ? 'public/builds/launch-guard-v3.so'
  : graduation
    ? 'public/builds/launch-guard-v2.so'
    : 'public/builds/launch-guard.so'
if (graduation) await import('./launch-rounding.mjs')
const sources = Object.fromEntries(
  ['lean', 'antt'].map((k) => [k, readFileSync('proofs/launch/' + name + '.' + k, 'utf8')]),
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
  const meta = JSON.parse(readFileSync(manifest))
  const elf = readFileSync(binary)
  if (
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
    const broken = sources[mode].replace('net - expected < partner', 'net - expected + 1 < partner')
    if (broken === sources[mode]) throw Error('Missing one-lamport test target')
    const result = await checker(mode, broken)
    if (
      result.pass ||
      result.exitCode !== 1 ||
      !/unsolved|failed|cannot prove|counterexample|contradiction|TacticRefused|satisf/i.test(result.log)
    )
      throw Error(mode + ' expected the stronger claim to fail. ' + result.log)
    console.log(mode, 'rejected a one-unit stronger bound.')
  }
  console.log('All launch models, digests and negative controls verified')
  process.exit(0)
}
const root = resolve(process.env.SBF_TOOLS ?? '.tools/sbf')
const cargo = root + '/rust/bin/cargo'
// Panic locations in dependency code include the absolute Cargo registry path.
// Normalize it to the original deployed v1 prefix for reproducible releases.
const cargoHome = resolve(process.env.CARGO_HOME || resolve(homedir(), '.cargo'))
const env = {
  ...process.env,
  PATH: root + '/rust/bin:' + process.env.PATH,
  MKI_MODELS: models,
  CARGO_ENCODED_RUSTFLAGS: '--remap-path-prefix=' + cargoHome + '=/home/agent/.cargo',
}
const crate = opening ? 'native/launch-opening' : 'native/launch-guard'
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
      ...(graduation ? ['--features', 'graduation'] : []),
    ],
    { stdio: 'inherit', env },
  )
  const dest = crate + '/target/guard.so'
  execFileSync(root + '/llvm/bin/llvm-objcopy', [
    '--strip-all',
    crate +
      '/target/sbpfv3-solana-solana/release/' +
      (opening ? 'mki_launch_opening.so' : 'mki_launch_guard.so'),
    dest,
  ])
  return readFileSync(dest)
}
const elf = compile()
// SBPF v3 identifies itself in ELF64 e_flags. Reject accidental legacy builds.
if (elf.readUInt32LE(48) !== 3 || !elf.includes(Buffer.from(models, 'hex')))
  throw Error('Expected an SBPF v3 image containing the checked models.')
const info = {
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
  writeFileSync(binary, elf)
  writeFileSync(manifest, JSON.stringify(info, null, 2) + '\n')
}
