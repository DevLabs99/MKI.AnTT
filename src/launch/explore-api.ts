// Server-only index. Only a cursor is accepted. The program, pools, RPC methods
// and outbound hosts are fixed here or derived from verified launch receipts.
import { getBase58Encoder } from '@solana/kit'
import { getVirtualPoolDecoder } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { getPoolDecoder } from '@meteora-ag/cp-amm-sdk'
import { listed, type Listing, type DirectoryPage } from './directory.ts'
import { mainnetState, originalSlot, graduationSlot } from './mainnet.ts'
import { networks } from './networks.ts'
import { acct, verifyReceipt, poolLock, type StoredAccount, type FinalizedTransaction } from './receipt.ts'
import { decodeLaunch, WSOL } from './venue.ts'

const chain = networks.mainnet
const pageSize = 12
const fail = (status: number) => new Response(null, { status, headers: { 'cache-control': 'no-store' } })
type Identity = Pick<Listing, 'mint' | 'sig' | 'name' | 'symbol' | 'uri' | 'created' | 'slot'> & {
  terms: Awaited<ReturnType<typeof verifyReceipt>>['terms']
  amm: string
}
type Row = { listing: Listing; pools: string[] }
type Entry = { signature: string; slot: number; err: unknown; blockTime: number | null }
const identities = new Map<string, Identity>()
const pages = new Map<string, DirectoryPage>()
let active = 0
// Limit the paid fallback separately from the public providers. No sessions
// or untrusted headers are required to view a public listing.
let period = 0,
  spent = 0
function reserveRead() {
  const minute = Math.floor(Date.now() / 60000)
  if (minute !== period) {
    period = minute
    spent = 0
  }
  if (++spent > 180) throw Error('Fallback busy')
}
const validCursor = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[1-9A-HJ-NP-Za-km-z]{80,88}$/.test(v) &&
  getBase58Encoder().encode(v).length === 64

function remember<T>(cache: Map<string, T>, k: string, value: T, limit: number) {
  if (cache.size >= limit) cache.delete(cache.keys().next().value!)
  cache.set(k, value)
}
async function readJson(url: string, init: RequestInit, timeout: number) {
  const res = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeout) })
  if (!res.ok || Number(res.headers.get('content-length') ?? 0) > 2_000_000) {
    await res.body?.cancel()
    throw Error('Read unavailable')
  }
  return res.json()
}
function reader(helius?: string) {
  const sources: string[] = [chain.url, chain.backup]
  if (helius) {
    const u = new URL(helius)
    if (
      u.protocol === 'https:' &&
      !u.port &&
      !u.username &&
      !u.password &&
      !u.hash &&
      ['mainnet.helius-rpc.com', 'rpc.helius.xyz'].includes(u.hostname)
    )
      sources.push(helius)
  }
  let preferred = 0
  const verified = new Set<number>()
  const call = async (i: number, method: string, params: unknown[]) => {
    if (sources[i] === helius) reserveRead()
    const response = await readJson(
      sources[i],
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      },
      6000,
    )
    if (response?.id !== 1 || response.jsonrpc !== '2.0' || response.error || response.result == null)
      throw Error('Invalid mainnet response')
    return response.result
  }
  const read = async (
    method: 'getSignaturesForAddress' | 'getTransaction' | 'getMultipleAccounts',
    params: unknown[],
  ) => {
    const first = preferred
    for (let offset = 0; offset < sources.length; offset++) {
      const i = (first + offset) % sources.length
      try {
        if (!verified.has(i)) {
          if ((await call(i, 'getGenesisHash', [])) !== chain.genesis) continue
          verified.add(i)
        }
        const result = await call(i, method, params)
        preferred = i
        return result
      } catch {
        /* No upstream error or provider URL reaches a client. */
      }
    }
    throw Error('Mainnet unavailable')
  }
  const multiple = async (keys: string[], minContextSlot = 0, headerOnly = false) => {
    const r = await read('getMultipleAccounts', [
      keys,
      {
        commitment: 'finalized',
        encoding: 'base64',
        minContextSlot,
        ...(headerOnly ? { dataSlice: { offset: 0, length: 45 } } : {}),
      },
    ])
    if (
      !Number.isSafeInteger(r.context?.slot) ||
      r.context.slot < minContextSlot ||
      !Array.isArray(r.value) ||
      r.value.length !== keys.length
    )
      throw Error('Incomplete snapshot')
    return { accounts: (r.value as (StoredAccount | null)[]).map(acct), slot: r.context.slot as number }
  }
  return { read, multiple }
}

type Account = ReturnType<typeof acct>
export function marketRow(identity: Identity, accounts: Account[]): Row {
  const { terms, amm, ...summary } = identity
  const [cfg, curve, mint, pool] = accounts
  const state = decodeLaunch(cfg, curve, mint, terms)
  if (state.migrated) poolLock(pool, terms.mint, terms)
  // Both MKI venues quote token A in native WSOL units with a Q64.64 sqrt price.
  // The mint's current raw supply accounts for burns. Convert to SOL only once.
  const dbc = getVirtualPoolDecoder().decode(curve!.data).poolState
  const finished = Number(dbc.finishCurveTimestamp)
  const recent = finished <= 0 || finished * 1000 >= Date.now() - 86400000
  const sqrt = state.migrated ? getPoolDecoder().decode(pool!.data).sqrtPrice : dbc.sqrtPrice
  if (sqrt <= 0n) throw Error('Missing price')
  const capSol = Number((sqrt * sqrt * state.supply + (1n << 127n)) >> 128n) / 1e9
  const target = Number(terms.threshold) / 1e9
  return {
    listing: {
      ...summary,
      capSol,
      capUsd: null,
      target,
      raised: state.migrated ? target : Number(state.quote) / 1e9,
      graduated: state.migrated,
      volume: null,
      artwork: null,
    },
    pools: state.migrated ? (recent ? [terms.pool, amm] : [amm]) : [terms.pool],
  }
}

type Pair = {
  chainId: string
  pairAddress: string
  baseToken: { address: string }
  quoteToken: { address: string }
  volume?: { h24: number }
  info?: { imageUrl?: string }
  priceNative?: string
  priceUsd?: string
}
const positive = (v: number) => Number.isFinite(v) && v > 0
function image(url?: string) {
  if (!url) return null
  try {
    const u = new URL(url)
    if (!u.username && !u.password && u.origin === 'https://cdn.dexscreener.com' && url.length < 600)
      return u.href
  } catch {
    /* Untrusted metadata is never fetched on this server. */
  }
  return null
}
export async function enrich(rows: Row[]) {
  if (!rows.length) return
  const ids = rows.flatMap((r) => r.pools)
  const [rates, feed] = await Promise.all([
    readJson(
      'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true',
      {},
      4800,
    ).catch(() => null),
    readJson('https://api.dexscreener.com/latest/dex/pairs/solana/' + ids.join(','), {}, 4000).catch(
      () => null,
    ),
  ])
  const pairs: Pair[] = Array.isArray(feed?.pairs) ? feed.pairs : []
  const sol = rates?.solana
  for (const { listing: t, pools } of rows) {
    const matches = pools.map((id) =>
      pairs.find(
        (p) =>
          p?.chainId === 'solana' &&
          p.pairAddress === id &&
          p.baseToken?.address === t.mint &&
          p.quoteToken?.address === WSOL,
      ),
    )
    const current = matches.at(-1)
    const usd =
      positive(sol?.usd) && Math.abs(Date.now() / 1000 - sol.last_updated_at) < 300
        ? sol.usd
        : Number(current?.priceUsd) / Number(current?.priceNative)
    if (positive(usd) && Number.isFinite(t.capSol * usd)) t.capUsd = t.capSol * usd
    t.artwork = image(current?.info?.imageUrl)
    // Include both venues over the migration window. Never report a partial
    // total or treat an unindexed pool as zero volume.
    const volumes = matches.map((p) => p?.volume?.h24)
    if (volumes.every((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0))
      t.volume = volumes.reduce((sum, v) => sum + v, 0)
  }
}

async function loadPage(before: string, helius?: string): Promise<DirectoryPage> {
  const { read, multiple } = reader(helius)
  const proof = await mainnetState(multiple)
  if (!proof.deployedSlot) throw Error('Missing mainnet guard')
  const history: Entry[] = await read('getSignaturesForAddress', [
    chain.program,
    {
      commitment: 'finalized',
      minContextSlot: proof.slot,
      limit: pageSize,
      ...(before ? { before } : {}),
    },
  ])
  if (
    !Array.isArray(history) ||
    history.length > pageSize ||
    history.some(
      (e) =>
        !validCursor(e.signature) ||
        !Number.isSafeInteger(e.slot) ||
        e.signature === before ||
        e.err === undefined,
    )
  )
    throw Error('Invalid guard history')
  const end = history.at(-1)
  const next = history.length === pageSize && end && end.slot > originalSlot ? end.signature : null
  const candidates = history.filter(
    (e) =>
      e.err === null &&
      e.slot > originalSlot &&
      e.slot !== graduationSlot &&
      e.slot !== proof.deployedSlot &&
      listed(e.signature),
  )
  const identify = async (e: Entry): Promise<Identity | null> => {
    const sig = e.signature
    const cached = identities.get(sig)
    if (cached?.slot === e.slot) return cached
    const tx: FinalizedTransaction = await read('getTransaction', [
      sig,
      { encoding: 'base64', commitment: 'finalized', maxSupportedTransactionVersion: 0 },
    ])
    if (tx.slot !== e.slot || tx.meta?.err !== null || tx.transaction?.[1] !== 'base64')
      throw Error('Incomplete transaction')
    // The guard can appear in an unrelated account list. Only a byte-for-byte
    // reconstructed successful launch with the correct guard version qualifies.
    const verified = await verifyReceipt('mainnet', sig, tx, {
      generation: proof.generation,
      deployedSlot: proof.deployedSlot!,
    }).catch(() => null)
    if (!verified || !listed(sig, verified.terms.mint)) return null
    const { terms, amm } = verified
    const { name, symbol, uri, mint } = terms
    const created = tx.blockTime ?? e.blockTime
    const item = {
      terms,
      amm,
      name,
      symbol,
      uri,
      mint,
      sig,
      slot: e.slot,
      created: created && Number.isSafeInteger(created) ? created * 1000 : null,
    }
    remember(identities, sig, item, 1024)
    return item
  }
  const verified: Identity[] = []
  let incomplete = false
  for (let i = 0; i < candidates.length; i += 3) {
    for (const settled of await Promise.allSettled(candidates.slice(i, i + 3).map(identify))) {
      if (settled.status === 'rejected') incomplete = true
      else if (settled.value) verified.push(settled.value)
    }
  }
  const rows: Row[] = []
  for (let i = 0; i < verified.length; i += 2) {
    const group = verified.slice(i, i + 2)
    try {
      const { accounts } = await multiple(
        group.flatMap((t) => [t.terms.config, t.terms.pool, t.mint, t.amm]),
        Math.max(proof.slot, ...group.map((t) => t.slot)),
      )
      for (const [j, t] of group.entries()) {
        try {
          rows.push(marketRow(t, accounts.slice(j * 4, j * 4 + 4)))
        } catch {
          incomplete = true
        }
      }
    } catch {
      incomplete = true
    }
  }
  if (incomplete && !rows.length) throw Error('Market snapshot incomplete')
  await enrich(rows)
  return { launches: rows.map((r) => r.listing), next, observed: Date.now(), incomplete }
}

export async function exploreApi(request: Request, helius?: string) {
  const url = new URL(request.url)
  if (request.method !== 'GET') return fail(405)
  const before = url.searchParams.get('before') ?? ''
  if (
    url.pathname !== '/api/launches' ||
    (url.search && (!validCursor(before) || url.search !== '?before=' + before))
  )
    return fail(400)
  const send = (page: DirectoryPage) =>
    Response.json(page, {
      headers: {
        'cache-control': page.incomplete ? 'no-store' : 'public, max-age=8, s-maxage=15',
        'x-content-type-options': 'nosniff',
      },
    })
  const cached = pages.get(before)
  if (cached && Date.now() - cached.observed < 12000) return send(cached)
  if (active >= 6) return fail(429)
  active++
  try {
    const page = await loadPage(before, helius)
    if (!page.incomplete) remember(pages, before, page, 96)
    return send(page)
  } catch {
    return fail(503)
  } finally {
    active--
  }
}
