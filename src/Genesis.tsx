import { useState, useEffect, lazy, Suspense, useRef } from 'react'
import {
  Gauge,
  ArrowUpRight,
  Fingerprint,
  ArrowRightLeft,
  Play,
  Download,
  ChevronRight,
  Images,
  BookOpen,
  SquareTerminal,
  Activity,
  Telescope,
  RotateCcw,
  Boxes,
  ShieldCheck,
} from 'lucide-react'
import { asset } from './asset'
import { compile, save, type Files } from './program'
import {
  buildSettlement,
  generateSettlement,
  terms,
  reference,
  shareParams,
  validateReport,
  type Report,
  type Order,
  type Settlement,
} from './genesis.ts'
import examples from './settlements.json'
import './genesis.css'

const Studio = lazy(() => import('./Studio'))
const ChainRoom = lazy(() => import('./ChainRoom'))
const Publish = lazy(() => import('./Publish'))
const Execution = lazy(() => import('./Execution'))
const Transactions = lazy(() => import('./Transactions.tsx'))
const Pilot = lazy(() => import('./Pilot.tsx'))
const tabs = [
  ['pilot', 'Pilot', Gauge],
  ['transactions', 'Transactions', Fingerprint],
  ['execution', 'Execution', ArrowRightLeft],
  ['settlement', 'Settlement', ShieldCheck],
  ['studio', 'Studio', SquareTerminal],
  ['defi', 'DeFi lab', Activity],
  ['explorer', 'Proof explorer', Telescope],
  ['replay', 'Replay', RotateCcw],
  ['agents', 'Agents', Boxes],
] as const
const fields = {
  quote: 'Quoted output',
  tolerance: 'Slippage · bps',
  cap: 'Per-leg cap',
  received: 'Received',
}
const frames = ['network', 'prover', 'guards', 'agents', 'compare', 'archive']
const json = (name: string, value: unknown) => save(name + '.json', JSON.stringify(value, null, 2))
const eText = (e: unknown) => (e instanceof Error ? e.message : String(e))
function paramOrder(p: URLSearchParams) {
  return Object.fromEntries(Object.keys(reference).map((k) => [k, p.get(k) ?? ''])) as Order
}
function OrderPanel({ link }: { link?: URLSearchParams }) {
  const [order, set] = useState(link ? paramOrder(link) : reference),
    [key, unlock] = useState(''),
    [mode, choose] = useState('examples')
  const [status, say] = useState(''),
    [pending, busy] = useState(false),
    [which, select] = useState('program')
  const [result, show] = useState<{ b: Settlement; r?: Report; source: string }>()
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const expected = link?.get('id')
  let limits: ReturnType<typeof terms> | undefined,
    problem = ''
  try {
    limits = terms(order)
  } catch (e) {
    problem = eText(e)
  }
  const src = limits ? generateSettlement(order) : null
  function reset(p: Order) {
    if (link) location.hash = '#genesis/settlement'
    set(p)
    show(undefined)
    say('')
  }
  async function run(imported?: File) {
    busy(true)
    say('Compiling twice and checking the build inputs…')
    show(undefined)
    const cancel = (controller.current = new AbortController())
    const signal = cancel.signal
    const timer = setTimeout(() => cancel.abort(), 185000)
    try {
      const files: Files = await (await fetch(asset('/engine/examples.json'), { signal })).json()
      const b = await buildSettlement(order, files.lib, (q) =>
        compile(q.name, q.source, q.lib, q.version, signal),
      )
      let r: Report | undefined,
        source = ''
      if (imported) {
        if (imported.size > 300000) throw Error('Receipt exceeds 300 KB.')
        r = JSON.parse(await imported.text())
        if (!r) throw Error('Empty receipt.')
        source = 'Imported · unsigned, consistency only'
      } else if (mode === 'examples') {
        r = (examples as Report[]).find((item) =>
          Object.keys(fields).every((k) => item.order[k as keyof Order] === order[k as keyof Order]),
        )
        source = 'Recorded native run · rebuilt in this browser'
      } else {
        if (!key.trim()) throw Error('Enter the private runner code.')
        const hosted = mode === 'hosted'
        if (hosted) {
          const status = await fetch('https://mki-lab-staging.up.railway.app/health', {
            redirect: 'error',
            signal,
            cache: 'no-store',
          })
          if (!status.ok || !(await status.json()).settlement)
            throw Error('This worker does not yet support Genesis. Select Local runner for fresh checks.')
        }
        say('Running Lean 4, AnTT and LiteSVM in parallel…')
        const res = await fetch(
          hosted ? 'https://mki-lab-staging.up.railway.app/v1/check' : 'http://127.0.0.1:41920/genesis',
          {
            method: 'POST',
            redirect: 'error',
            signal,
            headers: { Authorization: 'Bearer ' + key.trim(), 'Content-Type': 'application/json' },
            body: JSON.stringify(hosted ? { action: 'genesis', order } : order),
          },
        )
        if (!res.ok)
          throw Error(
            'Runner returned ' + res.status + '. Check the code, origin and installed runner version.',
          )
        r = await res.json()
        if (!r) throw Error('Runner returned no result.')
        source = hosted ? 'Fresh · protected worker' : 'Fresh · local runner'
      }
      if (r) await validateReport(order, b, r)
      if (link && (!expected || (r && expected !== r.id)))
        throw Error('Receipt ID does not match this link.')
      show({ b, r, source })
      say(r ? '' : 'Builds match. Pair a runner or import the matching receipt for this custom order.')
    } catch (e) {
      say(signal.aborted ? 'Check stopped.' : eText(e))
    } finally {
      clearTimeout(timer)
      busy(false)
    }
  }
  const r = result?.r,
    b = result?.b
  return (
    <>
      <div className="gcols">
        <section className="gcard">
          <div className="gline">
            <h2>{link ? 'Check a receipt' : 'Settlement guard'}</h2>
            <span className="gchip">SPL TOKEN</span>
          </div>
          {link && (
            <p>
              Requested receipt · {expected || 'Missing ID'} <a href="#genesis">Exit</a>
            </p>
          )}
          <p>
            Set a minimum output and maximum debit in raw token units. Test both transfers in one
            transaction.
          </p>
          <fieldset disabled={pending || !!link} className="ginputs">
            {(Object.keys(fields) as (keyof Order)[]).map((k) => (
              <label key={k}>
                {fields[k]}
                <input
                  value={order[k]}
                  inputMode="numeric"
                  maxLength={20}
                  onChange={(e) => reset({ ...order, [k]: e.target.value })}
                />
              </label>
            ))}
          </fieldset>
          <div className="gline grow">
            <button disabled={pending} onClick={() => reset(reference)}>
              At minimum
            </button>
            <button disabled={pending} onClick={() => reset({ ...reference, received: '9949' })}>
              One unit short
            </button>
          </div>
          <div className="gline gsummary">
            {limits ? (
              <>
                <span>
                  Minimum <b>{String(limits.minimum)}</b>
                </span>
                <strong className={limits.pass ? 'good' : 'warn'}>
                  {limits.pass ? 'Within limit' : 'Below floor'}
                </strong>
              </>
            ) : (
              <span role="alert" className="warn">
                {problem}
              </span>
            )}
          </div>
          <div className="gline grow">
            <label>
              Evidence
              <select
                disabled={pending}
                value={mode}
                onChange={(e) => {
                  choose(e.target.value)
                  unlock('')
                  show(undefined)
                  say('')
                }}
              >
                <option value="examples">Recorded examples</option>
                <option value="local">Local runner</option>
                <option value="hosted">Protected worker</option>
              </select>
            </label>
            {mode !== 'examples' && (
              <label>
                Private code
                <input
                  type="password"
                  autoComplete="off"
                  disabled={pending}
                  value={key}
                  onChange={(e) => unlock(e.target.value)}
                />
              </label>
            )}
          </div>
          {mode === 'examples' ? (
            <p>Both presets include recorded results. Custom orders need a runner for fresh proofs.</p>
          ) : (
            <p>
              {mode === 'local'
                ? 'Start npm run verified:serve on your computer.'
                : 'Requires a Genesis-enabled staging worker.'}{' '}
              Only the four numbers are sent with your code.
            </p>
          )}
          <div className="gline grow">
            <button className="gcta" disabled={!limits || pending} onClick={() => run()}>
              <Play />
              {pending ? 'Checking…' : 'Run checks'}
            </button>
            {pending ? (
              <button onClick={() => controller.current?.abort()}>Stop</button>
            ) : (
              <button disabled={!limits} onClick={() => json('order', order)}>
                Save order
              </button>
            )}
          </div>
        </section>
        <section className="gcard gresults">
          <div className="gline">
            <h2>Release evidence</h2>
            <span className={'gchip ' + (r?.verdict === 'pass' ? 'good' : r ? 'warn' : '')}>
              {r?.verdict ?? (pending ? 'RUNNING' : b ? 'BUILT' : 'READY')}
            </span>
          </div>
          <p role="status">
            {status ||
              result?.source ||
              'Run both presets to see what changes when a trade falls one unit short.'}
          </p>
          <ol>
            {[
              ['Reproducible build', b ? 'Two matching builds' : 'Rattle → sBPF'],
              ['Arithmetic proofs', r ? 'Lean 4.36 · AnTT 3237c14' : 'Lean 4 + AnTT'],
              ['Atomic settlement', r ? r.cases.length + ' traces · ' + r.cases[0].cu + ' CU' : 'LiteSVM'],
              ['Signed order', r ? (r.verdict === 'pass' ? 'Settled' : 'Rolled back') : 'Final balances'],
            ].map(([name, info], i) => (
              <li
                key={name}
                className={i === 3 && r?.verdict === 'blocked' ? 'stop' : (i === 0 ? b : r) ? 'done' : ''}
              >
                <span>0{i + 1}</span>
                <b>{name}</b>
                <small>{info}</small>
              </li>
            ))}
          </ol>
          {r ? (
            <>
              <p className="gid">Receipt · {r.id}</p>
              <div className="gline grow">
                <button onClick={() => json('receipt', r)}>
                  <Download />
                  Receipt
                </button>
                <button
                  onClick={async () => {
                    const url = new URL(shareParams(order, r.id), location.href).href
                    try {
                      await navigator.clipboard.writeText(url)
                      say('Copied a link with the four inputs and receipt ID.')
                    } catch {
                      say(url)
                    }
                  }}
                >
                  Copy check link
                </button>
                <a
                  href="#traces"
                  onClick={(e) => {
                    e.preventDefault()
                    document.getElementById('traces')?.scrollIntoView()
                  }}
                >
                  View traces ↓
                </a>
              </div>
            </>
          ) : (
            <label className="gfile">
              Check a saved receipt
              <input
                disabled={!limits || pending}
                type="file"
                accept=".json"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void run(file)
                  e.target.value = ''
                }}
              />
            </label>
          )}
          <p>
            Lean and AnTT check the generated arithmetic model off-chain. The Solana program checks the
            certificate and signed balances. Receipts are unsigned and cover only these cases.
          </p>
          {b && <button onClick={() => save('settlement.so', b.build.so)}>Download sBPF</button>}
        </section>
      </div>
      {b && r && (
        <section className="gcard" id="traces">
          <h2>Transaction traces</h2>
          <p>
            Two classic SPL transfers and one guard per transaction. Local test accounts only. Deltas below
            reflect committed changes.
          </p>
          {r.cases.map((c) => (
            <details key={c.name}>
              <summary>
                {c.name} · {c.code ? 'Rolled back / ' + c.code : 'Settled'} · {c.cu} CU · {c.bytes} B
              </summary>
              <p>
                Debit {c.input} · Credit {c.output}
              </p>
              <pre>{c.logs.join('\n')}</pre>
            </details>
          ))}
          <details>
            <summary>Build commitments</summary>
            <pre>{JSON.stringify(r.commitments, null, 2)}</pre>
          </details>
          {r.verdict === 'pass' && !result.source.startsWith('Imported') && (
            <details>
              <summary>Deploy and record on devnet</summary>
              <Publish b={b} />
            </details>
          )}
        </section>
      )}
      {src && (
        <section className="gcard">
          <div className="gline">
            <h2>Generated sources</h2>
            <div className="gline grow">
              {['program', 'lean', 'antt', 'spec'].map((k) => (
                <button aria-pressed={which === k} key={k} onClick={() => select(k)}>
                  {k}
                </button>
              ))}
              <button
                onClick={() => {
                  save(
                    'settlement.' + (which === 'program' ? 'rt' : which === 'spec' ? 'json' : which),
                    which === 'program'
                      ? src.program
                      : which === 'spec'
                        ? JSON.stringify(src.spec, null, 2)
                        : src.proofs[which as 'lean' | 'antt'],
                  )
                }}
                aria-label="Save source"
              >
                <Download />
              </button>
            </div>
          </div>
          <pre>
            {which === 'program'
              ? src.program
              : which === 'spec'
                ? JSON.stringify(src.spec, null, 2)
                : src.proofs[which as 'lean' | 'antt']}
          </pre>
        </section>
      )}
    </>
  )
}

function Agents() {
  return (
    <section className="gcard">
      <h2>Run your own checks</h2>
      <p>
        Use Node 24 and the pinned native tools on Linux x64. Run these commands inside the unpacked kit.
        Proof checks use local compute. The pairing code stays in this tab.
      </p>
      <div className="gline grow">
        <a className="gcta" href={asset('/mki-tools.zip')} download="mki-tools.zip">
          Download developer kit <Download />
        </a>
        <a href="#agents">Agent setup</a>
        <a href="https://github.com/DevLabs99/MKI.AnTT">
          GitHub <ArrowUpRight />
        </a>
      </div>
      <pre>
        {
          'npm ci\nnpm run lab:prepare\nbash scripts/verified-tools.sh .tools/verified\nexport LEAN_SYSROOT="$PWD/.tools/verified/lean" ANTT="$PWD/.tools/verified/antt"\nnpm run execution -- --pool 5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6 --amount 10000000 --side AtoB --tolerance 50 --out swap.json\nnpm run verified:serve'
        }
      </pre>
      <h2>Check a devnet swap</h2>
      <p>
        Use the exported policy with the TypeScript client in src/transaction-sdk.ts or the read-only
        transaction_simulate MCP tool. See docs/transactions.md and docs/agents.md in the kit. Only your
        wallet can sign.
      </p>
      <pre>
        {
          'npm run test:transactions\nnpm run transactions:proofs\nnpm run transactions -- --discover\nnpm run transactions -- --mode out --amount 10000'
        }
      </pre>
      <h2>Automate a release</h2>
      <p>
        Agents can generate a policy, run proofs and simulations, or inspect a deployed program over MCP.
        They have no signing keys.
      </p>
      <pre>
        {
          'node agents/mki.mts\nnpm run execution -- --verify swap.json --replay\nnpm run genesis -- --plan order.json --verify receipt.json\nnpm run genesis:watch -- --program PROGRAM_ID --network devnet'
        }
      </pre>
      <p>
        TypeScript · src/settlement-client.ts builds a postcondition instruction. Rust · native/guard-sdk
        encodes the same instruction. Place it last and verify the initial balances before signing.
      </p>
    </section>
  )
}

export default function Genesis({ route, contractAddress }: { route: string; contractAddress?: string }) {
  const [frame, setFrame] = useState(0)
  const [ca, showCA] = useState(false)
  const [path, query] = route.split('?'),
    params = new URLSearchParams(query)
  const current = path.split('/')[1] || 'pilot'
  const tab = tabs.find((t) => t[0] === current)?.[0] ?? 'settlement'
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [route])
  return (
    <div className="genesis">
      <header className="gline">
        <a className="gbrand" href="#genesis">
          <img width="24" height="24" src={asset('/disk.svg')} alt="" />
          [MKI.<em>AnTT</em>]
        </a>
        <div className="gline grow">
          {contractAddress && (
            <button aria-expanded={ca} aria-controls="genesis-ca" onClick={() => showCA(!ca)}>
              Contract address
            </button>
          )}
          <a href="#launch" style={{ color: 'var(--o)' }}>MKI.Launch ↗</a>
          <a href="#album">
            <Images />
            Album
          </a>
          <a href="#docs">
            <BookOpen />
            Docs
          </a>
          <a href="https://github.com/DevLabs99/MKI.AnTT">
            GitHub <ArrowUpRight />
          </a>
        </div>
      </header>
      <main>
        {ca && contractAddress && (
          <div id="genesis-ca" className="gcard" role="status">
            {contractAddress}
          </div>
        )}
        {(tab === 'pilot' || tab === 'transactions' || tab === 'execution' || tab === 'settlement') && (
          <div className="ghero">
            <img
              key={frame}
              src={asset('/frames/' + frames[frame] + '.webp')}
              alt="Penguin at the Solana workbench"
            />
            <div>
              <small>V1.5.0 &nbsp; / &nbsp; SOLANA WORKBENCH</small>
              {tab === 'pilot' ? (
                <>
                  <h1 className="pilot-title">
                    Mainnet <span>Pilot</span>
                  </h1>
                  <p>
                    Price a SOL / USDC swap on mainnet.
                    <br />
                    Test your limits and settle on devnet.
                  </p>
                </>
              ) : tab === 'transactions' ? (
                <>
                  <h1 className="tx-title">
                    Verified <span>Transactions</span>
                  </h1>
                  <p>
                    Compare Meteora routes on devnet.
                    <br />
                    Set your limits and check what settles.
                  </p>
                </>
              ) : tab === 'execution' ? (
                <>
                  <h1 className="xe-title">
                    Verified <span>Execution</span>
                  </h1>
                  <p>
                    Rehearse a Meteora swap in LiteSVM.
                    <br />
                    See what happens one unit below the minimum.
                  </p>
                </>
              ) : (
                <>
                  <h1>
                    Genesis<span>.</span>
                  </h1>
                  <p>
                    Write a program. Test the trade.
                    <br />
                    Check what actually settles.
                  </p>
                </>
              )}
            </div>
            <button aria-label="Next photograph" onClick={() => setFrame((frame + 1) % frames.length)}>
              0{frame + 1} / 06 <ChevronRight />
            </button>
          </div>
        )}
        <nav aria-label="Workbench">
          {tabs.map(([id, label, Icon]) => (
            <a key={id} href={'#genesis/' + id} aria-current={tab === id ? 'page' : undefined}>
              <Icon />
              {label}
            </a>
          ))}
        </nav>
        <Suspense fallback={<p>Opening workspace…</p>}>
          {tab === 'pilot' ? (
            <Pilot key={route} signature={params.get('signature') ?? ''} />
          ) : tab === 'transactions' ? (
            <Transactions key={route} signature={params.get('signature') || ''} />
          ) : tab === 'execution' ? (
            <Execution />
          ) : tab === 'settlement' ? (
            <OrderPanel key={route} link={current === 'receipt' ? params : undefined} />
          ) : tab === 'studio' ? (
            <Studio />
          ) : tab === 'agents' ? (
            <Agents />
          ) : (
            <ChainRoom key={route} tab={tab} params={params} />
          )}
        </Suspense>
        <footer className="gline">
          <span>MKI.AnTT / 1.5.0</span>
          <a href="#compiler">Classic compiler ↗</a>
          <a href="#prover">Proof lab ↗</a>
          <a href="#archive">Archive ↗</a>
        </footer>
      </main>
    </div>
  )
}
