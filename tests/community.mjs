import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { Keypair } from '@solana/web3.js'
import { createMki } from '../src/mki-sdk.ts'
import { ecosystem } from '../lab/ecosystem.mjs'
import { analytics } from '../lab/network.mjs'

const folder = await mkdtemp(join(tmpdir(), 'mki-test-'))
const token = () => randomBytes(32).toString('hex')
const moderator = token(),
  submitter = token()
const address = Keypair.generate().publicKey.toBase58()
const proposal = { name: 'Test vault', address, cluster: 'devnet', summary: 'Directory test fixture' }
let hash = '1'.repeat(64),
  calls = 0
const network = analytics(async (c, method) => {
  calls++
  if (method === 'getEpochInfo') return { epoch: 44, absoluteSlot: 88, slotIndex: 8, slotsInEpoch: 20 }
  if (method === 'getRecentPerformanceSamples')
    return [
      { slot: 85, numTransactions: 900, numNonVoteTransactions: 300, numSlots: 120, samplePeriodSecs: 60 },
    ]
  if (method === 'getVoteAccounts')
    return {
      current: [
        {
          lastVote: 87,
          votePubkey: address,
          nodePubkey: address,
          activatedStake: 90e9,
          commission: 5,
          epochCredits: [[44, 20, 10]],
        },
      ],
      delinquent: [
        { lastVote: 20, votePubkey: 'a', nodePubkey: 'b', activatedStake: 10e9, commission: 10 },
      ],
    }
  if (method === 'getSlot') return 70
  if (method === 'getBlocks') return [66, 68, 69, 70]
  if (method === 'getClusterNodes') return [{ version: '1.0' }, { version: '1.0' }, { version: null }]
  if (method === 'getSignaturesForAddress') return [{ signature: 'abc', slot: 10, err: {} }]
  throw Error('unexpected RPC')
})
network.program = async ({ cluster, address }) => ({
  cluster,
  address,
  slot: 10,
  accountHash: hash,
  authority: null,
  deployedSlot: 9,
})
const open = (publicReads = true) => ecosystem({ folder, network, moderator, submitter, publicReads })
let service = open()
const server = createServer((req, res) =>
  service.route(
    req,
    res,
    (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    },
    ['http://127.0.0.1:5173'],
  ),
).listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
const api = createMki({ base })
const post = (method, params = {}, id = 1, headers = {}) =>
  fetch(base + '/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  })
const status = (expected) => (e) => e.status === expected
try {
  assert.throws(() => createMki({ base: 'http://bad.test' }))
  assert.equal((await api.projects()).total, 4)
  await assert.rejects(api.submit(proposal, moderator), status(401))
  await assert.rejects(api.pending(submitter), status(401))
  await assert.rejects(api.submit({ ...proposal, name: '<script>' }, submitter), status(400))
  await assert.rejects(api.submit({ ...proposal, source: 'secret' }, submitter), status(400))
  await assert.rejects(api.submit({ ...proposal, address: 'x' }, submitter), status(400))
  const created = await api.submit(proposal, submitter)
  await assert.rejects(api.submit(proposal, submitter), status(409))
  assert.equal((await api.projects({ q: 'vault' })).total, 0)
  await assert.rejects(api.project(created.id), status(404))
  assert.equal((await api.pending(moderator)).total, 1)
  await assert.rejects(api.moderate(created.id, 'approve', submitter), status(401))
  hash = '2'.repeat(64)
  await assert.rejects(api.moderate(created.id, 'approve', moderator), status(409))
  await api.moderate(created.id, 'reject', moderator)
  const next = await api.submit(proposal, submitter)
  await api.moderate(next.id, 'approve', moderator)
  await assert.rejects(api.moderate(next.id, 'approve', moderator), status(409))
  service.close()
  service = open()
  assert.equal((await api.projects({ q: 'TEST VAULT' })).total, 1)
  assert.equal((await api.project(next.id)).snapshot.accountHash, hash)
  assert.equal((await api.pending(moderator)).total, 0)
  assert.equal((await api.projects({ offset: 4, limit: 2 })).items.length, 1)
  await api.moderate(next.id, 'withdraw', moderator)
  await assert.rejects(api.project(next.id), status(404))
  console.log(
    'SQLite restart, role separation, private submissions, duplicates, changed deployments, approval and withdrawal passed.',
  )
  const [n, v] = await Promise.all([api.network(), api.validators({ status: 'delinquent' })])
  assert.equal(calls, 3)
  assert.equal(n.delinquentStakePct, 10)
  assert.equal(n.weightedCommission, 5.5)
  assert.equal(n.history[0].nonVoteTps, 5)
  assert.equal(v.items[0].lag, 68)
  assert.equal((await api.validators({ q: address })).items[0].epochCredits, 10)
  assert.equal((await api.clients()).items[0].count, 2)
  assert.equal((await api.blocks()).missing, 60)
  assert.equal((await api.activity(address)).failed, 1)
  assert.equal((await api.about()).tools.length, 9)
  await assert.rejects(api.validators({ limit: 200 }), status(400))
  await assert.rejects(api.network('https://bad.test'), status(400))
  assert.equal((await fetch(base + '/v1/projects?status=pending')).status, 400)
  assert.equal((await fetch(base + '/v1/openapi.json')).status, 200)
  assert.equal((await post('initialize', {}, 1, { Origin: 'https://bad.test' })).status, 403)
  assert.equal((await post('tools/list', {}, 1, { 'mcp-protocol-version': 'invalid' })).status, 400)
  assert.equal(
    (await (await post('initialize', { protocolVersion: '2025-06-18' })).json()).result.protocolVersion,
    '2025-06-18',
  )
  assert.equal((await (await post('tools/list')).json()).result.tools.length, 9)
  assert.equal((await (await post('tools/call', { name: 'moderate' })).json()).error.code, -32602)
  assert.equal(
    (await (await post('tools/call', { name: 'get_project', arguments: { id: next.id } })).json()).result
      .isError,
    true,
  )
  const result = await (
    await post('tools/call', { name: 'search_projects', arguments: { q: 'counter' } })
  ).json()
  assert.equal(result.result.structuredContent.total, 1)
  service.close()
  service = open(false)
  await assert.rejects(api.projects(), status(401))
  const privateApi = createMki({ base, readCode: moderator })
  assert.equal((await privateApi.projects()).total, 4)
  let limited = false
  for (let i = 0; i < 105; i++)
    if ((await fetch(base + '/v1/about')).status === 429) {
      limited = true
      break
    }
  assert(limited)
  console.log(
    'Analytics, shared snapshots, filters, SDK, MCP, CORS, strict query validation, private mode and throttling passed.',
  )
} finally {
  server.close()
  service.close()
  await rm(folder, { recursive: true, force: true })
}
