// Only run this CLI against a trusted checkout. Cargo can execute build scripts.
// No source code or Cargo command is accepted from a browser request.
import {
  realpathSync,
  readFileSync,
  readdirSync,
  statSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { manifest, nativeResult, sourcePath } from '../src/native-build.ts'
import { digest } from '../src/engine.ts'
const str = { type: 'string' }
const { values: v } = parseArgs({
  options: { source: str, project: str, manifest: str, out: str, program: str },
})
if (!v.project || !v.out)
  throw Error(
    'Use --project <trusted-root> [--manifest programs/my-program/Cargo.toml] [--program name] --out <new.json>',
  )
const root = realpathSync(v.project),
  file = realpathSync(join(root, v.manifest || 'Cargo.toml'))
if (relative(root, file).startsWith('..') || !file.endsWith('/Cargo.toml'))
  throw Error('Invalid project manifest.')
const files = () => {
  const list = Object.create(null)
  function walk(dir) {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (['.git', 'target', '.anchor', 'node_modules', '.tools', '.build'].includes(f.name)) continue
      const full = join(dir, f.name),
        k = relative(root, full)
      if (f.isSymbolicLink()) throw Error('Remove symlinks before building.')
      if (f.isDirectory()) walk(full)
      else if (f.isFile() && sourcePath(k)) {
        if (statSync(full).size > 8388608) throw Error('File too large.')
        list[k] = readFileSync(full)
      }
    }
  }
  walk(root)
  return list
}
const src = files(),
  { source } = await manifest(src)
if (v.source && v.source !== source) throw Error('The approved workspace differs from the browser files.')
const tmp = mkdtempSync(join(tmpdir(), 'genesis-sbf-'))
const version = execFileSync('cargo-build-sbf', ['--version'], { encoding: 'utf8' }).trim()
try {
  let log = ''
  const compile = async () => {
    try {
      log = execFileSync(
        'cargo-build-sbf',
        ['--offline', '--manifest-path', file, '--sbf-out-dir', tmp, '--', '--locked'],
        {
          cwd: root,
          timeout: 600000,
          encoding: 'utf8',
          maxBuffer: 8000000,
          stdio: ['ignore', 'pipe', 'inherit'],
        },
      )
    } catch {
      throw Error('SBF compilation failed. Ensure cargo fetch --locked and tool installation completed.')
    }
    const files = readdirSync(tmp).filter(
      (k) => k.endsWith('.so') && (!v.program || k === v.program + '.so'),
    )
    if (files.length !== 1) throw Error('Select one program with --program NAME.')
    const path = join(tmp, files[0]),
      so = readFileSync(path)
    rmSync(path)
    return { name: files[0], hash: await digest(so), elf: so.toString('base64') }
  }
  const one = await compile(),
    two = await compile()
  if (one.hash !== two.hash || one.name !== two.name) throw Error('Repeated outputs differ.')
  const artifact = { format: 'mki.sbf/1', source, version, ...one, log: log.slice(-2000) }
  await nativeResult(files(), artifact)
  writeFileSync(resolve(v.out), JSON.stringify(artifact), { flag: 'wx', mode: 0o600 })
  console.log(one.name, one.hash)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
