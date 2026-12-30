import { getAddressDecoder } from '@solana/kit'
import { metadata, origin } from './profile.ts'
import { addressBytes, bytes, recordProgram, unpack } from './record.ts'

import { networks } from './networks.ts'
const fail = (code: number) =>
  new Response(null, {
    status: code,
    headers: { 'cache-control': 'no-store', 'access-control-allow-origin': '*' },
  })
const load = async (address: string, endpoints: string[], genesis: string) => {
  for (const url of new Set(endpoints)) {
    try {
      if (!url.startsWith('https://')) continue
      const host = new URL(url).hostname
      const gap =
        host === 'solana-devnet.api.onfinality.io' ? 1050 : host === 'devnet.helius-rpc.com' ? 220 : 0
      let last = 0
      const read = async (method: string, params: unknown[] = []) => {
        for (let attempt = 0; attempt < 2; attempt++) {
          const wait = last + gap - Date.now()
          if (wait > 0) await new Promise((done) => setTimeout(done, wait))
          last = Date.now()
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
            signal: AbortSignal.timeout(6500),
            // Edge fetch supports manual redirects. Never follow a 3xx with RPC credentials.
            redirect: 'manual',
          })
          if (
            res.status === 429 &&
            gap &&
            !attempt &&
            res.headers.get('x-ratelimit-remaining-day') !== '0'
          ) {
            const delay = Number(res.headers.get('retry-after') ?? '1')
            if (!Number.isFinite(delay) || delay < 0 || delay > 2) throw Error()
            await res.body?.cancel()
            await new Promise((done) => setTimeout(done, Math.max(500, delay * 1000)))
            continue
          }
          if (!res.ok || res.redirected || res.status !== 200) throw Error()
          const body = await res.json()
          if (body.id !== 1 || body.jsonrpc !== '2.0' || body.error) throw Error()
          return body.result
        }
        throw Error()
      }
      if ((await read('getGenesisHash')) !== genesis) continue
      const { value } = await read('getAccountInfo', [
        address,
        { commitment: 'finalized', encoding: 'base64', dataSlice: { offset: 0, length: 10241 } },
      ])
      if (
        !value ||
        value.executable ||
        value.owner !== recordProgram ||
        value.data?.[1] !== 'base64' ||
        value.data[0].length > 13656
      )
        return null
      const data = bytes(value.data[0])
      unpack(data)
      return data
    } catch {
      /* Never expose credential-bearing URLs, RPC errors or invalid account data. */
    }
  }
  throw Error('Record temporarily unavailable.')
}
export async function tokenMetadata(request: Request, endpoints?: string[]) {
  const path = new URL(request.url).pathname
  const parts = /^\/[mt]\/([a-zA-Z0-9_-]{43})(\.webp)?$/.exec(path)
  if (!parts) return fail(404)
  if (!['GET', 'HEAD'].includes(request.method)) return fail(405)
  const [, id, image] = parts
  const chain = path.startsWith('/t/') ? networks.mainnet : networks.devnet
  let address: string
  try {
    address = getAddressDecoder().decode(addressBytes(id))
  } catch {
    return fail(404)
  }
  try {
    const data = await load(address, endpoints ?? [chain.backup, chain.url], chain.genesis)
    if (!data) return fail(404)
    const p = unpack(data)
    if (image && !p.image) return fail(404)
    const body = image
      ? new Uint8Array(bytes(p.image))
      : JSON.stringify(metadata(p, origin + chain.metadata + id))
    return new Response(request.method === 'HEAD' ? null : body, {
      headers: {
        'content-type': image ? 'image/webp' : 'application/json; charset=utf-8',
        'access-control-allow-origin': '*',
        'cache-control': 'public, max-age=900',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
        'referrer-policy': 'no-referrer',
        'x-robots-tag': 'noindex',
        'cross-origin-resource-policy': 'cross-origin',
      },
    })
  } catch {
    return fail(503)
  }
}
