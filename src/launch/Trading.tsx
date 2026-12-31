import { useEffect, useState } from 'react'
import { ArrowDownUp, RefreshCw } from 'lucide-react'
import { useLaunch } from './context.ts'
import { type Receipt } from './client.ts'
import { raw, display, creatorInput, type Order } from './trades.ts'

type Intent = { sig: string; owner: string; amount: string }
const store = (main: boolean) => (main ? 'mki.launch.mainnet.creator.' : 'mki.launch.creator.')
export function remember(intent: Intent, main = false) {
  try {
    if (intent.amount) sessionStorage.setItem(store(main) + intent.sig, JSON.stringify(intent))
    else sessionStorage.removeItem(store(main) + intent.sig)
  } catch {
    /* In-memory intent still works. */
  }
}
export function savedBuy(sig: string, owner: string, main = false) {
  try {
    const json = JSON.parse(sessionStorage.getItem(store(main) + sig) || 'null')
    return json?.owner === owner && json.sig === sig && typeof json.amount === 'string' ? json.amount : ''
  } catch {
    return ''
  }
}
export function FirstBuy({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const network = useLaunch().chain.name
  return (
    <div className="ml-first">
      <label>
        {network === 'mainnet' ? 'Creator first buy' : 'Creator buy after launch'} · optional
        <input
          placeholder="0.00"
          inputMode="decimal"
          value={value}
          autoComplete="off"
          maxLength={24}
          onChange={(e) => onChange(e.target.value.trim())}
        />
      </label>
      <span>{network} SOL</span>
      <p>
        {network === 'mainnet'
          ? 'Leave blank to skip. With a buy, approve curve setup first. Your token and buy then launch together.'
          : 'Devnet uses a separate buy after launch. Other wallets may trade first.'}
      </p>
    </div>
  )
}
export function Trading({
  report: r,
  owner,
  locked,
  request,
  intent,
  skip,
}: {
  report: Receipt
  owner: string
  locked: boolean
  request: (o: Order) => void
  intent: string
  skip: () => void
}) {
  const {
    holdings,
    chain: { name: network },
  } = useLaunch()
  const { terms: t, current: c } = r
  const complete = !c.migrated && c.quote >= t.threshold
  const creator = !!owner && owner === t.creator
  const [side, choose] = useState<'Buy' | 'Sell'>('Buy')
  const [value, enter] = useState('')
  const [account, setAccount] = useState<Awaited<ReturnType<typeof holdings>>>()
  const [message, warning] = useState('')
  const [refresh, bump] = useState(0)
  const buy = side === 'Buy'
  useEffect(() => {
    let gone = false
    warning('')
    setAccount(undefined)
    if (owner)
      void holdings(owner, t.mint)
        .then((h) => {
          if (!gone) setAccount(h)
        })
        .catch(() => {
          if (!gone) warning('Unable to read the wallet. Refresh to retry.')
        })
    return () => {
      gone = true
    }
  }, [owner, t.mint, refresh, r.observedSlot])
  if (complete) return null
  const ready = owner && account && !account.wrapped && !locked
  let amount = 0n,
    first = 0n,
    invalid = ''
  try {
    if (value) amount = raw(value, buy ? 9 : 6)
  } catch (e) {
    invalid = (e as Error).message
  }
  if (!buy && account && amount > account.tokens) invalid = 'Insufficient token balance.'
  if (buy && account && amount > 0n && amount >= BigInt(account.sol))
    invalid = 'Leave enough ' + network + ' SOL for fees.'
  if (creator && intent && !c.migrated && c.quote === 0n)
    try {
      first = creatorInput(intent, t.threshold)
    } catch {
      /* Ignore a malformed saved preference. */
    }
  const percent = (n: number) => {
    if (account) enter(display((account.tokens * BigInt(n)) / 100n, 6))
  }
  return (
    <section className="ml-card ml-trading">
      <div className="ml-title">
        <h2>Trade {t.symbol}</h2>
        <span className="ml-tag">{c.migrated ? 'DAMM v2' : 'Meteora DBC'}</span>
      </div>
      {owner ? (
        <div className="ml-funds">
          <div>
            <small>{creator ? 'Creator wallet' : 'Wallet'} · SOL</small>
            <b>{account ? display(BigInt(account.sol), 9) : '…'}</b>
          </div>
          <div>
            <small>{t.symbol} balance</small>
            <b>{account ? display(account.tokens, 6) : '…'}</b>
          </div>
          <button
            aria-label="Refresh wallet balance"
            type="button"
            disabled={locked}
            onClick={() => bump((n) => n + 1)}
          >
            <RefreshCw size={15} />
          </button>
        </div>
      ) : (
        <p>Connect a {network} wallet to see your balances and review a trade.</p>
      )}
      {message && (
        <p role="alert" className="ml-error">
          {message}
        </p>
      )}
      {account?.wrapped && (
        <p role="alert" className="ml-error">
          This wallet has a wrapped SOL account. Use a different {network} wallet so your existing account
          stays open.
        </p>
      )}
      {creator && intent && (
        <div className="ml-first-prompt">
          <b>{first ? 'Creator buy ready' : 'Creator buy skipped'}</b>
          <p>
            {first
              ? 'You set aside ' +
                display(first, 9) +
                ' ' +
                network +
                ' SOL. Your launch is finalized. This purchase needs its own signature.'
              : 'The pool has moved. You can review a new trade below.'}
          </p>
          <div className="ml-actions">
            {!!first && (
              <button
                className="ml-primary"
                disabled={!ready}
                onClick={() => request({ side: 'Buy', input: first, creatorBuy: true })}
              >
                Review creator buy
              </button>
            )}
            <button disabled={locked} onClick={skip}>
              {first ? 'Skip' : 'Dismiss'}
            </button>
          </div>
        </div>
      )}
      <div className="ml-trade-mode" role="group" aria-label="Trade direction">
        {(['Buy', 'Sell'] as const).map((option) => (
          <button
            key={option}
            type="button"
            disabled={locked}
            aria-pressed={side === option}
            onClick={() => {
              choose(option)
              enter('')
            }}
          >
            {option}
          </button>
        ))}
      </div>
      <label>
        {buy ? 'Spend ' + network + ' SOL' : 'Sell ' + t.symbol}
        <input
          value={value}
          inputMode="decimal"
          autoComplete="off"
          maxLength={24}
          disabled={locked}
          placeholder={buy ? '0.001' : '0.00'}
          onChange={(e) => enter(e.target.value.trim())}
        />
      </label>
      <div className="ml-quick">
        {buy
          ? ['0.001', '0.005', '0.01'].map((n) => (
              <button key={n} disabled={locked} onClick={() => enter(n)}>
                {n} SOL
              </button>
            ))
          : [25, 50, 75, 100].map((n) => (
              <button disabled={locked || !account?.tokens} key={n} onClick={() => percent(n)}>
                {n === 100 ? 'Max' : n + '%'}
              </button>
            ))}
      </div>
      {invalid && (
        <p role="alert" className="ml-error">
          {invalid}
        </p>
      )}
      <button
        type="button"
        disabled={!ready || !amount || !!invalid}
        className="ml-primary"
        onClick={() => request({ side, input: amount })}
      >
        <ArrowDownUp size={16} /> {buy ? 'Review buy' : 'Review sell'}
      </button>
      <p className="ml-caption">
        Slippage limit 0.5%. Review the minimum output and simulated wallet change before signing.
      </p>
    </section>
  )
}
