import { lazy, useState, useRef, useEffect, Suspense } from 'react'
import { ArrowRight, Check, Download, Play, RotateCcw } from 'lucide-react'
import { BrowserQuoteRpc } from './browser-quote'
import { asset } from './asset'
import { compile, save, type Files } from './program'
import {
  buildExecution,
  parseRequest,
  checkReport,
  same,
  type ExecutionReport,
  type Request13,
  type ExecutionBuild,
  type SwapQuote,
} from './execution.ts'
import fixtures from './execution-records.json'
const Publish = lazy(() => import('./Publish'))
const runs = fixtures as unknown as ExecutionReport[]
const short = (s: string) => s.slice(0, 5) + '…' + s.slice(-4)
const units = (s: string) => BigInt(s).toLocaleString('en-US')
const symbol = (s: string) =>
  s === 'So11111111111111111111111111111111111111112'
    ? 'WSOL'
    : s === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
      ? 'USDC'
      : short(s)
const explain = [
  'The exact input reached the pool. The trader received the full quote.',
  'An extra SPL transfer removed the available slack. The final balance met the floor exactly.',
  'The swap succeeded, then a transfer left the trader one unit below the floor. The guard reverted the transaction.',
  'An additional transfer spent one more input unit than authorised. Both token balances rolled back.',
  'The opening balance differed from the signed value. The guard stopped the transaction before the swap.',
  'The final instruction supplied a modified rounding witness. The guard rejected it and reverted the swap.',
]
type View = {
  q: SwapQuote
  r?: ExecutionReport
  b?: ExecutionBuild
  origin: 'Recorded' | 'Imported' | 'Fresh quote' | 'Local' | 'Hosted'
}
export default function Execution() {
  const [req, set] = useState<Request13>(runs[0].request),
    [view, display] = useState<View | undefined>({ q: runs[0].q, r: runs[0], origin: 'Recorded' })
  const [key, unlock] = useState(''),
    [host, choose] = useState('hosted'),
    [msg, say] = useState(''),
    [pending, busy] = useState(false),
    [sel, select] = useState(2)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const preset = runs.find((r) => same(r.request, req))
  let problem = ''
  try {
    parseRequest(req)
  } catch {
    problem = 'Enter a valid pool address, positive raw input and tolerance from 0 to 9,999 bps.'
  }
  function change(next: Request13) {
    set(next)
    say('')
    select(2)
    const r = runs.find((v) => same(v.request, next))
    display(r ? { q: r.q, r, origin: 'Recorded' } : undefined)
  }
  async function run(mode: 'quote' | 'native' | 'record' | 'import', file?: File) {
    const c = (controller.current = new AbortController())
    const signal = c.signal,
      timer = setTimeout(() => c.abort(), 185000)
    busy(true)
    display(undefined)
    select(2)
    say('Opening the Meteora SDKs…')
    try {
      const market = await import('./market.mjs')
      let r: ExecutionReport | undefined,
        origin: View['origin'] = 'Recorded',
        order = req
      if (mode === 'native') {
        if (!key.trim()) throw Error('Enter your runner code.')
        say('Reading a fresh bank and running LiteSVM, Lean 4 and AnTT…')
        const remote = host === 'hosted'
        const response = await fetch(
          remote ? 'https://mki-lab-staging.up.railway.app/v1/check' : 'http://127.0.0.1:41920/execution',
          {
            method: 'POST',
            redirect: 'error',
            signal,
            credentials: 'omit',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key.trim() },
            body: JSON.stringify(remote ? { action: 'execution', request: req } : req),
          },
        )
        if (response.status === 401 || response.status === 403)
          throw Error('The runner rejected this code or origin.')
        if (!response.ok)
          throw Error(
            'Runner ' +
              response.status +
              ' · ' +
              String(
                (await response.json().catch(() => null))?.error ??
                  'Check the pool, tools and pairing code.',
              ).slice(0, 230),
          )
        origin = remote ? 'Hosted' : 'Local'
        r = await response.json()
      } else if (mode === 'import') {
        if (!file || file.size > 400000) throw Error('Select an execution receipt under 400 KB.')
        const saved: ExecutionReport = JSON.parse(await file.text())
        if (saved?.format !== 'mki.execution/1') throw Error('Choose a Verified Execution receipt.')
        r = saved
        order = parseRequest(saved.request)
        origin = 'Imported'
      } else if (mode === 'record') r = preset
      else {
        say('Reading confirmed mainnet accounts…')
        const { snapshot } = await market.capture(order, false, new BrowserQuoteRpc(signal))
        const q = (await market.quote(order, snapshot)) as SwapQuote
        if (!signal.aborted) {
          display({ q, origin: 'Fresh quote' })
          say('Read-only quote. A rehearsal obtains a new snapshot and can return a different price.')
        }
        return
      }
      if (!r) throw Error('Missing receipt.')
      say('Repricing the snapshot and compiling the guard twice…')
      const q = (await market.quote(order, r.snapshot)) as SwapQuote
      const files: Files = await (await fetch(asset('/engine/examples.json'), { signal })).json()
      const b = await buildExecution(order, q.out, files.lib, (i) =>
        compile(i.name, i.source, i.lib, i.version, signal),
      )
      await checkReport(r, order, q, b)
      if (!signal.aborted) {
        set(order)
        display({ r, q, b, origin })
        say('Quote, guard and receipt match.')
      }
    } catch (e) {
      say(signal.aborted ? 'Check cancelled.' : (e instanceof Error ? e.message : String(e)).slice(0, 300))
    } finally {
      clearTimeout(timer)
      busy(false)
    }
  }
  const q = view?.q,
    r = view?.r,
    b = view?.b,
    c = r?.cases[sel]
  return (
    <>
      <div className="gcols xe">
        <section className="gcard">
          <div className="gline">
            <h2>Meteora swap</h2>
            <span className="gchip">Exact input</span>
          </div>
          <fieldset disabled={pending}>
            <div className="xe-venues">
              {runs.map((d) => (
                <button
                  key={d.q.venue}
                  aria-pressed={req.pool === d.request.pool}
                  onClick={() => change(d.request)}
                >
                  {d.q.venue}
                </button>
              ))}
            </div>
            <label>
              Pool address
              <input
                value={req.pool}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => change({ ...req, pool: e.target.value.trim() })}
              />
            </label>
            <div className="ginputs">
              <label>
                Input · raw units
                <input
                  inputMode="numeric"
                  value={req.amount}
                  onChange={(e) => change({ ...req, amount: e.target.value })}
                />
              </label>
              <label>
                Slippage · bps
                <input
                  inputMode="numeric"
                  value={req.tolerance}
                  onChange={(e) => change({ ...req, tolerance: e.target.value })}
                />
              </label>
            </div>
            <label>
              Direction
              <select
                value={req.side}
                onChange={(e) => change({ ...req, side: e.target.value as Request13['side'] })}
              >
                <option value="AtoB">Token A → Token B</option>
                <option value="BtoA">Token B → Token A</option>
              </select>
            </label>
            <div className="gline grow">
              {preset && (
                <button className="gcta" onClick={() => run('record')}>
                  <RotateCcw />
                  Rebuild example
                </button>
              )}
              <button disabled={!!problem} className={!preset ? 'gcta' : ''} onClick={() => run('quote')}>
                Get live quote <ArrowRight />
              </button>
            </div>
            <details>
              <summary>Run a fresh simulation</summary>
              <label>
                Runner
                <select
                  value={host}
                  onChange={(e) => {
                    choose(e.target.value)
                    unlock('')
                  }}
                >
                  <option value="hosted">Hosted · private</option>
                  <option value="local">Local · paired</option>
                </select>
              </label>
              <label>
                Runner code
                <input
                  type="password"
                  value={key}
                  onChange={(e) => unlock(e.target.value)}
                  autoComplete="off"
                />
              </label>
              <div className="gline grow">
                <button className="gcta" disabled={!!problem || !key.trim()} onClick={() => run('native')}>
                  <Play />
                  Run rehearsal
                </button>
                <a href="#genesis/agents">Runner setup ↗</a>
              </div>
            </details>
            <details>
              <summary>Check a saved swap</summary>
              <label>
                Import receipt
                <input
                  type="file"
                  accept=".json"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void run('import', f)
                    e.target.value = ''
                  }}
                />
              </label>
            </details>
          </fieldset>
          {pending && <button onClick={() => controller.current?.abort()}>Cancel</button>}
          <p role="status" className={problem || (!pending && !view) ? 'warn' : 'good'}>
            {problem || msg}
          </p>
          <p>
            Classic SPL accounts only. No wallet or mainnet broadcast. Live quotes send the pool address to
            PublicNode’s Solana RPC.
          </p>
        </section>
        <section className="gcard">
          <div className="gline">
            <h2>Execution trace</h2>
            {view && (
              <span className="gchip">
                {view.origin} · {q?.venue}
              </span>
            )}
          </div>
          {q ? (
            <>
              <p>
                Slot {q.slot} · {symbol(q.from)} → {symbol(q.to)}
              </p>
              <div className="xe-values">
                <div>
                  Quoted output<strong>{units(q.out)}</strong>
                </div>
                <div>
                  Minimum output<strong>{units(q.minimum)}</strong>
                </div>
              </div>
              <p>
                Raw units · max debit {units(req.amount)} · fee {units(q.fee)} {symbol(q.feeMint)}
                {q.bins.length
                  ? ' · ' + q.bins.length + (q.bins.length === 1 ? ' bin array' : ' bin arrays')
                  : ''}
              </p>
              {r && c ? (
                <>
                  <div className="xe-cases">
                    {r.cases.map((x, i) => (
                      <button key={x.label} aria-pressed={sel === i} onClick={() => select(i)}>
                        <span>{x.label}</span>
                        {x.code ? (
                          <span className="warn">
                            {x.code === 7110 ? 'Blocked' : 'Reverted'} · {x.code}
                          </span>
                        ) : (
                          <span className="good">
                            <Check />
                            Passed
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                  <p className="xe-why">{explain[sel]}</p>
                  <div className="gline xe-deltas">
                    <span>Debit {units(c.input)}</span>
                    <span>Credit {units(c.output)}</span>
                    <span>{units(String(c.cu))} CU</span>
                  </div>
                  <details>
                    <summary>Transaction logs · {c.bytes} bytes</summary>
                    <pre>{c.logs.join('\n')}</pre>
                  </details>
                </>
              ) : (
                <p>Quote only. Run a fresh simulation to check execution.</p>
              )}
              <details>
                <summary>Swap accounts and instruction</summary>
                <pre>{JSON.stringify(q, null, 2)}</pre>
                <a href={'#genesis/explorer?program=' + q.instruction.program}>Monitor venue upgrades ↗</a>
              </details>
            </>
          ) : (
            <p>
              {pending ? 'Waiting for results…' : 'Choose an example or get a live quote for your order.'}
            </p>
          )}
        </section>
      </div>
      {r && (
        <section className="gcard">
          <div className="gline">
            <h2>Execution receipt</h2>
            <button
              onClick={() => save('execution-' + r.id.slice(0, 12) + '.json', JSON.stringify(r, null, 2))}
            >
              <Download />
              Save receipt
            </button>
          </div>
          <p className="gid">{r.id}</p>
          <p>
            {view.origin === 'Recorded'
              ? 'Recorded LiteSVM run on a mainnet snapshot. '
              : view.origin === 'Imported'
                ? 'Imported evidence. '
                : 'Fresh LiteSVM run. '}
            Lean 4 and AnTT check the arithmetic off-chain. The guard enforces balance limits in the
            composed transaction. Receipts are unsigned. Rebuilding checks consistency. A native replay
            reruns the proofs and swap.
          </p>
          <details>
            <summary>Build and proof commitments</summary>
            <pre>
              {JSON.stringify(
                { venue: r.snapshot.deployment, guard: r.commitments, tools: r.tools },
                null,
                2,
              )}
            </pre>
          </details>
          {b && (
            <>
              {Object.entries({
                'Rattle guard': b.program,
                Policy: JSON.stringify(b.spec, null, 2),
                'Lean 4': b.proofs.lean,
                AnTT: b.proofs.antt,
              }).map(([k, v]) => (
                <details key={k}>
                  <summary>{k}</summary>
                  <pre>{v}</pre>
                </details>
              ))}
              {(view.origin === 'Hosted' || view.origin === 'Local') && (
                <details>
                  <summary>Deploy and record on devnet</summary>
                  <Suspense fallback={<p>Opening devnet…</p>}>
                    <Publish key={r.id} b={{ build: b.build, commitments: r.commitments }} />
                  </Suspense>
                </details>
              )}
            </>
          )}
        </section>
      )}
    </>
  )
}
