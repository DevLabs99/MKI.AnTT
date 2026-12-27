import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ecosystem } from './ecosystem.mjs'
import { parseClaim } from './models.mjs'
const here = fileURLToPath(new URL('.', import.meta.url))
const guard = process.env.MKI_GUARD || join(here, '.isolate')
const local = !process.env.RAILWAY_ENVIRONMENT_ID && !process.env.MKI_HOSTED
const key = Buffer.from(process.env.MKI_ACCESS_CODE || '')
if (!local && key.length < 32) throw Error('Configure the private worker access code')
const allowed = (
  process.env.MKI_ORIGINS || 'http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:4173'
).split(',')
if (!local && !existsSync(guard)) throw Error('Missing process guard')
const directory = ecosystem()
const max = 760000,
  buckets = new Map()
let busy = 0
function throttle(key) {
  const now = Math.floor(Date.now() / 60000)
  if (buckets.size > 4096) for (const [k, v] of buckets) if (v.time !== now) buckets.delete(k)
  if (!buckets.has(key) && buckets.size >= 4096) return true
  const b = buckets.get(key)
  if (!b || b.time !== now) {
    buckets.set(key, { time: now, count: 1 })
    return false
  }
  return ++b.count > (local ? 180 : 18)
}
export async function isolate(input, signal) {
  const cwd = await mkdtemp(join(tmpdir(), 'mki-lab-'))
  try {
    const env = {
      PATH: '/usr/bin:/bin',
      LANG: 'C.UTF-8',
      HOME: cwd,
      TMPDIR: cwd,
      LEAN_SYSROOT: process.env.LEAN_SYSROOT,
      ANTT: process.env.ANTT,
      RAYON_NUM_THREADS: '2',
    }
    const params = ['--max-old-space-size=256', join(here, 'job.mjs')]
    const guarded = existsSync(guard)
    if (!guarded && process.platform === 'linux')
      throw Error('Build the job guard with npm run lab:prepare.')
    return await new Promise((resolve, reject) => {
      const child = spawn(
        guarded ? guard : process.execPath,
        guarded ? [process.execPath, ...params] : params,
        { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] },
      )
      let buf = '',
        err = ''
      const kill = () => {
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {}
      }
      const timer = setTimeout(kill, 79000)
      const cancel = () => kill()
      signal?.addEventListener('abort', cancel, { once: true })
      child.stdin.on('error', () => {})
      child.stdout.on('data', (chunk) => {
        buf += chunk
        if (buf.length > 260000) kill()
      })
      child.stderr.on('data', (chunk) => {
        if (err.length < 2200) err += chunk
      })
      child.on('error', () => reject(Error('Cannot start isolated job')))
      child.on('close', (code) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        if (code !== 0) {
          if (local) console.error(err)
          reject(Error('Isolated process ended early. Check the binary and resource limits.'))
          return
        }
        try {
          resolve(JSON.parse(buf))
        } catch {
          reject(Error('Invalid worker response'))
        }
      })
      child.stdin.end(JSON.stringify(input))
    })
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}
export async function handle(req, res) {
  const origin = req.headers.origin
  function finish(code, data) {
    if (res.destroyed) return
    res.writeHead(code, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      vary: 'Origin',
    })
    res.end(JSON.stringify(data))
  }
  if (origin && allowed.includes(origin)) {
    res.setHeader('access-control-allow-origin', origin)
    res.setHeader('access-control-allow-headers', 'content-type,authorization')
    res.setHeader('access-control-allow-methods', 'POST,GET,OPTIONS')
  }
  if (req.url === '/health' && req.method === 'GET')
    return finish(200, {
      version: '1.3.0',
      execution: !!(
        process.env.LEAN_SYSROOT &&
        process.env.ANTT &&
        existsSync(join(here, 'execution.mjs')) &&
        existsSync(join(here, '../public/engine/rattlec.wasm'))
      ),
      publicReads: directory.publicReads,
      ready: true,
      settlement: !!(
        process.env.LEAN_SYSROOT &&
        process.env.ANTT &&
        existsSync(join(here, 'genesis.mjs')) &&
        existsSync(join(here, '../public/engine/rattlec.wasm'))
      ),
      vm: '1.6.4',
      proofs: !!(process.env.LEAN_SYSROOT && process.env.ANTT),
      protected: !!key.length,
      isolation: existsSync(guard) ? 'network-denied child' : 'local child',
    })
  if (req.url !== '/v1/check' && (req.url === '/mcp' || req.url?.startsWith('/v1/')))
    return directory.route(req, res, finish, allowed)
  if (!allowed.includes(origin)) return finish(403, { error: 'Origin is not approved for this worker.' })
  if (req.url !== '/v1/check') return finish(404, { error: 'Unknown route' })
  if (req.method === 'OPTIONS') return finish(204, {})
  if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== 'application/json')
    return finish(415, { error: 'Send JSON with POST.' })
  if (key.length) {
    const presented = Buffer.from((req.headers.authorization || '').replace(/^Bearer /, ''))
    if (presented.length !== key.length || !timingSafeEqual(presented, key))
      return finish(401, { error: 'Enter the private staging code from Railway Variables.' })
  }
  if (busy >= 2 || throttle(String(req.headers['x-real-ip'] || req.socket.remoteAddress)))
    return finish(429, { error: 'Worker busy or rate limited. Retry in one minute.' })
  if (+(req.headers['content-length'] || 0) > max) return finish(413, { error: 'Payload too large.' })
  busy++
  const abort = new AbortController()
  res.on('close', () => abort.abort())
  try {
    let size = 0
    const chunks = []
    for await (const part of req) {
      size += part.length
      if (size > max) return finish(413, { error: 'Payload too large.' })
      chunks.push(part)
    }
    const q = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (q?.action === 'execution' || q?.action === 'quote') {
      if (Object.keys(q).length !== 2) throw Error('Unexpected job parameters.')
      const { parseRequest } = await import('../src/execution.ts')
      const request = parseRequest(q.request)
      const { capture, quote } = await import('../src/market.mjs')
      const { snapshot, elf } = await capture(request, q.action === 'execution')
      if (!elf) return finish(200, { snapshot, q: await quote(request, snapshot) })
      const r = await isolate(
        { action: 'execution', request, snapshot, elf: elf.toString('base64') },
        abort.signal,
      )
      return finish(r.error ? 422 : 200, r)
    }
    if (q?.action === 'genesis') {
      if (Object.keys(q).length !== 2) throw Error('Unexpected job parameters.')
      const { terms } = await import('../src/genesis.ts')
      terms(q.order)
      const r = await isolate(q, abort.signal)
      return finish(r.error ? 422 : 200, r)
    }
    if (!['proof', 'simulate', 'check'].includes(q?.action)) throw Error('Choose proof, simulate or check')
    if (q.action !== 'simulate') parseClaim(q.claim, q.methods)
    if (q.action !== 'proof') {
      if (
        typeof q.binary !== 'string' ||
        !/^[A-Za-z0-9+/]+=*$/.test(q.binary) ||
        !/^[0-9a-f]{64}$/.test(q.binaryHash)
      )
        throw Error('Expected a program and SHA-256 digest.')
      if (JSON.stringify(q.fixture || {}).length > 24000) throw Error('Fixture too large')
    }
    const r = await isolate(q, abort.signal)
    finish(r.error ? 422 : 200, r)
  } catch (e) {
    finish(400, { error: e instanceof SyntaxError ? 'Invalid JSON.' : String(e.message).slice(0, 200) })
  } finally {
    busy--
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || 41919)
  createServer({ requestTimeout: 15000 }, handle).listen(port, '127.0.0.1', () =>
    console.log('Lab on http://127.0.0.1:' + port),
  )
}
