import { useEffect, useState, useRef } from 'react'
import { PublicKey } from '@solana/web3.js'
import {
  changes,
  programs,
  poolSnapshot,
  connection,
  inspectProgram,
  transactionSnapshot,
  replaySnapshot,
  type Cluster,
  type Observation,
} from './chain'
import { save } from './program'
import examples from './pools.json'

const error = (e: unknown) => (e instanceof Error ? e.message : String(e))
const exportData = (name: string, value: unknown) => save(name + '.json', JSON.stringify(value, null, 2))
const address = (id: string, net: Cluster = 'mainnet') => (
  <a
    href={'https://explorer.solana.com/address/' + id + '?cluster=' + net}
    target="_blank"
    rel="noopener noreferrer"
  >
    {id}
  </a>
)
function ClusterPick({
  net,
  pick,
  disabled,
}: {
  net: Cluster
  pick: (n: Cluster) => void
  disabled: boolean
}) {
  return (
    <label>
      Cluster
      <select disabled={disabled} value={net} onChange={(e) => pick(e.target.value as Cluster)}>
        <option value="mainnet">Mainnet</option>
        <option value="devnet">Devnet</option>
      </select>
    </label>
  )
}
function Pools() {
  const [id, set] = useState(examples[0].address),
    [pool, show] = useState<(typeof examples)[number] | Awaited<ReturnType<typeof poolSnapshot>>>(
      examples[0],
    )
  const [source, from] = useState('Recorded'),
    [pending, busy] = useState(false),
    [msg, say] = useState('')
  async function run() {
    busy(true)
    say('')
    try {
      const s = await poolSnapshot(id)
      show(s)
      from('RPC · confirmed')
    } catch (e) {
      say(error(e) + ' Previous snapshot retained.')
    } finally {
      busy(false)
    }
  }
  return (
    <>
      <section className="gcard">
        <div className="gline">
          <h2>Meteora reserves</h2>
          <span className="gchip">READ ONLY</span>
        </div>
        <p>
          Read the pool, vaults and mints together at a confirmed Solana slot. Compare each reserve with
          accrued protocol fees in raw units.
        </p>
        <fieldset disabled={pending} className="gline grow">
          {examples.map((s) => (
            <button
              key={s.address}
              aria-pressed={pool.address === s.address}
              onClick={() => {
                set(s.address)
                show(s)
                say('')
                from('Recorded')
              }}
            >
              {s.type} sample
            </button>
          ))}
        </fieldset>
        <fieldset disabled={pending} className="gline grow">
          <label>
            Mainnet pool
            <input value={id} onChange={(e) => set(e.target.value.trim())} />
          </label>
          <button className="gcta" onClick={run}>
            {pending ? 'Reading…' : 'Read live'}
          </button>
        </fieldset>
        <p role="status">{msg}</p>
        <div className="gline">
          <h2>{pool.type}</h2>
          <span className="gchip">
            {source} · {pool.slot}
          </span>
        </div>
        <p>{address(pool.address)}</p>
        <div className="gline grow">
          {Object.entries(pool.metrics).map(([k, v]) => (
            <span key={k}>
              {k} · {v}
            </span>
          ))}
        </div>
        <p>Snapshot · {pool.id}</p>
        <div className="gline grow">
          <button onClick={() => exportData('pool', pool)}>Save snapshot</button>
          <a href={'#genesis/replay?account=' + pool.address}>Inspect recent trade activity ↗</a>
          <a href={'#genesis/explorer?program=' + pool.accounts[0].owner}>Watch program ↗</a>
        </div>
      </section>
      <div className="gcols">
        {pool.legs.map((l, i) => (
          <section className="gcard" key={l.mint}>
            <div className="gline">
              <h2>Vault {i ? 'B' : 'A'}</h2>
              <span className={l.covered ? 'good' : 'warn'}>
                {l.covered ? 'Fees covered' : 'Shortfall'}
              </span>
            </div>
            <p>Balance · {l.balance}</p>
            <p>Protocol fees · {l.protocolFee}</p>
            <p>Decimals · {l.decimals}</p>
            <p>Token mint · {address(l.mint)}</p>
            <p>Vault · {address(l.vault)}</p>
          </section>
        ))}
      </div>
      <p>This check covers vault balances at one slot. It does not quote or execute a swap.</p>
    </>
  )
}
function Explorer({ params }: { params: URLSearchParams }) {
  const [net, pick] = useState<Cluster>(params.get('network') === 'devnet' ? 'devnet' : 'mainnet'),
    [id, set] = useState(params.get('program') ?? programs[0])
  const [live, show] = useState<Observation>(),
    [base, pin] = useState<Observation>(),
    [watch, toggle] = useState(false),
    [pending, busy] = useState(false),
    [msg, say] = useState('')
  const [history, log] = useState<string[]>([])
  const active = useRef(false)
  const key = 'genesis.monitor.' + net + '.' + id
  function reset() {
    toggle(false)
    show(undefined)
    pin(undefined)
    say('')
    log([])
  }
  async function run() {
    if (active.current) return
    active.current = true
    busy(true)
    say('')
    try {
      const v = await inspectProgram(id, net)
      if (live && v.observed < live.observed) throw Error('RPC returned an older slot. Retry.')
      let baseline = base
      try {
        baseline ??= JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined
      } catch {}
      if (baseline) changes(baseline, v)
      pin(baseline)
      show(v)
      const diff = baseline ? changes(baseline, v) : []
      log((h) =>
        [
          'Slot ' + v.observed + ' · ' + (baseline ? diff.join(', ') || 'No change' : 'Observed'),
          ...h,
        ].slice(0, 16),
      )
    } catch (e) {
      say(error(e) + ' Current state unknown.')
    } finally {
      busy(false)
      active.current = false
    }
  }
  useEffect(() => {
    if (watch && !pending) {
      const id = setTimeout(() => void run(), 60000)
      return () => clearTimeout(id)
    }
    return undefined
  }, [watch, pending, net, id, base])
  useEffect(() => {
    if (params.get('program')) void run()
  }, [])
  const diff = base && live ? changes(base, live) : []
  return (
    <section className="gcard">
      <div className="gline">
        <h2>Proof explorer</h2>
        <span className="gchip">{watch ? 'WATCHING · 60s' : 'READ ONLY'}</span>
      </div>
      <p>
        Read the current loader-v3 deployment, authority and any release record for this slot. Pin a
        baseline to detect changes while this tab stays open.
      </p>
      <fieldset disabled={pending} className="gline grow">
        <ClusterPick
          disabled={pending}
          net={net}
          pick={(v) => {
            reset()
            pick(v)
          }}
        />
        <label>
          Program ID
          <input
            value={id}
            onChange={(e) => {
              reset()
              set(e.target.value.trim())
            }}
          />
        </label>
        <button className="gcta" onClick={run}>
          {pending ? 'Reading…' : 'Inspect program'}
        </button>
      </fieldset>
      <p role="status" className="warn">
        {msg}
      </p>
      {live && (
        <>
          <div className="gline">
            <h2>{live.network}</h2>
            <span className="gchip">Observed · {live.observed}</span>
          </div>
          <p>Program · {address(live.address, net)}</p>
          <p>Last deploy · {live.slot}</p>
          <p>Authority · {live.authority ? address(live.authority, net) : 'Immutable'}</p>
          <p>
            ProgramData payload · {live.capacity} B · {live.hash}
          </p>
          {live.receipt ? (
            <>
              <p className={live.receipt.authorityMatches && live.receipt.bytesMatch ? 'good' : 'warn'}>
                Record · {live.receipt.bytesMatch ? 'bytes match' : 'bytes differ'} ·{' '}
                {live.receipt.authorityMatches ? 'current publisher' : 'authority differs'}
              </p>
              <pre>{JSON.stringify(live.receipt, null, 2)}</pre>
              <p>Publisher claims only. Verify proof files against these hashes separately.</p>
            </>
          ) : (
            <p>No MKI release record for this deployment.</p>
          )}
          {base && (
            <p className={diff.length ? 'warn' : 'good'}>
              Baseline {base.observed} ·{' '}
              {diff.length ? 'Changes in ' + diff.join(', ') : 'No change detected'}
            </p>
          )}
          <div className="gline grow">
            <button
              disabled={pending || !!msg}
              onClick={() => {
                try {
                  localStorage.setItem(key, JSON.stringify(live))
                  pin(live)
                  log([])
                } catch {
                  say('Local storage unavailable.')
                }
              }}
            >
              {base ? 'Replace baseline' : 'Pin baseline'}
            </button>
            <button disabled={!base} onClick={() => toggle(!watch)}>
              {watch ? 'Stop watch' : 'Watch every minute'}
            </button>
            <button onClick={() => exportData('program', live)}>Export state</button>
            <a href={'#genesis/explorer?program=' + live.address + '&network=' + net}>Share lookup</a>
          </div>
          <pre>{history.join('\n')}</pre>
        </>
      )}
    </section>
  )
}
function Replay({ params }: { params: URLSearchParams }) {
  const [id, set] = useState(''),
    [net, pick] = useState<Cluster>('mainnet'),
    [pending, busy] = useState(false),
    [msg, say] = useState('')
  const [tx, show] = useState<Awaited<ReturnType<typeof transactionSnapshot>>>(),
    [sim, result] = useState<Awaited<ReturnType<typeof replaySnapshot>>>()
  const account = params.get('account') ?? programs[0]
  function clear() {
    show(undefined)
    result(undefined)
    say('')
  }
  async function run(mode: 'last' | 'get' | 'replay') {
    busy(true)
    say('')
    result(undefined)
    try {
      if (mode === 'replay' && tx) {
        result(await replaySnapshot(tx))
        return
      }
      show(undefined)
      let sig = id
      if (mode === 'last') {
        const list = await connection(net).getSignaturesForAddress(
          new PublicKey(account),
          { limit: 15 },
          'confirmed',
        )
        const row = list.find((t) => !t.err)
        if (!row) throw Error('No recent successful transaction found.')
        sig = row.signature
        set(sig)
      }
      show(await transactionSnapshot(sig, net))
    } catch (e) {
      say(error(e))
    } finally {
      busy(false)
    }
  }
  return (
    <section className="gcard">
      <div className="gline">
        <h2>Transaction replay</h2>
        <span className="gchip">NO SIGNING</span>
      </div>
      <p>
        Inspect historical balance changes and nested program calls. Replay uses current accounts and a
        fresh blockhash with signature checks disabled. State changes can make the original transaction fail
        today.
      </p>
      <fieldset disabled={pending} className="gline grow">
        <ClusterPick
          net={net}
          disabled={pending}
          pick={(n) => {
            clear()
            set('')
            pick(n)
          }}
        />
        <label>
          Transaction signature
          <input
            value={id}
            onChange={(e) => {
              clear()
              set(e.target.value.trim())
            }}
          />
        </label>
        <button disabled={!id} className="gcta" onClick={() => run('get')}>
          Load trace
        </button>
      </fieldset>
      {net === 'mainnet' && (
        <>
          <button disabled={pending} onClick={() => run('last')}>
            Read latest successful transaction
          </button>
          <p>For {address(account)}</p>
        </>
      )}
      <p role="status">{pending ? 'Reading chain state…' : msg}</p>
      {tx && (
        <>
          <h2>Original · slot {tx.slot}</h2>
          <p>
            {tx.error ? JSON.stringify(tx.error) : 'Success'} · {tx.cu ?? 'Unknown'} CU · Fee {tx.fee}{' '}
            lamports
          </p>
          <div className="gline grow">
            <button disabled={pending} className="gcta" onClick={() => run('replay')}>
              Simulate now
            </button>
            <button onClick={() => exportData('transaction', { tx, sim })}>Export trace</button>
          </div>
          {sim && (
            <>
              <h2>Simulation · slot {sim.slot}</h2>
              <p className={sim.error ? 'warn' : 'good'}>
                {sim.error ? JSON.stringify(sim.error) : 'Success'} · {sim.cu ?? 'Unknown'} CU
              </p>
              <pre>{sim.logs.join('\n')}</pre>
            </>
          )}
          {tx.steps.map((s, i) => (
            <details key={i}>
              <summary>
                {i + 1} · {s.program} · {s.inner.length} nested calls
              </summary>
              <pre>{JSON.stringify(s, null, 2)}</pre>
            </details>
          ))}
          <details>
            <summary>Token changes · {tx.movements.length}</summary>
            <pre>{JSON.stringify(tx.movements, null, 2)}</pre>
          </details>
          <details>
            <summary>SOL balances in lamports</summary>
            <pre>{JSON.stringify(tx.balances, null, 2)}</pre>
          </details>
          <details>
            <summary>Original logs</summary>
            <pre>{tx.logs.join('\n')}</pre>
          </details>
        </>
      )}
    </section>
  )
}
export default function ChainRoom({ tab, params }: { tab: string; params: URLSearchParams }) {
  return tab === 'defi' ? (
    <Pools />
  ) : tab === 'replay' ? (
    <Replay params={params} />
  ) : (
    <Explorer params={params} />
  )
}
