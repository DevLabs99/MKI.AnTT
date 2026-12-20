import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
const secret = () => randomBytes(32).toString('hex')
const preview = 'https://preview.example.org'
const outsider = 'https://other.example.org'
const proof = secret(),
  moderator = secret(),
  submission = secret()
Object.assign(process.env, {
  MKI_HOSTED: '1',
  MKI_DATA_DIR: ':memory:',
  MKI_ORIGINS: preview,
  MKI_ACCESS_CODE: proof,
  MKI_PUBLIC_READS: '1',
  MKI_DIRECTORY_CODE: moderator,
  MKI_SUBMIT_CODE: submission,
})
const { handle } = await import('../lab/server.mjs')
const server = createServer(handle).listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port
async function check(path, status, { origin = preview, method = 'GET', token, body, allow } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (origin) headers.Origin = origin
  if (token) headers.Authorization = 'Bearer ' + token
  const res = await fetch(base + path, { method, headers, body })
  const result = await res.text()
  assert.equal(res.status, status, path + ' ' + result.slice(0, 150))
  if (allow !== undefined) assert.equal(res.headers.get('access-control-allow-origin'), allow)
  for (const code of [moderator, submission, proof]) assert(!result.includes(code))
  return result ? JSON.parse(result) : null
}
try {
  const health = await check('/health', 200)
  assert(health.ready && health.publicReads && health.protected && health.version === '0.5.0')
  await check('/v1/projects', 200, { origin: outsider, allow: '*' })
  await check('/v1/submit', 403, { origin: outsider, method: 'OPTIONS', allow: null })
  await check('/v1/submit', 204, { method: 'OPTIONS', allow: preview })
  await check('/v1/submit', 401, { token: proof, method: 'POST', body: '{}' })
  await check('/v1/submit', 400, { token: submission, method: 'POST', body: '{}' })
  await check('/v1/pending', 401, { token: submission })
  await check('/v1/pending', 401, { token: proof })
  await check('/v1/pending', 403, { token: moderator, origin: outsider, allow: null })
  await check('/v1/pending', 200, { token: moderator, origin: null })
  await check('/v1/moderate', 401, { token: submission, method: 'POST', body: '{}' })
  await check('/mcp', 403, { origin: outsider, allow: null, method: 'POST', body: '{}' })
  await check('/mcp', 405, { origin: null })
  await check('/mcp', 202, {
    origin: null,
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  })
  await check('/mcp', 413, { origin: null, method: 'POST', body: 'x'.repeat(20000) })
  await check('/v1/check', 403, { origin: outsider, allow: null, method: 'POST', token: proof, body: '{}' })
  await check('/v1/check', 401, { origin: preview, method: 'POST', token: moderator, body: '{}' })
  await check('/v1/check', 400, { origin: preview, method: 'POST', token: proof, body: '{}' })
  console.log(
    'Hosted configuration passed public REST CORS, role separation, private job auth, MCP origin and body limits.',
  )
} finally {
  server.close()
}
