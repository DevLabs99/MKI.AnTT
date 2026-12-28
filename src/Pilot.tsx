import { useEffect, useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  LockKeyhole,
  RefreshCcw,
  ShieldCheck,
  Radio,
  Download,
  ArrowDown,
} from 'lucide-react'
import { defaultPolicy, limits, type Action } from './pilot-policy.ts'
import {
  network,
  routes,
  pilotQuote,
  pilotState,
  reviewPilot,
  verifyPilot,
  build,
  type PilotReceipt,
  type Intent,
  type Order,
} from './pilot-sdk.ts'
import { pilotFeed, inspectPilot } from './pilot-records.ts'
import { reconcilePilot } from './pilot-rpc.ts'
import { devnetConnection, type Wallet } from './deployment.ts'
import { save } from './program'
import { asset } from './asset'
import type { Route, Policy } from './transactions.ts'
import './pilot.css'
const trim = (s: string) => s.slice(0, 6) + '…' + s.slice(-5)
const value = (s: string, d = 9) => {
  const digits = s.padStart(d + 1, '0')
  return (digits.slice(0, -d) + '.' + digits.slice(-d)).replace(/0+$/, '').replace(/\.$/, '')
}
type Preview = Awaited<ReturnType<typeof reviewPilot>>
type Account = Awaited<ReturnType<typeof pilotState>>
type Feed = Awaited<ReturnType<typeof pilotFeed>>
type Entry = Awaited<ReturnType<typeof inspectPilot>>
type Quote = Omit<Route, 'instruction'>
const first: Order = {
  cluster: 'mainnet',
  pool: routes.mainnet[0].pool,
  amount: '1000000',
  mode: 'in',
  tolerance: '50',
}
const storage = 'mki.pilot.recovery.v1'
const error = (e: unknown) => (e instanceof Error ? e.message : 'Could not complete the request.')
const recover = () => {
  try {
    return JSON.parse(localStorage.getItem(storage) ?? 'null') as PilotReceipt | null
  } catch {
    return null
  }
}
const explorer = (s: string) => 'https://explorer.solana.com/tx/' + s + '?cluster=devnet'
async function getData<T>(query: Record<string, string>, fallback: () => Promise<T>) {
  if (location.protocol !== 'file:')
    try {
      const r = await fetch('/api/pilot?' + new URLSearchParams(query), {
        signal: AbortSignal.timeout(20000),
      })
      if (r.ok && r.headers.get('Content-Type')?.includes('application/json')) return (await r.json()) as T
    } catch {
      /* Use the public RPC directly if the hosted read service is unavailable. */
    }
  return fallback()
}
function ActivityPanel({ signature, refresh }: { signature: string; refresh: number }) {
  const [feed, set] = useState<Feed>(),
    [busy, wait] = useState(false),
    [notice, say] = useState('Reading finalized records…')
  const [lookup, edit] = useState(signature),
    [result, show] = useState<Entry>(),
    [checking, check] = useState(false),
    [err, warn] = useState('')
  const [count, bump] = useState(0)
  useEffect(() => {
    let mounted = true,
      running = false
    const read = async () => {
      if (running) return
      running = true
      wait(true)
      try {
        const value = await getData<Feed>({ action: 'activity' }, () => pilotFeed())
        if (mounted) {
          set(value)
          say(
            'Slot ' +
              value.asOf +
              ' · ' +
              value.scanned +
              ' records · ' +
              value.skipped +
              ' other instructions · ' +
              value.unavailable +
              ' unavailable',
          )
        }
      } catch (e) {
        if (mounted) say('Refresh failed. ' + error(e))
      } finally {
        if (mounted) wait(false)
        running = false
      }
    }
    void read()
    const timer = setInterval(() => {
      if (!document.hidden) void read()
    }, 60000)
    return () => {
      mounted = false
      clearInterval(timer)
    }
  }, [count, refresh])
  const inspect = async (input: string | PilotReceipt) => {
    show(undefined)
    check(true)
    warn('')
    try {
      const r = await inspectPilot(input)
      show(r)
    } catch (e) {
      warn(error(e))
    } finally {
      check(false)
    }
  }
  useEffect(() => {
    if (signature) void inspect(signature)
  }, [signature])
  const t = feed?.totals
  return (
    <section className="gcard flights" aria-label="Devnet activity">
      <div className="pilot-row">
        <h2>Execution log</h2>
        <button onClick={() => bump((n) => n + 1)} disabled={busy} aria-label="Refresh activity">
          <RefreshCcw />
          Refresh
        </button>
      </div>
      <p>Finalized devnet swaps from the latest 12 program records. Refreshes every minute.</p>
      <div className="pilot-metrics">
        {[
          ['Settled', t?.settled],
          ['Rejected', t?.rejected],
          ['SOL in', t ? value(t.volumeLamports) : null],
          ['Mean slippage', t?.meanSlippageBps != null ? t.meanSlippageBps + ' bps' : null],
          ['Mean CU', t?.meanCompute?.toLocaleString('en-GB')],
        ].map(([a, b]) => (
          <div key={a}>
            <small>{a}</small>
            <strong>{b ?? '···'}</strong>
          </div>
        ))}
      </div>
      {feed?.rows.map((r) => (
        <button
          className="pilot-record"
          key={r.signature}
          disabled={checking}
          onClick={() => {
            edit(r.signature)
            void inspect(r.signature)
          }}
        >
          <span className={r.ok ? 'good' : 'warn'}>{r.ok ? 'Settled' : 'Rejected'}</span>
          <span>
            {r.quote.venue} · exact {r.quote.request.mode}
          </span>
          <span>{value(r.paid)} SOL</span>
          <span>{value(r.received, 6)} USDC</span>
          <span>
            {trim(r.signature)} <ChevronRight />
          </span>
        </button>
      ))}
      <p>{notice}</p>
      <div className="pilot-lookup">
        <input
          aria-label="Pilot signature"
          placeholder="Paste a devnet swap signature"
          value={lookup}
          onChange={(e) => {
            edit(e.target.value)
            show(undefined)
          }}
        />
        <button disabled={checking || !lookup.trim()} onClick={() => void inspect(lookup.trim())}>
          Check receipt
        </button>
      </div>
      <label className="pilot-file">
        Or reproduce a saved quote
        <input
          type="file"
          accept=".json"
          disabled={checking}
          onChange={async (e) => {
            const f = e.target.files?.[0]
            if (!f) return
            try {
              if (f.size > 1000000) throw Error('Receipt too large.')
              const receipt = JSON.parse(await f.text())
              edit(String(receipt.signature))
              await inspect(receipt)
            } catch (e) {
              warn(error(e))
            }
          }}
        />
      </label>
      {checking && <p role="status">Verifying signature, guard and token balances…</p>}
      {err && <p className="warn">{err}</p>}
      {result && (
        <div className="pilot-result">
          <strong>
            {result.ok ? 'Settlement verified' : 'Rejected transaction'} · {result.confirmation}
          </strong>
          <div>
            Slot {result.slot} · {result.compute} CU · {result.networkFee} lamports in network fees
          </div>
          <div>
            Paid {value(result.paid)} SOL · Received {value(result.received, 6)} USDC ·{' '}
            {result.slippageBps ?? 'N/A'} bps slippage
          </div>
          <div>
            {result.reproduced
              ? 'Quote reproduced from snapshot.'
              : 'Signature and on-chain record checked.'}
          </div>
          <a href={explorer(result.signature)} target="_blank" rel="noreferrer">
            Explorer <ArrowUpRight />
          </a>{' '}
          <a href={'#genesis/pilot?signature=' + result.signature}>
            Receipt link <ArrowUpRight />
          </a>
        </div>
      )}
    </section>
  )
}
export default function Pilot({ signature }: { signature: string }) {
  const [order, update] = useState<Order>(first),
    [quote, price] = useState<Quote>()
  const [busy, wait] = useState(false),
    [message, say] = useState(''),
    [failed, fail] = useState(false),
    [refresh, bump] = useState(0)
  const [session, connect] = useState<{ wallet: Wallet; owner: string; brand: string }>(),
    [state, set] = useState<Account>(),
    [draft, change] = useState<Policy>(defaultPolicy)
  const [review, stage] = useState<Preview>(),
    [saved, keep] = useState<PilotReceipt | null>(recover)
  const dev = order.cluster === 'devnet',
    stored = state?.policy,
    s = review?.summary
  const valid =
    /^[1-9][0-9]{0,6}$/.test(order.amount) &&
    Number(order.amount) <= 1000000 &&
    /^(0|[1-9][0-9]?|100)$/.test(order.tolerance)
  const run = async (text: string, job: () => Promise<string>) => {
    if (busy) return
    wait(true)
    fail(false)
    say(text)
    try {
      say(await job())
    } catch (e) {
      fail(true)
      say(error(e))
    } finally {
      wait(false)
    }
  }
  const reset = () => {
    stage(undefined)
    say('')
    price(undefined)
  }
  const modify = (patch: Partial<Order>) => {
    reset()
    update({ ...order, ...patch })
  }
  const select = (cluster: Order['cluster']) => {
    modify({ cluster, pool: routes[cluster][0].pool })
    connect(undefined)
    set(undefined)
    change(defaultPolicy)
  }
  const read = async (owner: string) => {
    const rpc = devnetConnection(),
      v = await verifyPilot(rpc)
    const account = await pilotState(owner, rpc, v.observedSlot)
    set(account)
    change(account.policy?.policy ?? defaultPolicy)
    return account
  }
  const link = (brand: string) =>
    void run('Connecting to ' + brand + '…', async () => {
      stage(undefined)
      price(undefined)
      connect(undefined)
      set(undefined)
      const h = window as typeof window & { phantom?: { solana?: Wallet }; solflare?: Wallet }
      const w = brand === 'Phantom' ? h.phantom?.solana : h.solflare
      if (!w?.connect || !w.signTransaction)
        throw Error('Open this page with ' + brand + ' enabled and select devnet.')
      await w.connect()
      if (!w.publicKey) throw Error('No wallet selected.')
      const owner = String(w.publicKey)
      await read(owner)
      if (String(w.publicKey) !== owner) throw Error('Wallet changed. Reconnect.')
      connect({ wallet: w, owner, brand })
      return 'Connected on devnet. Each change needs your signature.'
    })
  const request = () =>
    void run('Reading confirmed Meteora accounts…', async () => {
      stage(undefined)
      price(undefined)
      const { quote: q } = await getData<{ quote: Quote }>({ action: 'quote', ...order }, async () => ({
        quote: (await pilotQuote(order)).route,
      }))
      if (
        q.request.pool !== order.pool ||
        q.request.amount !== order.amount ||
        q.request.mode !== order.mode ||
        q.request.tolerance !== order.tolerance
      )
        throw Error('Quote mismatch. Refresh.')
      price(q)
      return (dev ? 'Devnet' : 'Mainnet') + ' quote · slot ' + q.slot
    })
  const prepare = (action?: Action) =>
    void run('Checking the guard and simulating on devnet…', async () => {
      stage(undefined)
      if (!session || String(session.wallet.publicKey) !== session.owner)
        throw Error('Reconnect your wallet.')
      if (action === 'save') limits(draft)
      const intent: Intent = action
        ? {
            kind: 'policy',
            cluster: 'devnet',
            action,
            revision: stored?.revision ?? '0',
            policy: action === 'save' ? draft : undefined,
          }
        : { kind: 'swap', order }
      const next = await reviewPilot(intent, session.wallet, true)
      stage(next)
      price(next.summary.quote)
      return 'Simulation passed. Review the details before signing.'
    })
  const sign = () =>
    void run('Confirm in your devnet wallet…', async () => {
      if (!review || !session) throw Error('Review again.')
      stage(undefined)
      const receipt = await review.signAndSend((r) => {
        localStorage.setItem(storage, JSON.stringify(r))
        keep(r)
      })
      for (let i = 0; i < 12; i++) {
        const status = await reconcilePilot(receipt.signature, receipt.lastValidBlockHeight)
        if (status.state === 'failed') throw Error('Devnet rejected the transaction. Check the signature.')
        if (['confirmed', 'finalized'].includes(status.state)) {
          bump((n) => n + 1)
          await read(session.owner)
          return 'Devnet ' + receipt.kind + ' ' + status.state + '.'
        }
        await new Promise((r) => setTimeout(r, 1400))
      }
      return 'Pending. Check the saved signature before trying again.'
    })
  const cfg = s?.intent.kind === 'policy' ? s.intent : null
  return (
    <div className="pilot">
      <div className="pilot-strip">
        <div className="pilot-net" role="group" aria-label="Network">
          {(['mainnet', 'devnet'] as const).map((name) => (
            <button
              key={name}
              disabled={busy}
              aria-pressed={order.cluster === name}
              onClick={() => select(name)}
            >
              {name === 'mainnet' ? 'Mainnet' : 'Devnet'}
            </button>
          ))}
        </div>
        <span>
          {dev ? (
            <>
              <Radio /> Devnet · test tokens only
            </>
          ) : (
            <>
              <LockKeyhole /> Read only · mainnet signing locked
            </>
          )}
        </span>
      </div>
      <div className="pilot-split">
        <section className="gcard">
          <div className="pilot-row">
            <h2>Swap desk</h2>
            <span className="gchip">SOL / USDC</span>
          </div>
          <fieldset disabled={busy}>
            <div className="pilot-pair">
              {(['in', 'out'] as const).map((mode) => (
                <button
                  key={mode}
                  aria-pressed={order.mode === mode}
                  onClick={() => modify({ mode, amount: mode === 'in' ? '1000000' : '10000' })}
                >
                  Exact {mode === 'in' ? 'input' : 'output'}
                </button>
              ))}
            </div>
            <label>
              Pool
              <select
                aria-label="Pool"
                value={order.pool}
                onChange={(e) => modify({ pool: e.target.value })}
              >
                {routes[order.cluster].map((r) => (
                  <option key={r.pool} value={r.pool}>
                    Meteora {r.venue} · {trim(r.pool)}
                  </option>
                ))}
              </select>
            </label>
            <div className="ginputs">
              <label>
                {order.mode === 'in' ? 'Input · lamports' : 'Output · USDC base units'}
                <input
                  inputMode="numeric"
                  value={order.amount}
                  onChange={(e) => modify({ amount: e.target.value })}
                />
              </label>
              <label>
                Slippage · bps
                <input
                  inputMode="numeric"
                  value={order.tolerance}
                  onChange={(e) => modify({ tolerance: e.target.value })}
                />
              </label>
            </div>
            <div className="pilot-price">
              <div>
                <small>{order.mode === 'in' ? 'You pay' : 'Maximum debit'}</small>
                <strong>
                  {quote
                    ? value(quote.maximum)
                    : valid && order.mode === 'in'
                      ? value(order.amount)
                      : '···'}{' '}
                  <em>SOL</em>
                </strong>
              </div>
              <ArrowDown />
              <div>
                <small>{order.mode === 'in' ? 'Minimum received' : 'You receive'}</small>
                <strong>
                  {quote
                    ? value(quote.minimum, 6)
                    : valid && order.mode === 'out'
                      ? value(order.amount, 6)
                      : '···'}{' '}
                  <em>USDC</em>
                </strong>
              </div>
            </div>
            <button className="gcta" disabled={!valid} onClick={request}>
              {dev ? 'Get devnet quote' : 'Get mainnet quote'} <ArrowUpRight />
            </button>
            {!valid && <p>Enter 1 to 1,000,000 base units and 0 to 100 bps.</p>}
          </fieldset>
          {quote && (
            <div className="pilot-result" data-testid="pilot-quote">
              <strong>
                {quote.venue} · slot {quote.slot}
              </strong>
              <div>
                Quoted {value(quote.input)} SOL → {value(quote.out, 6)} USDC
              </div>
              <div>
                Pool fee {quote.fee} base units · {trim(quote.feeMint)}
              </div>
              <small>Snapshot {trim(quote.stateId)}</small>
            </div>
          )}
          {dev && (
            <button
              className="pilot-wide"
              disabled={busy || !valid || !stored || stored.paused || !state?.circuit.open}
              onClick={() => prepare()}
            >
              Simulate &amp; review swap
            </button>
          )}
        </section>
        <section className="gcard">
          <div className="pilot-row">
            <h2>{dev ? 'Wallet policy' : 'Pilot limits'}</h2>
            <ShieldCheck />
          </div>
          {!dev ? (
            <>
              <p>
                Read live prices from the approved Meteora DLMM pool. The guard runs on devnet while
                independent review and multisig custody are pending.
              </p>
              <div className="pilot-spec">
                {[
                  ['Per trade', '0.001 SOL'],
                  ['Daily limit · UTC', '0.004 SOL'],
                  ['Minimum reserve', '0.01 SOL'],
                  ['Maximum slippage', '100 bps'],
                  ['Limit increases', '24 hours'],
                ].map(([k, v]) => (
                  <div key={k}>
                    <span>{k}</span>
                    <strong>{v}</strong>
                  </div>
                ))}
              </div>
              <p>Try both Meteora venues with test tokens. Each wallet sets its own tighter limits.</p>
              <button disabled={busy} onClick={() => select('devnet')}>
                Switch to devnet <ChevronRight />
              </button>
            </>
          ) : (
            <>
              {!session ? (
                <>
                  <p>
                    Select devnet in your wallet. Connect to see your on-chain limits and remaining UTC
                    budget. A new policy requires a separate signature.
                  </p>
                  <div className="pilot-pair">
                    {['Phantom', 'Solflare'].map((b) => (
                      <button key={b} disabled={busy} onClick={() => link(b)}>
                        {b}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <p>
                    {session.brand} · {trim(session.owner)} ·{' '}
                    {stored?.paused ? 'Paused' : stored ? 'Active' : 'No policy'} · Circuit{' '}
                    {state?.circuit.open ? 'open' : 'paused'}
                  </p>
                  {stored && (
                    <>
                      <div className="pilot-row">
                        <span>Remaining today</span>
                        <strong>{value(stored.remaining)} SOL</strong>
                      </div>
                      <progress max={stored.policy.daily} value={stored.spent} />
                    </>
                  )}
                  <fieldset disabled={busy}>
                    <div className="ginputs">
                      {(
                        [
                          ['perTrade', 'Per trade · lamports'],
                          ['daily', 'Daily · lamports'],
                          ['reserve', 'Reserve · lamports'],
                          ['maxSlippageBps', 'Maximum bps'],
                        ] as const
                      ).map(([k, l]) => (
                        <label key={k}>
                          {l}
                          <input
                            inputMode="numeric"
                            value={draft[k]}
                            onChange={(e) => {
                              reset()
                              change({ ...draft, [k]: e.target.value })
                            }}
                          />
                        </label>
                      ))}
                    </div>
                    <div className="pilot-pair">
                      {routes.devnet.map(({ pool, venue }) => (
                        <label key={pool}>
                          <input
                            type="checkbox"
                            checked={draft.pools.includes(pool)}
                            onChange={(e) => {
                              reset()
                              change({
                                ...draft,
                                pools: e.target.checked
                                  ? [...draft.pools, pool]
                                  : draft.pools.filter((p) => p !== pool),
                              })
                            }}
                          />
                          {venue}
                        </label>
                      ))}
                    </div>
                    <div className="pilot-pair">
                      <button onClick={() => prepare('save')}>
                        {stored?.paused ? 'Schedule resume' : 'Review policy'}
                      </button>
                      {stored && !stored.paused && (
                        <button onClick={() => prepare('pause')}>Pause now</button>
                      )}
                    </div>
                    {stored?.pending && (
                      <>
                        <p>Pending until {new Date(stored.pending.effectiveAt * 1000).toUTCString()}</p>
                        <div className="pilot-pair">
                          <button disabled={!stored.pending.ready} onClick={() => prepare('activate')}>
                            Activate
                          </button>
                          <button onClick={() => prepare('cancel')}>Cancel change</button>
                        </div>
                      </>
                    )}
                    <div className="pilot-pair">
                      <button
                        onClick={() =>
                          void run('Reading state…', async () => {
                            stage(undefined)
                            await read(session.owner)
                            return 'Policy refreshed.'
                          })
                        }
                      >
                        Refresh policy
                      </button>
                      <button onClick={() => select('devnet')}>Disconnect</button>
                    </div>
                  </fieldset>
                </>
              )}
              <p>
                Lower limits apply immediately. Raising a limit or resuming requires a 24-hour wait and a
                second signature. Pausing cancels pending changes.
              </p>
            </>
          )}
        </section>
      </div>
      {message && (
        <div role="status" className={'pilot-note ' + (failed ? 'error' : '')}>
          {message}
        </div>
      )}
      {review && s && (
        <section className="gcard pilot-review">
          <h2>Review devnet {cfg?.action ?? 'swap'}</h2>
          <p>
            Wallet {s.trader}
            <br />
            Guard {s.program}
            <br />
            Policy revision {s.stored?.revision ?? 0} · Circuit {s.circuit.revision}
          </p>
          {cfg ? (
            <pre>
              {JSON.stringify(
                cfg.policy ?? (cfg.action === 'activate' ? s.stored?.pending?.policy : cfg.action),
                null,
                2,
              )}
            </pre>
          ) : (
            <p>
              Simulated debit {s.paid} lamports · Credit {s.received} USDC base units
              <br />
              Maximum debit {s.quote?.maximum} · Minimum credit {s.quote?.minimum} ·{' '}
              {s.quote?.request.tolerance} bps
              <br />
              Pool {s.quote?.request.pool}
              <br />
              Compute limit {s.units} · {s.microLamports} µ-lamports per CU
            </p>
          )}
          <p>
            Network fee {s.fee} · Rent {s.rent} · Wrap {s.topup} lamports
            <br />
            Expires by slot {s.expiresAtSlot} or block height {s.lastValidBlockHeight}
          </p>
          <div className="pilot-pair">
            <button className="gcta" disabled={busy} onClick={sign}>
              Approve in wallet
            </button>
            <button disabled={busy} onClick={() => stage(undefined)}>
              Discard
            </button>
          </div>
        </section>
      )}
      {saved && (
        <div className="gcard">
          <h2>Last devnet submission</h2>
          <p>
            Check the saved signature before retrying a pending transaction. Your wallet may have signed it
            even if the RPC timed out.
          </p>
          <div className="pilot-row">
            <a href={explorer(saved.signature)}>
              {trim(saved.signature)} <ArrowUpRight />
            </a>
            <button
              disabled={busy}
              onClick={() =>
                void run(
                  'Checking signature…',
                  async () =>
                    'Devnet status · ' +
                    (await reconcilePilot(saved.signature, saved.lastValidBlockHeight)).state,
                )
              }
            >
              Check status
            </button>
            {saved.kind === 'swap' && (
              <button onClick={() => save('pilot-' + saved.signature + '.json', JSON.stringify(saved))}>
                Save receipt <Download />
              </button>
            )}
          </div>
        </div>
      )}
      <ActivityPanel signature={signature} refresh={refresh} />
      <div className="gcard">
        <div className="pilot-row">
          <h2>Developer access</h2>
          <Activity />
        </div>
        <p>
          Lean 4 and AnTT check the models off-chain. The Rust guard checks their commitment, transaction
          limits and token balance changes on Solana. The devnet upgrade authority is a test wallet. Two
          test operators must approve a change to the circuit.
        </p>
        <div className="pilot-row">
          <a href="/api/pilot">
            Read API <ArrowUpRight />
          </a>
          <a href="https://github.com/DevLabs99/MKI.AnTT/blob/main/docs/pilot.md">
            SDK guide <ArrowUpRight />
          </a>
          <a href={asset('/mki-tools.zip')} download>
            Developer kit <Download />
          </a>
          <a href={'https://explorer.solana.com/address/' + network.devnet.program + '?cluster=devnet'}>
            Guard <ArrowUpRight />
          </a>
        </div>
        <details>
          <summary>Check build and proof hashes</summary>
          <p>
            Guard {network.devnet.program}
            <br />
            Binary {build.binary}
            <br />
            Models {build.models}
            <br />
            Lean {build.lean} · AnTT {build.antt}
          </p>
        </details>
      </div>
    </div>
  )
}
