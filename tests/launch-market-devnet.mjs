// Read-only audit of the public token profile and the wallet's two-way trades.
import assert from 'node:assert/strict'
import { PublicKey } from '@solana/web3.js'
import examples from '../src/launch/examples.json' with { type: 'json' }
import { receipt, rpc } from '../src/launch/client.ts'
import { recordProgram, unpack, link } from '../src/launch/record.ts'
import { tokenMetadata } from '../src/launch/metadata-api.ts'
import { DAMM, DBC } from '../src/launch/venue.ts'

const { profile, trading } = examples
const art = await receipt(profile.sig)
assert.equal(art.terms.mint, profile.mint)
assert.equal(art.terms.pool, profile.pool)
assert.equal(art.terms.uri, profile.uri)
assert.equal(art.launchSlot, profile.slot)
const {
  value: [storage, metadata],
} = await rpc('getMultipleAccounts', [
  [profile.record, art.terms.metadata],
  { commitment: 'finalized', encoding: 'base64' },
])
assert.equal(storage.owner, recordProgram)
assert.equal(link(new PublicKey(profile.record).toBytes()), profile.uri)
const data = unpack(Buffer.from(storage.data[0], 'base64'))
assert.equal(data.symbol, art.terms.symbol)
assert.equal(data.name, art.terms.name)
assert.equal(metadata.owner, 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s')
const mpl = Buffer.from(metadata.data[0], 'base64')
assert.equal(String(new PublicKey(mpl.subarray(33, 65))), profile.mint)
let offset = 65
const str = () => {
  const size = mpl.readUInt32LE(offset)
  offset += 4
  const s = mpl
    .subarray(offset, offset + size)
    .toString()
    .replace(/\0+$/, '')
  offset += size
  return s
}
assert.deepEqual([str(), str(), str()], [data.name, data.symbol, profile.uri])
const read = async (url) => {
  const r = process.argv.includes('--live') ? await fetch(url) : await tokenMetadata(new Request(url))
  assert.equal(r.status, 200)
  return r
}
const json = await (await read(profile.uri)).json()
assert.equal(json.external_url, data.website)
assert.equal(json.extensions.twitter, data.twitter)
assert.equal(json.image, profile.uri + '.webp')
const pic = await read(json.image)
assert.equal(pic.headers.get('content-type'), 'image/webp')
assert.equal(Buffer.from(await pic.arrayBuffer()).toString('base64'), data.image)
console.log('Verified immutable SPL Record, Metaplex URI, site, X, JSON and every artwork byte.')
const r = await receipt(trading.launch.sig)
assert.equal(r.launchSlot, trading.launch.slot)
assert(r.current.migrated && r.amm)
const actor = r.terms.creator
let lastSlot = r.launchSlot
for (const [name, action] of Object.entries(trading).slice(1)) {
  const result = await rpc('getTransaction', [
    action.sig,
    { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 0 },
  ])
  assert.equal(result.meta.err, null)
  assert.equal(result.slot, action.slot)
  assert(result.slot > lastSlot)
  lastSlot = result.slot
  const { accountKeys, instructions } = result.transaction.message
  assert.equal(accountKeys[0], actor)
  const isAmm = name.startsWith('pool')
  const ix = instructions.find((i) => accountKeys[i.programIdIndex] === (isAmm ? DAMM : DBC))
  assert(ix?.accounts.map((i) => accountKeys[i]).includes(isAmm ? r.amm : r.terms.pool))
  if (name === 'graduate') {
    assert(accountKeys.includes(r.amm))
    console.log(name, result.slot)
    continue
  }
  const m = result.meta
  const get = (items) =>
    BigInt(items.find((t) => t.mint === r.terms.mint && t.owner === actor)?.uiTokenAmount.amount || 0)
  const delta = get(m.postTokenBalances) - get(m.preTokenBalances)
  const net = m.postBalances[0] - m.preBalances[0]
  if (name.toLowerCase().endsWith('sell')) assert(delta < 0n && net > 0)
  else assert(delta > 0n && net < 0)
  console.log(name, result.slot, 'base units', delta, 'net lamports', net)
}
console.log('Verified creator buy, repeat buy, sale, reserve fill, graduation and both pool trades.')
