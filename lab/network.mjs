import { PublicKey } from '@solana/web3.js'
import { createHash } from 'node:crypto'

const urls = { devnet: 'https://api.devnet.solana.com', mainnet: 'https://solana-rpc.publicnode.com' }
const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
const commitment = { commitment: 'confirmed' }
export function problem(status, message) {
  throw Object.assign(Error(message), { status })
}
export function address(value) {
  try {
    const id = new PublicKey(value)
    if (typeof value === 'string' && id.toBase58() === value) return id
  } catch {}
  problem(400, 'Use a valid Solana address.')
}
export function cluster(value) {
  if (!Object.hasOwn(urls, value)) problem(400, 'Select devnet or mainnet.')
  return value
}
export function pageSize(value, max = 100) {
  if (value === undefined) return 20
  if (!/^[1-9][0-9]{0,2}$/.test(String(value)) || +value > max)
    problem(400, 'Limit must be 1 to ' + max + '.')
  return +value
}
async function rpc(chain, method, params) {
  const response = await fetch(urls[chain], {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }),
    signal: AbortSignal.timeout(13000),
  })
  if (!response.ok) problem(503, 'Solana RPC unavailable. Retry shortly.')
  const parts = []
  let n = 0
  for await (const part of response.body) {
    n += part.length
    if (n > 6_000_000) problem(503, 'RPC result exceeded the size limit.')
    parts.push(part)
  }
  const data = JSON.parse(Buffer.concat(parts).toString('utf8'))
  if (data.error || data.result === undefined)
    problem(503, 'RPC did not return ' + method + '. Try again later.')
  return data.result
}
const pct = (a, b) => (b ? Math.round((a / b) * 10000) / 100 : 0)
const now = () => new Date().toISOString()
export function analytics(request = rpc) {
  const cache = new Map()
  let active = 0
  async function once(key, seconds, load, fresh = false) {
    const entry = cache.get(key)
    if (!fresh && entry && entry.until > Date.now()) return entry.task
    if (active >= 8) problem(503, 'Network snapshot queue is full.')
    if (cache.size >= 160) cache.delete(cache.keys().next().value)
    active++
    const task = load()
    cache.set(key, { task, until: Date.now() + seconds * 1000 })
    try {
      return await task
    } catch (e) {
      if (cache.get(key)?.task === task) cache.delete(key)
      if (e.status) throw e
      problem(503, 'Could not read a consistent Solana snapshot.')
    } finally {
      active--
    }
  }
  const get = (c, m, p = []) => request(cluster(c), m, p)
  const snapshot = (c) =>
    once('snapshot:' + c, 25, async () => {
      const [epoch, votes, samples] = await Promise.all([
        get(c, 'getEpochInfo', [commitment]),
        get(c, 'getVoteAccounts', [commitment]),
        get(c, 'getRecentPerformanceSamples', [12]),
      ])
      const rows = []
      for (const group of ['current', 'delinquent'])
        for (const v of votes[group]) {
          const credits = v.epochCredits?.find((x) => x[0] === epoch.epoch)
          rows.push({
            vote: v.votePubkey,
            identity: v.nodePubkey,
            stakeSol: v.activatedStake / 1e9,
            commission: v.commission,
            lastVote: v.lastVote,
            lag: Math.max(0, epoch.absoluteSlot - v.lastVote),
            delinquent: group === 'delinquent',
            epochCredits: credits ? credits[1] - credits[2] : null,
          })
        }
      rows.sort((a, b) => b.stakeSol - a.stakeSol)
      const stake = rows.reduce((s, r) => s + r.stakeSol, 0),
        offline = rows.filter((r) => r.delinquent)
      const offlineStake = offline.reduce((s, r) => s + r.stakeSol, 0)
      const history = samples
        .filter((s) => s.samplePeriodSecs > 0)
        .map((s) => ({
          slot: s.slot,
          seconds: s.samplePeriodSecs,
          tps: Math.round(s.numTransactions / s.samplePeriodSecs),
          nonVoteTps:
            s.numNonVoteTransactions == null
              ? null
              : Math.round(s.numNonVoteTransactions / s.samplePeriodSecs),
          slotsPerSecond: +(s.numSlots / s.samplePeriodSecs).toFixed(2),
        }))
      const summary = {
        cluster: c,
        observedAt: now(),
        slot: epoch.absoluteSlot,
        epoch: epoch.epoch,
        progressPct: pct(epoch.slotIndex, epoch.slotsInEpoch),
        active: votes.current.length,
        delinquent: offline.length,
        totalStakeSol: Math.round(stake),
        delinquentStakePct: pct(offlineStake, stake),
        topTenStakePct: pct(
          rows.slice(0, 10).reduce((s, r) => s + r.stakeSol, 0),
          stake,
        ),
        weightedCommission: stake
          ? +(rows.reduce((s, r) => s + r.stakeSol * r.commission, 0) / stake).toFixed(2)
          : 0,
        history,
      }
      return { summary, rows }
    })
  return {
    async network({ cluster: c = 'devnet' }) {
      return (await snapshot(cluster(c))).summary
    },
    async validators({ cluster: c = 'devnet', q = '', limit, status = 'all' }) {
      const count = pageSize(limit)
      if (!['current', 'delinquent', 'all'].includes(status) || typeof q !== 'string' || q.length > 44)
        problem(400, 'Invalid vote filter.')
      const { summary, rows } = await snapshot(cluster(c))
      const matches = rows.filter(
        (r) =>
          (status === 'all' || r.delinquent === (status === 'delinquent')) &&
          (!q || r.vote.includes(q) || r.identity.includes(q)),
      )
      return {
        cluster: c,
        observedAt: summary.observedAt,
        slot: summary.slot,
        count: matches.length,
        items: matches.slice(0, count),
      }
    },
    async clients({ cluster: c = 'devnet' }) {
      return once('clients:' + cluster(c), 60, async () => {
        const peers = await get(c, 'getClusterNodes'),
          counts = new Map()
        for (const v of peers) {
          const name =
            typeof v.version === 'string' && /^[\w.+-]{1,48}$/.test(v.version) ? v.version : 'Unknown'
          counts.set(name, (counts.get(name) || 0) + 1)
        }
        return {
          cluster: c,
          observedAt: now(),
          total: peers.length,
          items: [...counts]
            .map(([version, count]) => ({ version, count, sharePct: pct(count, peers.length) }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 60),
        }
      })
    },
    async blocks({ cluster: c = 'devnet' }) {
      return once('blocks:' + cluster(c), 15, async () => {
        const slot = await get(c, 'getSlot', [commitment]),
          start = Math.max(0, slot - 63)
        const slots = await get(c, 'getBlocks', [start, slot, commitment])
        return {
          cluster: c,
          observedAt: now(),
          start,
          slot,
          missing: slot - start + 1 - slots.length,
          slots: slots.reverse(),
        }
      })
    },
    async activity({ cluster: c = 'devnet', address: id }) {
      address(id)
      return once('activity:' + cluster(c) + id, 25, async () => {
        const data = await get(c, 'getSignaturesForAddress', [id, { ...commitment, limit: 20 }])
        const items = data.map((x) => ({
          signature: x.signature,
          slot: x.slot,
          failed: !!x.err,
          blockTime: x.blockTime,
        }))
        return {
          cluster: c,
          address: id,
          observedAt: now(),
          failed: items.filter((x) => x.failed).length,
          items,
        }
      })
    },
    async program({ cluster: c = 'devnet', address: id }, fresh = false) {
      const key = address(id)
      return once(
        'program:' + cluster(c) + id,
        20,
        async () => {
          const pd = PublicKey.findProgramAddressSync([key.toBuffer()], loader)[0]
          const {
            value: [program, data],
            context,
          } = await get(c, 'getMultipleAccounts', [
            [id, pd.toBase58()],
            { ...commitment, encoding: 'base64' },
          ])
          if (
            !program?.executable ||
            program.owner !== loader.toBase58() ||
            data?.owner !== loader.toBase58()
          )
            problem(404, 'Loader-v3 program not found.')
          const p = Buffer.from(program.data[0], 'base64'),
            d = Buffer.from(data.data[0], 'base64')
          if (
            p.length !== 36 ||
            p.readUInt32LE(0) !== 2 ||
            !p.subarray(4).equals(pd.toBuffer()) ||
            d.length <= 45 ||
            d.readUInt32LE(0) !== 3 ||
            d[12] > 1
          )
            problem(422, 'Inconsistent ProgramData account.')
          return {
            cluster: c,
            address: id,
            observedAt: now(),
            slot: context.slot,
            programData: pd.toBase58(),
            deployedSlot: Number(d.readBigUInt64LE(4)),
            authority: d[12] ? new PublicKey(d.subarray(13, 45)).toBase58() : null,
            capacity: d.length - 45,
            accountHash: createHash('sha256').update(d.subarray(45)).digest('hex'),
          }
        },
        fresh,
      )
    },
  }
}
