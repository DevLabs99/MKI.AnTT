import { normalize, origin, type Profile } from './profile.ts'
import { networks, type Network } from './networks.ts'
export const recordProgram = 'recr1L3PCGKLbckBqMNcJhuuyU1zgo8nBhfLVsJNwr5'
export const header = 33
const tag = [77, 75, 73, 76, 1] // MKIL, encoding v1
export const as64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
export const bytes = (text: string) => Uint8Array.from(atob(text), (s) => s.charCodeAt(0))
export function link(record: Uint8Array, network: Network = 'devnet') {
  if (record.length !== 32) throw Error('Invalid record address.')
  return (
    origin +
    networks[network].metadata +
    as64(record).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  )
}
export function addressBytes(id: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(id)) throw Error('Invalid record reference.')
  const v = bytes(id.replace(/-/g, '+').replace(/_/g, '/') + '=')
  if (!link(v).endsWith('/' + id)) throw Error('Noncanonical record.')
  return v
}
export function pack(profile: Profile) {
  const { image, ...details } = normalize(profile)
  const data = new TextEncoder().encode(JSON.stringify(details))
  const payload = Uint8Array.of(...tag, data.length & 255, data.length >> 8, ...data, ...bytes(image))
  if (payload.length + header > 10240) throw Error('Shorten the description or use a smaller image.')
  return payload
}
export function unpack(account: Uint8Array) {
  if (
    account.length > 10240 ||
    account.length < header + 7 ||
    account[0] !== 1 ||
    account.subarray(1, header).some(Boolean)
  )
    throw Error('Unsealed record.')
  const data = account.subarray(header),
    end = 7 + data[5] + data[6] * 256
  if (tag.some((v, i) => data[i] !== v) || end > data.length) throw Error('Invalid record.')
  const fields = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(7, end)))
  const p = normalize({ ...fields, image: as64(data.subarray(end)) })
  const expected = pack(p)
  if (expected.length !== data.length || expected.some((v, i) => data[i] !== v))
    throw Error('Noncanonical payload.')
  return p
}
