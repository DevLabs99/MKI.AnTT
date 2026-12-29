import { getAddressDecoder } from '@solana/kit'
import { metadata, origin } from './profile.ts'
import { addressBytes, bytes, recordProgram, unpack } from './record.ts'

const devnet = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
const fail = (code: number) =>
  new Response(null, {
    status: code,
    headers: { 'cache-control': 'no-store', 'access-control-allow-origin': '*' },
  })
const load = async (address: string, endpoints: string[]) => {
  for (const url of new Set(endpoints)) {
    try {
      if (!url.startsWith('https://')) continue
      const read = async (method: string, params: unknown[] = []) => {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(6500),
          redirect: 'error',
        })
        if (!res.ok) throw Error()
        const body = await res.json()
        if (body.id !== 1 || body.jsonrpc !== '2.0' || body.error) throw Error()
        return body.result
      }
      if ((await read('getGenesisHash')) !== devnet) continue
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
export async function tokenMetadata(
  request: Request,
  endpoints: string[] = ['https://solana-devnet.api.onfinality.io/public', 'https://api.devnet.solana.com'],
) {
  const path = new URL(request.url).pathname
  const parts = /^\/m\/([a-zA-Z0-9_-]{43})(\.webp)?$/.exec(path)
  if (!parts) return fail(404)
  if (!['GET', 'HEAD'].includes(request.method)) return fail(405)
  const [, id, image] = parts
  let address: string
  try {
    address = getAddressDecoder().decode(addressBytes(id))
  } catch {
    return fail(404)
  }
  try {
    const data = await load(address, endpoints)
    if (!data) return fail(404)
    const p = unpack(data)
    if (image && !p.image) return fail(404)
    const body = image ? new Uint8Array(bytes(p.image)) : JSON.stringify(metadata(p, origin + '/m/' + id))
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
