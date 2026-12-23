#!/usr/bin/env node
// Deterministic builds by default. Only --lab sends binaries, always to loopback.
import { parseArgs } from 'node:util'
import { lstat, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { compileBytes, compilerPath } from '../src/engine.ts'
import { makeProject, sources, validatePath } from '../src/workspace.ts'
import { localWorker } from '../src/verification.ts'
import {
  binaryLimit,
  lockLimit,
  readLock,
  compareLocks,
  compareReference,
  exampleInput,
  reproduce,
  firstDifference,
  requestFor,
  review,
  suiteFor,
  suites,
} from '../src/replay.ts'
const root = new URL('../public/', import.meta.url)
const load = async (path) => JSON.parse(await readFile(new URL(path, root), 'utf8'))
const str = { type: 'string' },
  yes = { type: 'boolean' }
async function limited(file, max) {
  const info = await lstat(file)
  if (!info.isFile() || info.size > max) throw Error('Expected a regular file within the size limit.')
  return new Uint8Array(await readFile(file))
}
async function projectInput(folder, entry, lib) {
  validatePath(entry)
  if (!entry.endsWith('.rt') || !(await lstat(folder)).isDirectory())
    throw Error('Choose a project directory and a relative .rt entry.')
  const files = Object.create(null)
  let size = 0,
    scanned = 0
  async function walk(prefix) {
    for (const item of await readdir(join(folder, prefix), { withFileTypes: true })) {
      if (++scanned > 20000) throw Error('Too many directory entries.')
      if (['.git', 'node_modules', 'target', '.build', 'dist'].includes(item.name)) continue
      const path = validatePath(prefix + item.name)
      if (item.isSymbolicLink()) throw Error('Remove symbolic links from the project.')
      if (item.isDirectory()) await walk(path + '/')
      else if (item.isFile() && path.endsWith('.rt')) {
        const bytes = await limited(join(folder, path), 524288)
        size += bytes.length
        if (size > 4194304 || Object.keys(files).length >= 1200)
          throw Error('Project exceeds 4 MiB or 1,200 modules.')
        files[path] = bytes
      }
    }
  }
  await walk('')
  const p = makeProject('release', files)
  if (!Object.hasOwn(files, entry)) throw Error('Missing entry point.')
  const full = sources({ ...p, entry }, lib)
  return { name: entry, source: full['examples/' + entry], lib: full, version: '0.4.0' }
}
async function checkLab(build, profile) {
  const { body } = requestFor(build, profile)
  const r = await fetch(localWorker + '/v1/check', {
    method: 'POST',
    redirect: 'error',
    credentials: 'omit',
    headers: { Origin: 'http://127.0.0.1:5173', 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(90000),
  }).catch(() => {
    throw Error('The local transaction lab is unavailable or timed out.')
  })
  if (!r.ok) throw Error('Full transaction lab required on port 41919. HTTP ' + r.status)
  return review(build, profile, await r.json())
}
async function main() {
  const { values: v } = parseArgs({
    strict: true,
    options: {
      example: str,
      project: str,
      entry: str,
      version: str,
      all: yes,
      lock: str,
      'write-lock': str,
      artifact: str,
      lab: yes,
      suite: str,
      reference: yes,
      help: yes,
    },
  })
  if (v.help) {
    console.log(
      'node scripts/release.mjs (--example FILE | --all | --project DIR --entry FILE) [--version 0.4.0|0.1.0] [--lock FILE] [--write-lock FILE] [--artifact FILE] [--reference] [--lab [--suite NAME]]',
    )
    return
  }
  if ([v.all, v.example, v.project].filter(Boolean).length !== 1 || !!v.project !== !!v.entry)
    throw Error('Choose --example NAME, --all, or --project DIR --entry PATH.')
  if (v.all && (v.lock || v['write-lock'] || v.artifact || v.suite))
    throw Error('Use one program for a lock, artifact or explicit suite.')
  if (v.suite && (!v.lab || !suites.includes(v.suite))) throw Error('Choose --lab and a supported suite.')
  if (v.project && v.reference) throw Error('Use --lock for local projects.')
  const files = await load('engine/examples.json')
  const catalog = v.reference ? await load('proofs/replays.json') : undefined
  const baseline = v.lock
    ? await readLock(new TextDecoder('utf-8', { fatal: true }).decode(await limited(v.lock, lockLimit)))
    : undefined
  const artifact = v.artifact ? await limited(v.artifact, binaryLimit) : undefined
  const version = v.version ?? '0.4.0'
  const wasm = new Uint8Array(await readFile(new URL('engine/' + compilerPath(version), root))).buffer
  const names = v.all ? Object.keys(files.examples) : [v.example ?? v.entry]
  if (v.all && (names.length !== 18 || suites.some((s) => !names.includes('rattler_' + s + '.rt'))))
    throw Error('Expected all 18 programs and the five named suites.')
  const rows = []
  for (const name of names) {
    const input = v.project ? await projectInput(v.project, name, files.lib) : exampleInput(files, name)
    input.version = version
    const a = await compileBytes(input, wasm)
    const lock = await reproduce(a, await compileBytes(input, wasm))
    const profile = v.suite ?? suiteFor(name)
    if (v.lab && !v.all && !profile) throw Error('This program requires an explicit --suite for --lab.')
    const changes = baseline ? compareLocks(baseline, lock) : []
    const offset = artifact ? firstDifference(a.so, artifact) : null
    const row = {
      name,
      version,
      sha256: a.hash,
      inputs: lock.identity.inputHash,
      bytes: a.so.length,
      identicalBuilds: true,
      changes,
      artifactCompared: !!artifact,
      firstDifferentByte: offset,
    }
    if (catalog) {
      if (!Object.hasOwn(catalog, name)) throw Error('Missing bundled reference.')
      const ref = await compareReference(a, lock, suiteFor(name), catalog[name])
      row.referenceChanges = ref.changes
      if (suiteFor(name) && !ref.changes.length && !ref.recorded) throw Error('Missing recorded suite.')
      row.recorded = ref.recorded?.passed ?? null
    }
    if (v.lab && profile) row.live = await checkLab(a, profile)
    const blocked =
      changes.length > 0 ||
      offset !== null ||
      row.referenceChanges?.length > 0 ||
      row.recorded === false ||
      row.live?.passed === false
    row.status = blocked ? 'blocked' : row.live ? 'live_pass' : 'build_only'
    if (blocked) process.exitCode = 1
    if (!blocked && v['write-lock'])
      await writeFile(v['write-lock'], JSON.stringify(lock, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    rows.push(row)
  }
  console.log(JSON.stringify({ format: 'mki.replay-results/1', rows }, null, 2))
}
main().catch((e) => {
  console.error(JSON.stringify({ error: e.message }))
  process.exitCode = 2
})
