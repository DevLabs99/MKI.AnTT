import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
const scratch = await mkdtemp(join(tmpdir(), 'mki-clients-'))
const config = {
  cwd: scratch,
  env: {
    PATH: process.env.PATH,
    HOME: scratch,
    CODEX_HOME: join(scratch, 'codex'),
    CLAUDE_CONFIG_DIR: join(scratch, 'claude'),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    NO_PROXY: 'localhost,127.0.0.1',
    ...Object.fromEntries(
      ['NODE_EXTRA_CA_CERTS', 'HTTPS_PROXY', 'HTTP_PROXY', 'SSL_CERT_FILE']
        .filter((k) => process.env[k])
        .map((k) => [k, process.env[k]]),
    ),
  },
}
const cli = async (...args) =>
  (await promisify(execFile)(args.shift(), args, { ...config, timeout: 40000 })).stdout
let server, child
try {
  await mkdir(config.env.CODEX_HOME)
  await mkdir(config.env.CLAUDE_CONFIG_DIR)
  let base = process.env.TEST_ENDPOINT
  if (!base) {
    process.env.MKI_PUBLIC_READS = '1'
    process.env.MKI_DATA_DIR = join(scratch, 'db')
    const { handle } = await import('../lab/server.mjs')
    server = createServer(handle).listen(0, '127.0.0.1')
    await once(server, 'listening')
    base = 'http://127.0.0.1:' + server.address().port
  }
  const url = base + '/mcp'
  await cli('claude', 'mcp', 'add', '--transport', 'http', 'mki', url)
  const claude = await cli('claude', 'mcp', 'list')
  assert.match(claude, /mki:.*connected/i, claude.slice(0, 300))
  console.log('Claude Code MCP connection verified')
  await cli('codex', 'mcp', 'add', 'mki', '--url', url)
  child = spawn('codex', ['app-server', '--listen', 'stdio://'], {
    ...config,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const requests = new Map()
  let counter = 0
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++counter
      const timer = setTimeout(() => reject(Error('Timeout ' + method)), 35000)
      requests.set(id, (msg) => {
        clearTimeout(timer)
        msg.error ? reject(Error(msg.error.message)) : resolve(msg.result)
      })
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    })
  }
  createInterface({ input: child.stdout }).on('line', (line) => {
    const msg = JSON.parse(line)
    if (msg.id && requests.has(msg.id)) {
      requests.get(msg.id)(msg)
      requests.delete(msg.id)
    }
  })
  await call('initialize', {
    clientInfo: { name: 'MKIIntegration', title: 'MKI test', version: '0.5.0' },
    capabilities: { experimentalApi: true },
  })
  child.stdin.write('{"method":"initialized","params":{}}\n')
  const { data } = await call('mcpServerStatus/list', {})
  const found = data.find((entry) => entry.name === 'mki')
  assert.equal(Object.keys(found?.tools || {}).length, 9)
  assert(found.tools.get_cluster_status && found.tools.search_projects)
  console.log('Codex app-server discovered all nine hosted tools.')
} finally {
  child?.stdin.end()
  child?.kill()
  server?.close()
  await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
}
