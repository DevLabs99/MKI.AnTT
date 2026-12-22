// Optional loopback service for the public tools kit. The full private lab already handles these jobs.
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, mkdir, rm, writeFile, access } from 'node:fs/promises'
import { models, parseClaim } from '../src/models.mjs'

const exec = promisify(execFile)
const sha = (v) => createHash('sha256').update(v).digest('hex')
if (!process.env.ANTT || !process.env.LEAN_SYSROOT)
  throw Error('Load the native tool environment first. See docs/native.md.')
const ant = resolve(process.env.ANTT)
const lib = join(ant, 'lib')
const antBin = join(ant, 'target/release/antt')
const leanBin = resolve(process.env.LEAN_SYSROOT, 'bin/lean')
await Promise.all([leanBin, antBin, join(lib, 'native')].map((x) => access(x)))
const origins = new Set(['http://localhost:5173', 'http://127.0.0.1:5173'])
const scope = 'Natural-number model only. No VM, bytecode refinement or deployment check.'
async function run(mode, source, dir) {
  const isLean = mode === 'lean'
  const file = isLean ? 'Claim.lean' : 'src/Lib.antt'
  await writeFile(join(dir, file), source)
  const start = performance.now()
  const options = {
    cwd: dir,
    env: { HOME: dir, LANG: 'C.UTF-8', PATH: '/usr/bin:/bin', LEAN_NUM_THREADS: '2' },
    timeout: 36000,
    maxBuffer: 1024 * 256,
    killSignal: 'SIGKILL',
  }
  let log = '',
    pass = false
  try {
    const output = await exec(
      isLean ? leanBin : antBin,
      isLean ? ['-E', 'hasSorry', 'Claim.lean'] : ['check', '--no-cache', 'src'],
      options,
    )
    log = output.stdout + output.stderr
    pass = true
  } catch (e) {
    if (e.killed || e.signal || e.code !== 1) throw Error('Native worker error')
    log = e.stdout + e.stderr
  }
  return {
    mode,
    pass,
    source,
    sourceHash: sha(source),
    elapsedMs: Math.round(performance.now() - start),
    log: log.replaceAll(dir, '.').replaceAll(ant, '[ANTT]').slice(0, 4096),
  }
}

let active = false
createServer(async (req, res) => {
  function send(status, out) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify(out))
  }
  if (req.headers.host !== '127.0.0.1:41919' || !origins.has(req.headers.origin))
    return send(403, { error: 'Open the local workbench on port 5173.' })
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin)
  res.setHeader('Vary', 'Origin')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  if (req.method === 'OPTIONS') return send(204, {})
  if (
    req.url !== '/v1/check' ||
    req.method !== 'POST' ||
    req.headers['content-type']?.split(';')[0] !== 'application/json'
  )
    return send(400, { error: 'This worker accepts proof jobs only.' })
  if (active) return send(429, { error: 'The checker is busy. Try again after this job finishes.' })
  let dir
  active = true
  try {
    const chunks = []
    let size = 0
    for await (const part of req) {
      size += part.length
      if (size > 8192) return send(413, { error: 'Job too large.' })
      chunks.push(part)
    }
    const body = Buffer.concat(chunks).toString('utf8')
    let job, parsed
    try {
      job = JSON.parse(body)
      if (
        job.action !== 'proof' ||
        !Object.hasOwn(models, job.profile) ||
        typeof job.profile !== 'string' ||
        typeof job.methods?.lean !== 'string' ||
        typeof job.methods?.antt !== 'string' ||
        Object.keys(job).sort().join(',') !== 'action,claim,methods,profile'
      )
        throw Error()
      parsed = parseClaim(job.claim, job.methods)
    } catch {
      return send(400, { error: 'Use a supported model proof. VM checks require the full lab.' })
    }
    dir = await mkdtemp(join(tmpdir(), 'mki-pair-'))
    await mkdir(join(dir, 'src'))
    await writeFile(
      join(dir, 'antt-project.json'),
      JSON.stringify({
        name: 'mki',
        mounts: { std: lib, native: join(lib, 'native') },
        'native-extensions': ['nat'],
      }),
    )
    const lean = await run('lean', parsed.lean, dir)
    if (res.destroyed) return
    const antt = await run('antt', parsed.antt, dir)
    const pass = lean.pass && antt.pass
    send(200, {
      version: '0.3.0',
      action: 'proof',
      pass,
      generatedAt: new Date().toISOString(),
      scope,
      requestHash: sha(body),
      proof: { pass, claim: job.claim, variables: parsed.variables, lean, antt },
    })
  } catch {
    if (!res.destroyed) send(503, { error: 'Checker interrupted or unavailable. No verdict.' })
  } finally {
    active = false
    if (dir) await rm(dir, { force: true, recursive: true }).catch(() => {})
  }
}).listen(41919, '127.0.0.1', () => console.log('MKI.AnTT · paired model proofs · http://127.0.0.1:41919'))
