import { networks } from './networks.ts'
export const exploreRoute = networks.mainnet.route + '/explore'
// Delist this one installation test. Keep the immutable receipt accessible to
// its holders. Symbols, creators and later launches are deliberately not blocked.
const testReceipt =
  '3L1G1CVAvRBkmFpCNrZGki35aisWAhR4qZ8bHPL9tGDMEzcYevGLd98Fm8TwyobocGsHXFpUsk3g2QgpeHRhrJc8'
const testMint = 'DAJkG4hVNHzNYTBM9LATbZXx5Y74A5FwRYre4MY7oi1G'
export const listed = (sig: string, mint?: string) => sig !== testReceipt && mint !== testMint

export type Listing = {
  sig: string
  mint: string
  name: string
  symbol: string
  uri: string
  created: number | null
  slot: number
  graduated: boolean
  raised: number
  target: number
  capSol: number
  capUsd: number | null
  volume: number | null
  artwork: string | null
}
export type DirectoryPage = {
  launches: Listing[]
  next: string | null
  observed: number
  incomplete: boolean
}
export const progress = (t: Listing) => (t.graduated ? 100 : Math.min(100, (t.raised / t.target) * 100))
export type SortBy = 'new' | 'cap' | 'volume' | 'progress'
export function selectLaunches(listings: Listing[], search: string, stage: string, order: SortBy) {
  const query = search.trim()
  const full = /^[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(query)
  const text = query.replace(/^\$/, '').toLowerCase()
  const score = (r: Listing) =>
    order === 'new'
      ? r.slot
      : order === 'volume'
        ? (r.volume ?? -1)
        : order === 'cap'
          ? r.capSol
          : progress(r)
  return listings
    .filter(
      (t) =>
        listed(t.sig, t.mint) &&
        (stage === 'all' || (stage === 'graduated' ? t.graduated : !t.graduated)) &&
        (full
          ? t.mint === query
          : t.mint.includes(query) ||
            t.symbol.toLowerCase().includes(text) ||
            t.name.toLowerCase().includes(text)),
    )
    .sort((a, b) => score(b) - score(a) || b.slot - a.slot)
}
