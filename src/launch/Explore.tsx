import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, Copy, RefreshCw, Search, Telescope } from 'lucide-react'
import {
  listed,
  progress,
  selectLaunches,
  type DirectoryPage,
  type Listing,
  type SortBy,
} from './directory.ts'
import { networks } from './networks.ts'
import { readProfile, isProfile } from './profile.ts'
import './explore.css'

const launch = networks.mainnet.route
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
const amount = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 })
const dollars = (v: number | null) => (v === null ? '—' : v > 0 && v < 0.01 ? '<$0.01' : usd.format(v))
const elapsed = (v: number, now: number) => {
  const seconds = Math.max(0, Math.floor((now - v) / 1000))
  if (seconds < 60) return seconds + 's'
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm'
  if (seconds < 86400) return Math.floor(seconds / 3600) + 'h'
  return Math.floor(seconds / 86400) + 'd'
}

function Artwork({ item }: { item: Listing }) {
  const [src, show] = useState<string>()
  const { uri, name, symbol, artwork } = item
  useEffect(() => {
    let current = true
    if (isProfile(uri)) {
      void readProfile(uri, name, symbol)
        .then((profile) => {
          if (current) show(profile.image)
        })
        .catch(() => {})
    } else if (artwork?.startsWith('https://cdn.dexscreener.com/')) show(artwork)
    return () => {
      current = false
    }
  }, [uri, name, symbol, artwork])
  return src ? (
    <img
      className="mx-art"
      src={src}
      loading="lazy"
      referrerPolicy="no-referrer"
      alt={symbol + ' artwork'}
      onError={() => show(undefined)}
    />
  ) : (
    <span className="mx-art" aria-hidden="true">
      {symbol[0]}
    </span>
  )
}
function TokenCard({ item: t, now }: { item: Listing; now: number }) {
  const [copied, setCopied] = useState<'done' | 'manual'>()
  useEffect(() => {
    if (copied !== 'done') return
    const timer = window.setTimeout(() => setCopied(undefined), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(t.mint)
      setCopied('done')
    } catch {
      setCopied('manual')
    }
  }
  const pct = progress(t)
  const ratio = t.graduated
    ? 'Graduated'
    : pct >= 100
      ? 'Ready to graduate'
      : pct > 0 && pct < 0.1
        ? '<0.1% bonded'
        : Math.floor(pct * 10) / 10 + '% bonded'
  return (
    <article className="mx-card">
      <div className="mx-token">
        <Artwork item={t} />
        <div className="mx-title">
          <a href={launch + '/' + t.sig} aria-label={'Open ' + t.name + ' (' + t.symbol + ')'}>
            <b>{t.symbol}</b>
            <ArrowUpRight size={18} />
          </a>
          <span title={t.name}>{t.name}</span>
        </div>
        {!!t.created && (
          <time dateTime={new Date(t.created).toISOString()} title={new Date(t.created).toLocaleString()}>
            {elapsed(t.created, now)} ago
          </time>
        )}
      </div>
      <dl>
        <div>
          <dt>Market cap</dt>
          <dd>{t.capUsd === null ? amount.format(t.capSol) + ' SOL' : dollars(t.capUsd)}</dd>
          {t.capUsd !== null && <small>{amount.format(t.capSol)} SOL</small>}
        </div>
        <div>
          <dt>24h volume</dt>
          <dd title={t.volume === null ? 'Volume not yet available' : undefined}>{dollars(t.volume)}</dd>
        </div>
      </dl>
      <div className="mx-stage">
        <span>{ratio}</span>
        <small>
          {t.graduated
            ? 'DAMM v2'
            : (t.raised > 0 && t.raised < 0.001 ? '<0.001' : amount.format(t.raised)) +
              ' / ' +
              t.target +
              ' SOL'}
        </small>
      </div>
      <progress max={100} value={pct} aria-label={t.symbol + ' bonding progress'} />
      <div className="mx-address">
        <span>CA</span>
        <button
          type="button"
          title={t.mint}
          aria-label={'Copy contract address for ' + t.symbol}
          onClick={copy}
        >
          <span aria-live="polite">
            {copied === 'done' ? 'Copied' : t.mint.slice(0, 7) + '…' + t.mint.slice(-7)}
          </span>
          {copied === 'done' ? <Check size={14} /> : <Copy size={14} />}
        </button>
      </div>
      {copied === 'manual' && (
        <input
          autoFocus
          readOnly
          aria-label="Contract address"
          value={t.mint}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </article>
  )
}

type Snapshot = { items: Listing[]; observed: number; incomplete: boolean }
export default function Explore() {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [now, tick] = useState(Date.now)
  const [query, search] = useState('')
  const [stage, filter] = useState('all')
  const [order, sort] = useState<SortBy>('new')
  const [limit, expand] = useState(24)
  const [busy, loading] = useState(true)
  const [failed, offline] = useState(false)
  const refresh = useRef<() => void>(() => {})
  useEffect(() => {
    const controller = new AbortController()
    let running = false
    async function load() {
      if (running || controller.signal.aborted) return
      running = true
      loading(true)
      const rows = new Map<string, Listing>()
      const seen = new Set<string>()
      let before: string | null = null,
        observed = Date.now(),
        incomplete = false
      try {
        do {
          const url: string = '/api/launches' + (before ? '?before=' + before : '')
          if (seen.has(url)) throw Error()
          seen.add(url)
          const res = await fetch(url, {
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-store',
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
          })
          if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) throw Error()
          const page: DirectoryPage = await res.json()
          if (
            !Array.isArray(page.launches) ||
            !Number.isSafeInteger(page.observed) ||
            (page.next !== null && !/^[1-9A-HJ-NP-Za-km-z]{80,88}$/.test(page.next))
          )
            throw Error()
          for (const item of page.launches) {
            if (listed(item.sig, item.mint) && !rows.has(item.mint)) rows.set(item.mint, item)
          }
          observed = Math.min(observed, page.observed)
          incomplete ||= page.incomplete
          before = page.next
        } while (before)
        if (!controller.signal.aborted) {
          setSnapshot({ items: [...rows.values()], observed, incomplete })
          tick(Date.now())
          offline(false)
        }
      } catch {
        if (!controller.signal.aborted) {
          if (rows.size)
            setSnapshot((old) => old ?? { items: [...rows.values()], observed, incomplete: true })
          offline(true)
        }
      } finally {
        running = false
        if (!controller.signal.aborted) loading(false)
      }
    }
    refresh.current = () => void load()
    const visible = () => {
      if (!document.hidden) void load()
    }
    void load()
    const timer = window.setInterval(visible, 30000)
    const clock = window.setInterval(() => tick(Date.now()), 5000)
    document.addEventListener('visibilitychange', visible)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.clearInterval(clock)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [])
  const matches = selectLaunches(snapshot?.items ?? [], query, stage, order)
  const reset = () => {
    search('')
    filter('all')
    expand(24)
  }
  const filtered = query.trim() !== '' || stage !== 'all'
  return (
    <main className="mx">
      <section className="ml-hero ml-new">
        <img src="/frames/archive.webp" alt="" />
        <div>
          <span className="ml-kicker">MKI · Solana mainnet</span>
          <h1>
            Explore <em>tokens</em>
          </h1>
        </div>
      </section>
      <div className="mx-toolbar">
        <label className="mx-search">
          <Search size={19} aria-hidden="true" />
          <input
            type="search"
            spellCheck={false}
            autoComplete="off"
            aria-label="Search tokens"
            title="Search by name, ticker or contract address"
            placeholder="Token or contract address"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              expand(24)
            }}
          />
        </label>
        <div className="mx-filters" role="group" aria-label="Bonding stage">
          {['All', 'Bonding', 'Graduated'].map((option) => (
            <button
              key={option}
              aria-pressed={stage === option.toLowerCase()}
              onClick={() => {
                filter(option.toLowerCase())
                expand(24)
              }}
            >
              {option}
            </button>
          ))}
        </div>
        <select
          aria-label="Sort launches"
          value={order}
          onChange={(e) => {
            sort(e.target.value as SortBy)
            expand(24)
          }}
        >
          <option value="new">Newest first</option>
          <option value="cap">Market cap</option>
          <option value="volume">24h volume</option>
          <option value="progress">Bonding progress</option>
        </select>
      </div>
      <div className="mx-status">
        <span role="status">
          {snapshot
            ? matches.length + (matches.length === 1 ? ' token' : ' tokens')
            : busy
              ? 'Checking mainnet…'
              : 'Feed unavailable'}
        </span>
        <span className="mx-updated">
          {snapshot && (failed ? 'Last update ' : 'Updated ') + elapsed(snapshot.observed, now) + ' ago'}
        </span>
        <button aria-label="Refresh launches" disabled={busy} onClick={() => refresh.current()}>
          <RefreshCw size={15} /> Refresh
        </button>
      </div>
      {(failed || snapshot?.incomplete) && (
        <p className="mx-warning" role="alert">
          {failed
            ? snapshot
              ? 'Live updates paused. Showing the last available results.'
              : 'Couldn’t load mainnet launches. Refresh to try again.'
            : 'Some launches could not be verified. Refresh to check again.'}
        </p>
      )}
      {snapshot && matches.length === 0 && (
        <div className="mx-empty">
          {filtered ? <Search aria-hidden="true" /> : <Telescope aria-hidden="true" />}
          <h2>{filtered ? 'No matching tokens' : 'No public launches yet'}</h2>
          {filtered ? (
            <button onClick={reset}>Clear filters</button>
          ) : (
            <>
              <p>Verified MKI launches appear here automatically.</p>
              <a href={launch}>
                Launch a token <ArrowUpRight size={17} />
              </a>
            </>
          )}
        </div>
      )}
      {matches.length > 0 && (
        <>
          <div className="mx-list">
            {matches.slice(0, limit).map((item) => (
              <TokenCard key={item.mint} item={item} now={now} />
            ))}
          </div>
          {matches.length > limit && (
            <button className="mx-more" onClick={() => expand((n) => n + 24)}>
              Show more
            </button>
          )}
          <div className="mx-source">
            Market cap uses current supply and pool price. USD estimates via{' '}
            <a href="https://www.coingecko.com/en/coins/solana" target="_blank" rel="noreferrer">
              CoinGecko
            </a>{' '}
            and{' '}
            <a href="https://dexscreener.com/solana" target="_blank" rel="noreferrer">
              DEX Screener
            </a>
            . 24h volume covers the original MKI pools. A dash means data is unavailable.
          </div>
        </>
      )}
    </main>
  )
}
