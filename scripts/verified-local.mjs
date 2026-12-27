// Opt-in, loopback only. No ambient wallet or hosted service credentials.
import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validate } from '../src/verified.ts'

import { terms } from '../src/genesis.ts'
import { policy } from '../src/guards.ts'
const run = promisify(execFile)
const code = randomBytes(24).toString('hex')
const auth = Buffer.from('Bearer ' + code)
const origins = new Set([
  'https://mki-antt.network',
  'http://127.0.0.1:4173',
  'http://127.0.0.1:5173',
  'http://localhost:5173',
])
let busy = false

async function verify(input, signal, guards, genesis) {
  const dir = await mkdtemp(join(tmpdir(), 'mki-verified-'))
  try {
    const plan = join(dir, 'plan.json'),
      out = join(dir, 'report.json')
    await writeFile(plan, input, { mode: 0o600 })
    const { LEAN_SYSROOT, ANTT } = process.env
    try {
      await run(
        process.execPath,
        [
          fileURLToPath(
            new URL(
              genesis ? './genesis.mjs' : guards ? './guards.mjs' : './verified.mjs',
              import.meta.url,
            ),
          ),
          '--plan',
          plan,
          '--out',
          out,
        ],
        {
          timeout: 180000,
          signal,
          cwd: dir,
          env: { PATH: '/usr/bin:/bin', HOME: dir, LEAN_SYSROOT, ANTT },
        },
      )
    } catch (e) {
      if (e.code !== 1) throw Error('Native check incomplete. Check compiler inputs and native tools.')
    }
    return await readFile(out)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
const server = createServer(async (req, res) => {
  const finish = (status, message) => {
    res.writeHead(status)
    res.end(message)
  }
  res.setHeader('Cache-Control', 'no-store')
  const native = req.url === '/native' && !!process.env.MKI_PROJECT
  const execution = req.url === '/execution'
  const genesis = req.url === '/genesis'
  const guards = req.url === '/guards'
  if (
    (!native && !execution && !genesis && !guards && req.url !== '/verify') ||
    req.headers.host !== '127.0.0.1:41920' ||
    !origins.has(req.headers.origin)
  )
    return finish(403)
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin)
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
  res.setHeader('Access-Control-Allow-Private-Network', 'true')
  if (req.method === 'OPTIONS') return finish(204)
  const token = Buffer.from(req.headers.authorization || '')
  if (req.method !== 'POST' || token.length !== auth.length || !timingSafeEqual(token, auth))
    return finish(401)
  if (req.headers['content-type'] !== 'application/json') return finish(415)
  if (busy) return finish(429)
  busy = true
  const controller = new AbortController()
  res.on('close', () => controller.abort())
  try {
    const chunks = []
    let n = 0
    for await (const chunk of req) {
      n += chunk.length
      if (n > 2097152) return finish(413)
      chunks.push(chunk)
    }
    const input = Buffer.concat(chunks)
    const plan = JSON.parse(input.toString('utf8'))
    if (native) {
      if (
        Object.keys(plan).join() !== 'source' ||
        typeof plan.source !== 'string' ||
        !/^[0-9a-f]{64}$/.test(plan.source)
      )
        return finish(400)
      const dir = await mkdtemp(join(tmpdir(), 'mki-trusted-'))
      try {
        const out = join(dir, 'build.json')
        const args = [
          fileURLToPath(new URL('./compile-native.mjs', import.meta.url)),
          '--project',
          process.env.MKI_PROJECT,
          '--source',
          plan.source,
          '--out',
          out,
        ]
        if (process.env.MKI_MANIFEST) args.push('--manifest', process.env.MKI_MANIFEST)
        if (process.env.MKI_PROGRAM) args.push('--program', process.env.MKI_PROGRAM)
        await run(process.execPath, args, {
          signal: controller.signal,
          timeout: 1230000,
          maxBuffer: 8000000,
        })
        res.setHeader('Content-Type', 'application/json')
        return finish(200, await readFile(out))
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
    if (execution) {
      const { parseRequest } = await import('../src/execution.ts')
      const request = parseRequest(plan)
      const { capture } = await import('../src/market.mjs')
      const { snapshot, elf } = await capture(request, true)
      const { isolate } = await import('../lab/server.mjs')
      const r = await isolate(
        { action: 'execution', request, snapshot, elf: elf.toString('base64') },
        controller.signal,
      )
      res.setHeader('Content-Type', 'application/json')
      return finish(r.error ? 422 : 200, JSON.stringify(r))
    }
    if (genesis) terms(plan)
    else if (guards) policy(plan)
    else validate(plan)
    const report = await verify(input, controller.signal, guards, genesis)
    res.setHeader('Content-Type', 'application/json')
    finish(200, report)
  } catch {
    finish(422)
  } finally {
    busy = false
  }
})
server.requestTimeout = 15000
server.listen(41920, '127.0.0.1', () =>
  console.log('Local Verified Release pairing code (expires on exit) ' + code),
)
