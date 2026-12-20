import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createMki } from '../src/mki-sdk.ts'
let base = process.env.TEST_ENDPOINT,
  server
if (!base) {
  process.env.MKI_PUBLIC_READS = '1'
  process.env.MKI_DATA_DIR = ':memory:'
  const { handle } = await import('../lab/server.mjs')
  server = createServer(handle).listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port
}
const client = new Client({ name: 'mki-check', version: '0.5.0' }, { capabilities: {} })
const address = 'AFTvzSSvefzUSKLEouedr2RBiitVyoeoAx5h16n6JnkC'
const api = createMki({ base })
try {
  await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp')))
  const { tools } = await client.listTools()
  assert.equal(tools.length, 9)
  assert(tools.every((t) => t.annotations.readOnlyHint))
  const run = async (name, args = {}) => {
    const out = await client.callTool({ name, arguments: args })
    assert(!out.isError, JSON.stringify(out.content).slice(0, 160))
    const value = JSON.parse(out.content[0].text)
    assert.deepEqual(out.structuredContent, value)
    return value
  }
  assert.equal((await run('about')).version, '0.5.0')
  const results = await run('search_projects', { q: 'unlock' })
  assert(results.items.every((x) => x.status === 'approved'))
  const example = results.items.find((item) => item.address === address)
  assert.equal((await run('get_project', { id: example.id })).address, address)
  assert.equal((await api.project(example.id)).address, address)
  await Promise.all([
    (async () => {
      const c = await run('get_cluster_status', { cluster: 'devnet' })
      assert(c.active > 0 && c.history.length > 0)
      const votes = await run('get_validators', { cluster: 'devnet', status: 'current', limit: 3 })
      assert(votes.items.length && votes.items.every((v) => !v.delinquent))
      console.log('Devnet slot', c.slot, 'vote accounts', c.active + c.delinquent)
    })(),
    (async () => {
      const c = await api.network('mainnet')
      assert(c.active > 0 && c.history.length > 0)
      assert((await run('get_client_mix', { cluster: 'mainnet' })).total > 0)
      assert((await run('get_recent_blocks', { cluster: 'mainnet' })).slots.length > 0)
      console.log('Mainnet slot', c.slot, 'samples', c.history.length)
    })(),
    (async () => {
      const info = await run('inspect_program', { address })
      assert.equal(info.accountHash.length, 64)
      assert.equal((await run('get_program_activity', { address })).address, address)
      console.log('Loader-v3 deployment inspected at slot', info.slot)
    })(),
  ])
  const closed = await fetch(base + '/v1/pending')
  assert([401, 503].includes(closed.status))
  const check = await fetch(base + '/v1/check', {
    method: 'POST',
    headers: { Origin: 'https://untrusted.invalid', 'content-type': 'application/json' },
    body: '{}',
  })
  assert.equal(check.status, 403)
  console.log(
    'All nine MCP calls via the official Streamable HTTP client, SDK reads and restricted routes passed.',
  )
} finally {
  await client.close()
  server?.close()
}
