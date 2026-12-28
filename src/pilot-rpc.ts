import { Connection } from '@solana/web3.js'
import { genesis, devnetConnection } from './deployment.ts'
import type { Cluster } from './chain.ts'
const mainGenesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
export type Providers = {
  MKI_HELIUS_RPC_URL?: string
  MKI_BACKUP_RPC_URL?: string
  MKI_DEVNET_RPC_URL?: string
}
export function endpoints(cluster: Cluster, env: Providers = {}) {
  if (cluster !== 'devnet' && cluster !== 'mainnet') throw Error('Unknown Solana cluster.')
  const urls =
    cluster === 'devnet'
      ? [env.MKI_DEVNET_RPC_URL, 'https://api.devnet.solana.com']
      : [
          env.MKI_HELIUS_RPC_URL,
          env.MKI_BACKUP_RPC_URL,
          'https://solana-rpc.publicnode.com',
          'https://api.mainnet-beta.solana.com',
        ]
  return [
    ...new Set(
      urls
        .filter((s): s is string => !!s)
        .map((s) => {
          const u = new URL(s)
          if (u.protocol !== 'https:' || u.username || u.password || u.hash)
            throw Error('Invalid RPC configuration.')
          return u.toString()
        }),
    ),
  ]
}
// Fail over the complete read, never splice together two bank snapshots.
// Return only a provider ordinal. An upstream exception can contain an API key.
export async function readFrom<T>(
  cluster: Cluster,
  read: (rpc: Connection) => Promise<T>,
  env: Providers = {},
  create = (url: string) =>
    new Connection(url, {
      commitment: 'confirmed',
      disableRetryOnRateLimit: true,
      fetch: (u, init) => fetch(u, { ...init, redirect: 'error', signal: AbortSignal.timeout(12000) }),
    }),
) {
  for (const [i, url] of endpoints(cluster, env).entries()) {
    try {
      const rpc = create(url)
      if ((await rpc.getGenesisHash()) !== (cluster === 'mainnet' ? mainGenesis : genesis)) continue
      return { result: await read(rpc), provider: i + 1 }
    } catch {
      /* Retry only read-only jobs on a different verified cluster endpoint. */
    }
  }
  throw Error('No verified ' + cluster + ' RPC returned a complete result.')
}
export function priorityPrice(rows: { prioritizationFee: number }[]) {
  const fees = rows
    .slice(-80)
    .map((x) => x.prioritizationFee)
    .filter((x) => Number.isSafeInteger(x) && x >= 0)
    .sort((a, b) => a - b)
  return Math.min(100000, Math.max(1000, fees[Math.floor(fees.length * 0.75)] ?? 1000))
}
export function computeLimit(used?: number) {
  if (!used || !Number.isSafeInteger(used) || used < 0 || used > 400000)
    throw Error('Invalid simulated compute usage.')
  return Math.min(400000, Math.ceil(used * 1.2) + 2000)
}
export async function reconcilePilot(
  signature: string,
  lastValidBlockHeight: number,
  rpc = devnetConnection(),
) {
  if (
    !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature) ||
    !Number.isSafeInteger(lastValidBlockHeight) ||
    lastValidBlockHeight < 1
  )
    throw Error('Invalid recovery record.')
  if ((await rpc.getGenesisHash()) !== genesis) throw Error('Devnet recovery only.')
  const status = (await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true })).value[0]
  if (status)
    return { state: status.err ? 'failed' : (status.confirmationStatus ?? 'processed'), slot: status.slot }
  const height = await rpc.getBlockHeight('confirmed')
  return { state: height > lastValidBlockHeight ? 'expired or unobserved' : 'pending', slot: null }
}
