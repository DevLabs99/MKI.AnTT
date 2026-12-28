import { lazy, Suspense, useEffect, useState } from 'react'
import {
  ArrowRight,
  ArrowUpDown,
  Check,
  Download,
  ExternalLink,
  LockKeyhole,
  Search,
  WalletCards,
} from 'lucide-react'
import { asset } from './asset'
import { digest } from './engine'
import { read, save, write } from './program'
import type { Wallet } from './deployment'
import { build, defaultPools, USDC, WSOL, type Mode, type Policy, type Route } from './transactions.ts'
import {
  compare,
  devnetQuote,
  discover,
  inspectSwap,
  reviewSwap,
  type Evidence,
  type Review,
} from './transaction-sdk'
import network from './transaction-network.json'
import './transactions.css'

const Deploy = lazy(() => import('./Devnet'))
const short = (s: string) => s.slice(0, 5) + '…' + s.slice(-5)
const unit = (s: string) => (s === WSOL ? 'WSOL' : s === USDC ? 'USDC' : short(s))
const raw = (s: string | number) => BigInt(s).toLocaleString('en-GB')
function amount(s: string, decimals: number) {
  const t = s.padStart(decimals + 1, '0')
  return decimals
    ? (t.slice(0, -decimals) + '.' + t.slice(-decimals)).replace(/0+$/, '').replace(/\.$/, '')
    : t
}
type Candidate = { pool: string; venue: string; side: 'AtoB' | 'BtoA' }
const defaults: Candidate[] = [
  { pool: defaultPools[0], venue: 'DLMM', side: 'BtoA' },
  { pool: defaultPools[1], venue: 'DAMM v2', side: 'AtoB' },
]
const fail = (e: unknown) => (e instanceof Error ? e.message.slice(0, 380) : 'Request failed.')
const url = (sig: string) => 'https://explorer.solana.com/tx/' + sig + '?cluster=devnet'
const initials = { perTrade: '10000000', daily: '50000000', maxSlippageBps: '100', reserve: '10000000' }
const labels = {
  perTrade: 'Max per trade',
  daily: 'UTC daily cap',
  maxSlippageBps: 'Max slippage · bps',
  reserve: 'Keep SOL · lamports',
}
const storeKey = 'mki.transactions.last'
const file = (e: Evidence) => save('mki-' + e.signature.slice(0, 10) + '.json', JSON.stringify(e, null, 2))
function reportRows(rows: Record<string, string | number>) {
  return (
    <dl className="tx-rows">
      {Object.entries(rows).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

function Explorer({ initial }: { initial: string }) {
  const [sig, set] = useState(initial),
    [status, say] = useState(''),
    [loading, busy] = useState(false)
  const [receipt, show] = useState<Awaited<ReturnType<typeof inspectSwap>>>()
  async function inspect(input: string | File) {
    show(undefined)
    busy(true)
    say('Reading the signed transaction and checking guard bytes…')
    try {
      let value: string | Evidence
      if (typeof input === 'string') value = input
      else {
        if (input.size > 600000) throw Error('Select a receipt smaller than 600 KB.')
        value = JSON.parse(await input.text()) as Evidence
      }
      const result = await inspectSwap(value)
      set(result.signature)
      show(result)
      say(
        result.reproduced
          ? 'Signed message and SDK quote reproduced.'
          : 'Message and deployed guard match. Import a receipt to reproduce the quote.',
      )
    } catch (e) {
      say(fail(e))
    } finally {
      busy(false)
    }
  }
  useEffect(() => {
    if (initial) {
      document.getElementById('tx-explorer')?.scrollIntoView()
      void inspect(initial)
    }
  }, [initial])
  return (
    <section className="gcard tx-explorer" id="tx-explorer">
      <div className="gline">
        <h2>Transaction explorer</h2>
        <span className="gchip">Devnet · read only</span>
      </div>
      <p>
        Look up a devnet signature, or import a receipt to rebuild the quote from the signed snapshot hash.
      </p>
      <fieldset disabled={loading} className="gline">
        <input
          aria-label="Devnet signature"
          placeholder="Transaction signature"
          value={sig}
          onChange={(e) => {
            set(e.target.value.trim())
            show(undefined)
            say('')
          }}
        />
        <button disabled={!sig} onClick={() => inspect(sig)}>
          <Search /> Inspect signature
        </button>
        <label className="tx-upload">
          Import receipt
          <input
            aria-label="Import transaction receipt"
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void inspect(f)
            }}
          />
        </label>
      </fieldset>
      {status && <p role="status">{status}</p>}
      {receipt && (
        <>
          <h3 className={receipt.ok ? 'good' : 'warn'}>
            {receipt.status} · {receipt.ok ? 'Settled' : 'Failed · rolled back'}
          </h3>
          {reportRows({
            Slot: receipt.slot,
            Trader: receipt.trader,
            Program: receipt.program,
            'Upgrade authority now': receipt.authority ?? 'Immutable',
            Venue: receipt.quote.venue,
            Pool: receipt.quote.request.pool,
            Debit: raw(receipt.paid) + ' ' + unit(receipt.quote.from) + ' units',
            Credit: raw(receipt.received) + ' ' + unit(receipt.quote.to) + ' units',
            'Daily spend': receipt.used ?? 'Unchanged',
            'Network fee': receipt.networkFee + ' lamports',
            Snapshot: receipt.quote.stateId,
            Message: receipt.messageHash,
            'Guard binary': receipt.guardHash,
            'Lean 4 + AnTT': receipt.modelHash,
          })}
          {!receipt.ok && <p>{JSON.stringify(receipt.error)}</p>}
          <div className="gline grow">
            <a href={url(sig)} target="_blank" rel="noreferrer">
              Solana Explorer <ExternalLink />
            </a>
            <a href={'#genesis/transactions?signature=' + sig}>Share this check</a>
          </div>
        </>
      )}
    </section>
  )
}

export default function Transactions({ signature }: { signature: string }) {
  const [from, source] = useState(WSOL),
    [to, destination] = useState(USDC),
    [quantity, size] = useState('1000000'),
    [bps, tolerance] = useState('50'),
    [mode, changeMode] = useState<Mode>('in')
  const [pools, list] = useState(defaults),
    [allowed, allow] = useState(defaultPools),
    [limits, change] = useState(initials)
  const [routes, rates] = useState<Route[]>([]),
    [pool, choose] = useState(''),
    [busy, lock] = useState(false),
    [msg, say] = useState(''),
    [errors, skip] = useState<string[]>([])
  const [wallet, connect] = useState<{ w: Wallet; owner: string; brand: string }>(),
    [program, guard] = useState(() => read('mki.guard14', network.program))
  const [review, display] = useState<Review>(),
    [receipt, record] = useState<Evidence | undefined>(() => {
      try {
        const value = JSON.parse(read(storeKey))
        if (
          value?.format === 'mki.transaction/1' &&
          typeof value.signature === 'string' &&
          /^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(value.signature)
        )
          return value
        return undefined
      } catch {
        return undefined
      }
    })
  const [binary, load] = useState<Uint8Array>(),
    [confirmation, accept] = useState(false)
  const current = routes.find((q) => q.request.pool === pool)
  const policy: Policy = { pools: allowed, mints: [from, to], ...limits }
  const summary = review?.summary
  const units = mode === 'in' ? from : to
  const decimal = units === WSOL ? 9 : units === USDC ? 6 : undefined
  function reset(clear = true) {
    display(undefined)
    say('')
    accept(false)
    if (clear) {
      choose('')
      rates([])
      skip([])
    }
  }
  async function run(label: string, action: () => Promise<void>) {
    lock(true)
    say(label)
    try {
      await action()
    } catch (e) {
      say(fail(e))
    } finally {
      lock(false)
    }
  }
  function pair(a: string, b: string) {
    source(a)
    destination(b)
    reset()
    const presets =
      a === WSOL && b === USDC
        ? defaults
        : a === USDC && b === WSOL
          ? defaults.map((c) => ({ ...c, side: c.side === 'AtoB' ? ('BtoA' as const) : ('AtoB' as const) }))
          : []
    list(presets)
    allow(presets.map((p) => p.pool))
  }
  function search() {
    reset()
    list([])
    allow([])
    void run('Finding classic SPL pools on Solana devnet…', async () => {
      const found = await discover(from, to)
      list(found)
      allow(found.filter((p) => defaultPools.includes(p.pool)).map((p) => p.pool))
      say(
        found.length
          ? found.length + ' pools found. Choose up to four to quote.'
          : 'No pools found for this pair.',
      )
    })
  }
  function toggle(k: string) {
    reset()
    allow(allowed.includes(k) ? allowed.filter((p) => p !== k) : [...allowed, k])
  }
  function refresh() {
    reset()
    void run('Reading confirmed accounts and pricing routes…', async () => {
      const results = await Promise.allSettled(
        pools
          .filter((p) => allowed.includes(p.pool))
          .map(async (p) => {
            const q = (
              await devnetQuote(
                { pool: p.pool, side: p.side, amount: quantity, tolerance: bps, mode },
                wallet?.owner,
              )
            ).route
            if (q.from !== from || q.to !== to) throw Error('Pool mint mismatch.')
            return q
          }),
      )
      const passed = compare(results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : [])))
      skip(
        results.flatMap((r, i) =>
          r.status === 'rejected'
            ? [short(pools.filter((p) => allowed.includes(p.pool))[i].pool) + ' · ' + fail(r.reason)]
            : [],
        ),
      )
      rates(passed)
      choose(passed[0]?.request.pool ?? '')
      say(
        passed.length
          ? 'Quotes use individual confirmed slots. Simulation refreshes your selected route.'
          : 'No executable quote. Check the pair, size and pool liquidity.',
      )
    })
  }
  function link(brand: string) {
    reset(false)
    void run('Waiting for ' + brand + '…', async () => {
      const h = window as typeof window & { phantom?: { solana?: Wallet }; solflare?: Wallet }
      const w = brand === 'Phantom' ? h.phantom?.solana : h.solflare
      if (!w?.connect || !w.signTransaction)
        throw Error('Open this page with ' + brand + ' enabled and select devnet.')
      await w.connect()
      if (!w.publicKey) throw Error('No wallet selected.')
      connect({ w, owner: String(w.publicKey), brand })
      say('Wallet connected. No transaction has been signed.')
    })
  }
  function simulate() {
    if (!current || !wallet) return
    reset(false)
    void run('Checking the deployment, spending limits and fresh quote…', async () => {
      if (String(wallet.w.publicKey) !== wallet.owner) throw Error('Wallet changed. Reconnect first.')
      const r = await reviewSwap({
        order: current.request,
        policy,
        wallet: wallet.w,
        program,
        requireWalletApproval: true,
      })
      display(r)
      requestAnimationFrame(() => document.getElementById('tx-review')?.scrollIntoView({ block: 'start' }))
      write('mki.guard14', program)
      say('Simulation passed. Review the refreshed amounts below before signing.')
    })
  }
  function submit() {
    if (!review || !confirmation) return
    reset(false)
    void run('Review and sign in your wallet…', async () => {
      const e = await review.signAndSend((e) => {
        if (!write(storeKey, JSON.stringify(e)))
          throw Error(
            'Receipt storage is unavailable. Nothing was sent. Enable local storage and review again.',
          )
        record(e)
      })
      say('Submitted. Waiting for confirmation…')
      requestAnimationFrame(() => document.querySelector('.tx-status')?.scrollIntoView({ block: 'center' }))
      for (let i = 0; i < 12; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1600))
        try {
          const r = await inspectSwap(e)
          say(
            r.ok
              ? r.status + ' · Paid ' + raw(r.paid) + ' and received ' + raw(r.received) + ' raw units.'
              : 'Transaction failed. Swap rolled back. Network fees may apply.',
          )
          return
        } catch (err) {
          if (i === 11) throw Error('Check the signature before retrying. ' + fail(err))
        }
      }
    })
  }
  return (
    <div className="tx-room">
      <div className="gcols">
        <section className="gcard tx-order">
          <div className="gline">
            <h2>Swap desk</h2>
            <span className="gchip good">Devnet only</span>
          </div>
          <fieldset disabled={busy}>
            <div className="tx-pair">
              <strong>{unit(from) || 'Input'}</strong>
              <button aria-label="Reverse pair" onClick={() => pair(to, from)}>
                <ArrowUpDown />
              </button>
              <strong>{unit(to) || 'Output'}</strong>
            </div>
            <div className="tx-mode">
              {(['in', 'out'] as const).map((m) => (
                <button
                  key={m}
                  aria-pressed={mode === m}
                  onClick={() => {
                    changeMode(m)
                    reset()
                  }}
                >
                  Exact {m === 'in' ? 'input' : 'output'}
                </button>
              ))}
            </div>
            <div className="ginputs">
              <label>
                Amount · raw units
                <input
                  inputMode="numeric"
                  maxLength={20}
                  value={quantity}
                  onChange={(e) => {
                    size(e.target.value)
                    reset()
                  }}
                />
              </label>
              <label>
                Slippage · bps
                <input
                  inputMode="numeric"
                  maxLength={4}
                  value={bps}
                  onChange={(e) => {
                    tolerance(e.target.value)
                    reset()
                  }}
                />
              </label>
            </div>
            <div className="tx-hint">
              {decimal !== undefined && /^\d+$/.test(quantity)
                ? amount(quantity, decimal) + ' ' + unit(units)
                : 'Base units of ' + unit(units)}{' '}
              · {/^\d+$/.test(bps) ? Number(bps) / 100 + '% tolerance' : 'Enter basis points'}
            </div>
            <details className="tx-discovery">
              <summary>Pair & approved pools ({allowed.length})</summary>
              <label>
                Input mint
                <input maxLength={44} value={from} onChange={(e) => pair(e.target.value.trim(), to)} />
              </label>
              <label>
                Output mint
                <input maxLength={44} value={to} onChange={(e) => pair(from, e.target.value.trim())} />
              </label>
              <div className="gline grow">
                <button onClick={search}>Discover pools</button>
                <button onClick={() => pair(WSOL, USDC)}>Reset pair</button>
              </div>
              <p>The two mints and checked pools are your allowlist. Choose up to four.</p>
              <div className="tx-list">
                {pools.map((p) => (
                  <label key={p.pool}>
                    <input
                      type="checkbox"
                      checked={allowed.includes(p.pool)}
                      disabled={allowed.length >= 4 && !allowed.includes(p.pool)}
                      onChange={() => toggle(p.pool)}
                    />
                    <span>
                      {p.venue} · {p.pool}
                    </span>
                  </label>
                ))}
              </div>
            </details>
            <button
              className="gcta tx-full"
              disabled={
                !allowed.length || !/^([1-9]\d{0,19})$/.test(quantity) || !/^(0|[1-9]\d{0,3})$/.test(bps)
              }
              onClick={refresh}
            >
              Compare live quotes <ArrowRight />
            </button>
          </fieldset>
          <p>
            No wallet needed for quotes. Test tokens have no market value. For the mainnet rehearsal, open{' '}
            <a href="#genesis/execution">Execution</a>.
          </p>
        </section>
        <section className="gcard tx-route">
          <div className="gline">
            <h2>Route comparison</h2>
            <span className="gchip">Meteora</span>
          </div>
          {!routes.length ? (
            <>
              <p>
                {busy
                  ? 'Waiting for results…'
                  : 'Compare the minimum output or maximum debit across your approved pools.'}
              </p>
              {pools
                .filter((p) => allowed.includes(p.pool))
                .map((p) => (
                  <div className="tx-wait" key={p.pool}>
                    <span>{p.venue}</span>
                    <span>{short(p.pool)}</span>
                  </div>
                ))}
              {!allowed.length && <p>Select a pair and approve a pool in the swap desk.</p>}
              <div className="tx-steps">
                <span>01 / Precheck</span>
                <span>02 / Swap</span>
                <span>03 / Settle</span>
              </div>
              <p>
                One transaction. The guard checks the pool, wallet, token balances and spending limits. A
                failed check rolls back the swap.
              </p>
            </>
          ) : (
            <fieldset disabled={busy}>
              {routes.map((q, i) => (
                <button
                  className="tx-option"
                  key={q.request.pool}
                  aria-pressed={pool === q.request.pool}
                  onClick={() => {
                    choose(q.request.pool)
                    reset(false)
                  }}
                >
                  <span className="gline">
                    <b>{q.venue}</b>
                    <small>
                      {i === 0 && routes.length > 1 ? 'Best quoted · ' : ''}
                      {short(q.request.pool)}
                    </small>
                  </span>
                  <span className="gline">
                    <strong>
                      {mode === 'in'
                        ? amount(q.out, q.decimals[1]) + ' ' + unit(q.to)
                        : amount(q.input, q.decimals[0]) + ' ' + unit(q.from)}
                    </strong>
                    <small>Slot {q.slot}</small>
                  </span>
                  <span>
                    {mode === 'in' ? 'Min credit ' + raw(q.minimum) : 'Max debit ' + raw(q.maximum)} · Fee{' '}
                    {raw(q.fee)} {unit(q.feeMint)} units
                  </span>
                </button>
              ))}
            </fieldset>
          )}
          {errors.map((e) => (
            <p key={e} className="warn">
              {e}
            </p>
          ))}
          {current && (
            <details>
              <summary>Selected pool & snapshot</summary>
              {reportRows({
                Pool: current.request.pool,
                'Input mint': current.from,
                'Output mint': current.to,
                'State hash': current.stateId,
              })}
            </details>
          )}
        </section>
      </div>
      <div className="tx-status" role="status">
        {busy ? <span className="tx-blink">▣ </span> : <span>▸ </span>}
        {msg || 'Ready to quote. No funds move until you review and sign.'}
      </div>
      <div className="gcols">
        <section className="gcard">
          <div className="gline">
            <h2>Agent limits</h2>
            <LockKeyhole />
          </div>
          <p>
            Each request needs your signature. Trade and daily caps use raw input units. The guard tracks
            settled spend by wallet and input mint, resetting at midnight UTC.
          </p>
          <fieldset disabled={busy} className="ginputs">
            {Object.entries(labels).map(([k, label]) => (
              <label key={k}>
                {label}
                <input
                  inputMode="numeric"
                  maxLength={20}
                  value={limits[k as keyof typeof limits]}
                  onChange={(e) => {
                    change({ ...limits, [k]: e.target.value })
                    reset(false)
                  }}
                />
              </label>
            ))}
          </fieldset>
          <button onClick={() => save('mki-policy.json', JSON.stringify(policy, null, 2))}>
            <Download /> Export policy
          </button>
        </section>
        <section className="gcard">
          <div className="gline">
            <h2>Wallet review</h2>
            <WalletCards />
          </div>
          <p>
            Set your wallet to Solana devnet. Review the latest quote, account rent and network fee before
            signing.
          </p>
          <fieldset disabled={busy}>
            <div className="gline grow">
              {wallet ? (
                <>
                  <span>
                    {wallet.brand} · {short(wallet.owner)}
                  </span>
                  <button
                    onClick={() => {
                      connect(undefined)
                      reset(false)
                    }}
                  >
                    Disconnect
                  </button>
                </>
              ) : (
                ['Phantom', 'Solflare'].map((b) => (
                  <button key={b} onClick={() => link(b)}>
                    Connect {b}
                  </button>
                ))
              )}
            </div>
            <label>
              Devnet guard program
              <input
                placeholder="Paste your deployed guard ID"
                spellCheck={false}
                value={program}
                onChange={(e) => {
                  guard(e.target.value.trim())
                  reset(false)
                }}
              />
            </label>
            <button disabled={!wallet || !program || !current} className="tx-full gcta" onClick={simulate}>
              Simulate & review
            </button>
          </fieldset>
          <details>
            <summary>Deploy a guard with test SOL</summary>
            <p>
              Use an existing deployment of this exact build or deploy your own with a devnet wallet. Paste
              the confirmed program ID above. The upgrade authority can change its code.
            </p>
            <button
              disabled={busy}
              onClick={() =>
                run('Checking the release binary…', async () => {
                  const res = await fetch(asset('/builds/transaction-guard.so'))
                  const so = new Uint8Array(await res.arrayBuffer())
                  if (!res.ok || (await digest(so)) !== build.binary)
                    throw Error('Guard download failed the integrity check.')
                  load(so)
                  say('Guard binary matches the release hash.')
                })
              }
            >
              Check deployment file
            </button>
            {binary && (
              <Suspense fallback={<p>Opening deployment…</p>}>
                <Deploy result={{ name: 'transaction-guard.so', hash: build.binary, so: binary }} />
              </Suspense>
            )}
          </details>
        </section>
      </div>
      {summary && (
        <section className="gcard" id="tx-review">
          <h2>Review this devnet transaction</h2>
          {reportRows({
            Trader: summary.trader,
            Pool: summary.quote.request.pool,
            Guard: summary.program,
            'Upgrade authority': summary.authority ?? 'Immutable',
            'Input mint': summary.quote.from,
            'Output mint': summary.quote.to,
            'Max debit': raw(summary.quote.maximum),
            'Min credit': raw(summary.quote.minimum),
            'Simulated debit / credit': raw(summary.paid) + ' / ' + raw(summary.received),
            'Spent today': raw(summary.spent) + ' of ' + raw(summary.policy.daily),
            'SOL handling': summary.wrap,
            Wrapping: raw(summary.topup) + ' lamports',
            'Account rent up front': raw(summary.rent) + ' lamports',
            'SOL reserve': raw(summary.policy.reserve) + ' lamports',
            'Required balance': raw(summary.needed) + ' lamports',
            'Estimated venue fee': raw(summary.quote.fee) + ' ' + unit(summary.quote.feeMint) + ' units',
            'Quote slot': summary.quote.slot,
            'Simulated cost': (summary.cu ? raw(summary.cu) + ' CU · ' : '') + summary.bytes + ' bytes',
            Fee: raw(summary.fee) + ' lamports',
            'Expires at slot': summary.expiresAtSlot,
            'Message SHA-256': summary.hash,
          })}
          <label className="tx-agree">
            <input type="checkbox" checked={confirmation} onChange={(e) => accept(e.target.checked)} />I
            reviewed these refreshed limits and the upgrade authority.
          </label>
          <button className="gcta" disabled={busy || !confirmation} onClick={submit}>
            <Check /> Sign & send on devnet
          </button>
        </section>
      )}
      {receipt?.signature && (
        <section className="gcard">
          <h2>Last signing attempt</h2>
          <p>{receipt.signature}</p>
          <div className="gline grow">
            <button onClick={() => file(receipt)}>Save receipt</button>
            <a href={'#genesis/transactions?signature=' + receipt.signature}>Check on devnet</a>
          </div>
        </section>
      )}
      <Explorer initial={signature} />
      <section className="gcard">
        <h2>Proofs & developer kit</h2>
        <p>
          Lean 4 and AnTT check the arithmetic models off-chain. The Rust program checks the rounding
          witness, instruction order and balances. The model hash identifies the checked source. It does not
          prove the entire venue or compiled program.
        </p>
        <details>
          <summary>Build commitments</summary>
          {reportRows({
            'SBF binary': build.binary,
            'Model sources': build.models,
            Lean: build.lean,
            AnTT: build.antt,
            Toolchain: build.tools,
          })}
        </details>
        <div className="gline grow">
          <a className="gcta" href={asset('/mki-tools.zip')} download="mki-tools.zip">
            <Download /> Developer kit
          </a>
          <a href="https://github.com/DevLabs99/MKI.AnTT">
            Source <ExternalLink />
          </a>
        </div>
      </section>
    </div>
  )
}
