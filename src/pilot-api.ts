// Web-standard, read-only public API shared by the web host and local preview.
// Endpoints are fixed on the server. No RPC proxy, wallet handles or signed payloads.
import {
  network,
  build,
  routes,
  pilotOrder,
  pilotQuote,
  pilotState,
  previewPilot,
  verifyPilot,
  type Order,
} from './pilot-sdk.ts'
import { pk } from './transactions.ts'
import { readFrom, type Providers } from './pilot-rpc.ts'
import { inspectPilot, pilotFeed, checkSignature } from './pilot-records.ts'
import { defaultPolicy } from './pilot-policy.ts'
const common = {
  'Access-Control-Allow-Origin': '*',
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
}
const respond = (body: unknown, status = 200) =>
  new Response(
    JSON.stringify(body, (_, n) => (typeof n === 'bigint' ? String(n) : n)),
    { status, headers: common },
  )
const fields: Record<string, string[]> = {
  manifest: [],
  status: [],
  quote: ['cluster', 'pool', 'mode', 'amount', 'tolerance'],
  policy: ['wallet'],
  preview: ['wallet', 'cluster', 'pool', 'mode', 'amount', 'tolerance'],
  receipt: ['signature'],
  activity: [],
}
// Per-instance admission control complements upstream quotas. Never retain wallet lookups.
let active = 0,
  windowStart = 0,
  count = 0
let activity: { until: number; value: Awaited<ReturnType<typeof pilotFeed>> } | undefined
export async function pilotApi(request: Request, env: Providers = {}) {
  if (request.method !== 'GET') return respond({ error: 'Read-only. Use GET.' }, 405)
  const url = new URL(request.url),
    p = url.searchParams,
    action = p.get('action') ?? 'manifest'
  if (
    url.search.length > 640 ||
    !Object.hasOwn(fields, action) ||
    [...p.keys()].some(
      (k) => p.getAll(k).length !== 1 || (k !== 'action' && !fields[action].includes(k)),
    ) ||
    fields[action].some((k) => !p.get(k))
  )
    return respond({ error: 'Invalid request. See /api/pilot for fields.' }, 400)
  if (action === 'manifest')
    return respond({
      version: network.version,
      methods: fields,
      networks: network,
      routes,
      build,
      defaultPolicy,
      units: 'SOL lamports in, USDC base units out, integer bps',
      rpc: {
        mainnet: env.MKI_HELIUS_RPC_URL ? 'dedicated with public fallback' : 'public',
        devnet: env.MKI_DEVNET_RPC_URL ? 'dedicated with public fallback' : 'public',
      },
      signing: false,
    })
  if (Date.now() - windowStart >= 60000) {
    count = 0
    windowStart = Date.now()
  }
  if (++count > 100 || active >= 6) return respond({ error: 'Busy. Retry shortly.' }, 429)
  if (action === 'activity' && activity && activity.until > Date.now()) return respond(activity.value)
  let checked = false
  active++
  try {
    const wallet = p.get('wallet')
    if (wallet) pk(wallet)
    const dev = <T>(read: Parameters<typeof readFrom<T>>[1]) =>
      readFrom('devnet', read, env).then((x) => x.result)
    if (action === 'quote' || action === 'preview') {
      const { action: _, wallet: __, ...params } = Object.fromEntries(p)
      const order = params as Order
      pilotOrder(order)
      if (action === 'preview' && order.cluster !== 'devnet')
        return respond({ error: 'Mainnet execution is locked.' }, 403)
      checked = true
      if (action === 'preview') return respond(await dev((rpc) => previewPilot(order, wallet!, rpc)))
      const { result, provider } = await readFrom(
        order.cluster,
        async (rpc) => (await pilotQuote(order, undefined, rpc)).route,
        env,
      )
      const { instruction, ...quote } = result
      return respond({ cluster: order.cluster, quote, provider, executable: false })
    }
    if (action === 'receipt') checkSignature(p.get('signature')!)
    checked = true
    if (action === 'activity') {
      const value = await dev((rpc) => pilotFeed(rpc))
      if (value.unavailable === 0) activity = { until: Date.now() + 15000, value }
      return respond(value)
    }
    if (action === 'receipt') return respond(await dev((rpc) => inspectPilot(p.get('signature')!, rpc)))
    return respond(
      await dev(async (rpc) => {
        const verified = await verifyPilot(rpc)
        const state = await pilotState(wallet ?? network.devnet.authority, rpc, verified.observedSlot)
        return wallet
          ? {
              cluster: 'devnet',
              wallet,
              address: state.address,
              policy: state.policy,
              circuit: state.circuit,
              slot: state.slot,
            }
          : {
              version: network.version,
              mainnet: network.mainnet,
              devnet: { verified, slot: state.slot, circuit: state.circuit },
            }
      }),
    )
  } catch {
    return checked
      ? respond(
          {
            error:
              'Could not verify the live request. Check the route, wallet policy or receipt and retry.',
          },
          503,
        )
      : respond({ error: 'Invalid pilot parameters.' }, 400)
  } finally {
    active--
  }
}
