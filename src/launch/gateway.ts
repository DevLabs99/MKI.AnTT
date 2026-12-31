// Server only. No endpoint, user credentials, headers, error text or redirects are
// passed through. The browser sees the same JSON-RPC shapes as the public node.
import { PublicKey } from '@solana/web3.js'
import pins from './mainnet.json' with { type: 'json' }

const site = 'https://mki-antt.network'
const headers = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' }
const fail = (status: number) => new Response(null, { status, headers })
const signature = (s: unknown) => typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{80,88}$/.test(s)
function check(ok: unknown): asserts ok {
  if (!ok) throw new TypeError('Unsupported MKI request')
}
function key(s: unknown) {
  check(typeof s === 'string' && s.length <= 44 && new PublicKey(s).toBase58() === s)
}
const integer = (v: unknown, max = Number.MAX_SAFE_INTEGER) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max
function fields(obj: unknown, allowed: string[]): asserts obj is Record<string, unknown> {
  check(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).every((k) => allowed.includes(k)),
  )
}
function options(obj: unknown, extra: string[] = []) {
  fields(obj, ['commitment', ...extra])
  check(obj.commitment === undefined || obj.commitment === 'finalized' || obj.commitment === 'confirmed')
  if ('minContextSlot' in obj) check(integer(obj.minContextSlot))
  return obj
}
function accounts(obj: unknown) {
  const opt = options(obj, ['minContextSlot', 'encoding', 'dataSlice'])
  check(opt.encoding === 'base64')
  if ('dataSlice' in opt) {
    fields(opt.dataSlice, ['offset', 'length'])
    check(opt.dataSlice.offset === 0 && integer(opt.dataSlice.length, 10241))
  }
}
const receiptOptions = { encoding: 'base64', commitment: 'finalized', maxSupportedTransactionVersion: 0 }
function validate(method: string, params: unknown[]) {
  const [a, b, c] = params,
    n = params.length
  switch (method) {
    case 'getGenesisHash':
      return check(n === 0)
    case 'getLatestBlockhash':
    case 'getBlockHeight':
    case 'getSlot':
      check(n <= 1)
      if (n) options(a)
      return
    case 'getBalance':
    case 'getMinimumBalanceForRentExemption':
      check(n === 1 || n === 2)
      if (method === 'getBalance') key(a)
      else check(integer(a, 10240))
      if (n === 2) options(b)
      return
    case 'getMultipleAccounts':
    case 'getAccountInfo':
      check(n === 2)
      if (method === 'getAccountInfo') key(a)
      else {
        check(Array.isArray(a) && a.length >= 1 && a.length <= 10)
        a.forEach(key)
      }
      return accounts(b)
    case 'getTokenAccountsByOwner':
      check(n === 3)
      key(a)
      fields(b, ['programId'])
      check(b.programId === 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
      return accounts(c)
    case 'getTransaction': {
      const opt = options(b, ['encoding', 'maxSupportedTransactionVersion'])
      return check(
        n === 2 &&
          signature(a) &&
          opt.commitment === 'finalized' &&
          opt.encoding === 'base64' &&
          opt.maxSupportedTransactionVersion === 0,
      )
    }
    case 'getSignatureStatuses':
      fields(b, ['searchTransactionHistory'])
      return check(
        n === 2 &&
          Array.isArray(a) &&
          a.length >= 1 &&
          a.length <= 16 &&
          a.every(signature) &&
          b.searchTransactionHistory === true,
      )
    case 'getFeeForMessage':
      return check(n === 2 && typeof a === 'string' && options(b).commitment === 'confirmed')
    case 'simulateTransaction': {
      const opt = options(b, ['encoding', 'sigVerify', 'accounts'])
      check(
        n === 2 &&
          typeof a === 'string' &&
          opt.commitment === 'confirmed' &&
          opt.encoding === 'base64' &&
          typeof opt.sigVerify === 'boolean',
      )
      fields(opt.accounts, ['encoding', 'addresses'])
      const addresses = opt.accounts.addresses
      check(
        opt.accounts.encoding === 'base64' &&
          Array.isArray(addresses) &&
          addresses.length >= 5 &&
          addresses.length <= 8,
      )
      addresses.forEach(key)
      return
    }
    case 'sendTransaction':
      fields(b, ['encoding', 'skipPreflight', 'preflightCommitment', 'maxRetries'])
      return check(
        n === 2 &&
          typeof a === 'string' &&
          b.encoding === 'base64' &&
          b.skipPreflight === false &&
          b.preflightCommitment === 'confirmed' &&
          b.maxRetries === 0,
      )
    default:
      throw new TypeError('Unsupported method')
  }
}

async function bounded(input: Request | Response, max: number) {
  check(Number(input.headers.get('content-length') ?? 0) <= max && input.body)
  const reader = input.body.getReader(),
    decoder = new TextDecoder('utf-8', { fatal: true })
  let body = '',
    length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return body + decoder.decode()
    if ((length += value.byteLength) > max) {
      await reader.cancel()
      throw Error('Body too large')
    }
    body += decoder.decode(value, { stream: true })
  }
}
// Best-effort per-isolate limits bound bursts and memory even without an edge IP.
let minute = 0,
  total = 0,
  active = 0
const counts = new Map<string, number>()
function admit(req: Request) {
  const now = Math.floor(Date.now() / 60000)
  if (now !== minute) {
    minute = now
    total = 0
    counts.clear()
  }
  if (active >= 12 || total >= 720) return false
  const ip = req.headers.get('cf-connecting-ip') || 'unknown'
  const count = counts.get(ip) ?? 0
  if (count >= 180) return false
  counts.set(ip, count + 1)
  total++
  return true
}
let verified: { endpoint: string; until: number } | undefined
class Unavailable extends Error {}
export async function launchRpc(request: Request, endpoint?: string): Promise<Response> {
  const url = new URL(request.url)
  if (request.method !== 'POST') return fail(405)
  if (
    url.origin !== site ||
    url.pathname !== '/api/launch-rpc' ||
    url.search ||
    request.headers.get('origin') !== site ||
    (request.headers.get('sec-fetch-site') ?? 'same-origin') !== 'same-origin'
  )
    return fail(403)
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return fail(415)
  if (!endpoint) return fail(503)
  if (!admit(request)) return fail(429)
  active++
  try {
    const provider = new URL(endpoint)
    if (
      provider.protocol !== 'https:' ||
      provider.username ||
      provider.password ||
      provider.port ||
      provider.hash ||
      !['mainnet.helius-rpc.com', 'rpc.helius.xyz'].includes(provider.hostname)
    )
      return fail(503)
    const body = JSON.parse(await bounded(request, 8192))
    fields(body, ['jsonrpc', 'method', 'params', 'id'])
    const { method, params = [], id } = body
    check(
      body.jsonrpc === '2.0' &&
        typeof method === 'string' &&
        Array.isArray(params) &&
        (integer(id) || (typeof id === 'string' && /^[0-9]{1,24}$/.test(id))),
    )
    validate(method, params)
    const upstream = async (action: string, args: unknown[]) => {
      try {
        const r = await fetch(endpoint, {
          method: 'POST',
          redirect: 'manual',
          signal: AbortSignal.timeout(12000),
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id, method: action, params: args }),
        })
        if (!r.ok) {
          await r.body?.cancel()
          throw new Unavailable()
        }
        const raw = await bounded(r, 4 * 1024 * 1024)
        const value = JSON.parse(raw)
        check(value.jsonrpc === '2.0' && value.id === id)
        if (value.error) {
          const code = value.error.code === -32016 ? -32016 : -32000
          return {
            raw: JSON.stringify({
              jsonrpc: '2.0',
              id,
              error: {
                code,
                message:
                  code === -32016
                    ? 'Minimum context slot has not been reached'
                    : 'RPC rejected request. Check the receipt before retrying.',
              },
            }),
            result: undefined,
          }
        }
        check('result' in value && Object.keys(value).every((k) => ['result', 'id', 'jsonrpc'].includes(k)))
        check(!raw.includes(provider.hostname) && !raw.includes('api-key='))
        // Preserve 64-bit balances as supplied, without a lossy JSON round trip.
        return { raw, result: value.result }
      } catch {
        throw new Unavailable()
      }
    }
    const verify = async () => {
      if (verified?.endpoint === endpoint && verified.until > Date.now() && method !== 'getGenesisHash')
        return
      verified = undefined
      if ((await upstream('getGenesisHash', [])).result !== pins.genesis) throw new Unavailable()
      verified = { endpoint, until: Date.now() + 30000 }
    }
    if (['getFeeForMessage', 'simulateTransaction', 'sendTransaction'].includes(method)) {
      const { checkTransaction } = await import('./relay-policy.ts')
      await checkTransaction(method, params, request.headers, async () => {
        const sig = request.headers.get('x-mki-launch')
        check(signature(sig))
        await verify()
        const r = (await upstream('getTransaction', [sig, receiptOptions])).result
        check(r?.meta?.err === null && integer(r.slot) && r.transaction?.[1] === 'base64')
        return r.transaction[0]
      })
    }
    await verify()
    if (method === 'getGenesisHash')
      return Response.json({ id, jsonrpc: '2.0', result: pins.genesis }, { headers })
    const { raw } = await upstream(method, params)
    return new Response(raw, { headers: { ...headers, 'content-type': 'application/json' } })
  } catch (error) {
    return fail(error instanceof Unavailable ? 503 : 400)
  } finally {
    active--
  }
}
