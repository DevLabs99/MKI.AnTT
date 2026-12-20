import { useEffect, useState, useRef } from 'react'
import {
  createMki,
  staging,
  type Cluster,
  type Decision,
  type Directory,
  type Listing,
  type Project,
  type Network,
  type Vote,
  type Program,
} from './mki-sdk'
import './release.css'

function message(e: unknown) {
  return e instanceof Error ? e.message : 'Request failed.'
}
export const serviceBase =
  typeof location !== 'undefined' && ['localhost', '127.0.0.1'].includes(location.hostname)
    ? 'http://127.0.0.1:41919'
    : staging
const api = createMki({ base: serviceBase })
export function ServiceState() {
  const [label, set] = useState('Checking HTTP service…')
  useEffect(() => {
    const abort = new AbortController()
    createMki({ base: serviceBase, signal: abort.signal })
      .about()
      .then((r) => set('Connected · ' + r.name + ' ' + r.version))
      .catch(() => {
        if (!abort.signal.aborted)
          set(
            serviceBase === staging
              ? 'Staging reads are unavailable. Use the local tools below.'
              : 'Start the local service with npm run lab.',
          )
      })
    return () => abort.abort()
  }, [])
  return <p role="status">{label}</p>
}
const empty: Listing = { cluster: 'devnet', name: '', summary: '', address: '' }
const link = (address: string, c: Cluster) =>
  'https://explorer.solana.com/address/' + address + (c === 'devnet' ? '?cluster=devnet' : '')
function Card({ item, decide }: { item: Project; decide?: (action: Decision) => void }) {
  const [snapshot, update] = useState<Program>(),
    [note, say] = useState('')
  async function refresh() {
    say('Checking ProgramData…')
    update(undefined)
    try {
      update(await api.program(item.address, item.cluster))
      say('')
    } catch (e) {
      say(message(e))
    }
  }
  return (
    <article className="listing05">
      <div className="row bar">
        <b>{item.name}</b>
        <span className="signal">
          {item.cluster} / {item.origin}
        </span>
      </div>
      <p>{item.summary}</p>
      <a href={link(item.address, item.cluster)} rel="noreferrer" target="_blank">
        {item.address} ↗
      </a>
      {item.snapshot && (
        <details>
          <summary>Recorded deployment · slot {item.snapshot.deployedSlot}</summary>
          <p>
            Upgrade authority · {item.snapshot.authority || 'Immutable'}
            <br />
            SHA-256 including padding · {item.snapshot.accountHash}
          </p>
        </details>
      )}
      <div className="row">
        <button onClick={refresh}>Inspect on chain</button>
        {decide &&
          (item.status === 'pending' ? (
            <>
              <button onClick={() => decide('approve')}>Approve</button>
              <button onClick={() => decide('reject')}>Reject</button>
            </>
          ) : (
            <button onClick={() => decide('withdraw')}>Withdraw</button>
          ))}
      </div>
      {note && <p role="status">{note}</p>}
      {snapshot && (
        <p className="result05">
          Observed at slot {snapshot.slot} · {snapshot.capacity.toLocaleString()} bytes
          <br />
          Upgrade authority · {snapshot.authority || 'Immutable'}
          <br />
          SHA-256 including padding · {snapshot.accountHash}
          {item.snapshot && (
            <>
              <br />
              {snapshot.accountHash === item.snapshot.accountHash &&
              snapshot.deployedSlot === item.snapshot.deployedSlot &&
              snapshot.authority === item.snapshot.authority
                ? 'Matches the recorded deployment.'
                : 'Changed since the recorded deployment.'}
            </>
          )}
        </p>
      )}
    </article>
  )
}
export default function Community() {
  const [tab, choose] = useState('Explore'),
    [q, type] = useState(''),
    [term, filter] = useState(''),
    [offset, page] = useState(0),
    [list, show] = useState<Directory>(),
    [rev, refresh] = useState(0)
  const [draft, edit] = useState(empty),
    [code, access] = useState(''),
    [notice, say] = useState(''),
    [pending, busy] = useState(false),
    [approved, published] = useState(false)
  const seq = useRef(0)
  const admin = tab === 'Review'
  function clear() {
    seq.current++
    busy(false)
    show(undefined)
    say('')
  }
  useEffect(() => {
    if (tab !== 'Explore') return
    const c = new AbortController()
    show(undefined)
    say('Loading directory…')
    createMki({ base: serviceBase, signal: c.signal })
      .projects({ q: term, offset, limit: 6 })
      .then((rows) => {
        if (c.signal.aborted) return
        show(rows)
        say(rows.total ? '' : 'No matching projects.')
      })
      .catch((e) => {
        if (!c.signal.aborted)
          say(
            'Directory unavailable. ' +
              (serviceBase === staging ? message(e) : 'Start npm run lab on port 41919.'),
          )
      })
    return () => c.abort()
  }, [tab, term, offset, rev])
  async function run(fn: () => Promise<Directory | undefined>, note: string) {
    const n = ++seq.current
    say('Checking…')
    busy(true)
    try {
      const data = await fn()
      if (seq.current !== n) return
      show(data)
      say(data && !data.total ? 'No projects in this queue.' : note)
    } catch (e) {
      if (seq.current === n) {
        show(undefined)
        say(message(e))
      }
    } finally {
      if (seq.current === n) busy(false)
    }
  }
  function queue(skip = 0) {
    page(skip)
    return approved
      ? api.projects({ offset: skip, limit: 6 })
      : api.pending(code, { offset: skip, limit: 6 })
  }
  function decide(item: Project, action: Decision) {
    if (
      !window.confirm(action.toUpperCase() + ' ' + item.name + ' on ' + item.cluster + '?\n' + item.address)
    )
      return
    void run(async () => {
      await api.moderate(item.id, action, code)
      return queue()
    }, 'Review saved.')
  }
  return (
    <section className="panel community05">
      <div className="row bar">
        <h2>Community directory</h2>
        <span className="signal">PUBLIC METADATA</span>
      </div>
      <p>{serviceBase === staging ? 'Staging directory' : 'Local directory · 127.0.0.1'}</p>
      <p>
        Browse approved programs or submit one for review. A listing records an address and deployment
        snapshot. Check the code and authority before interacting.
      </p>
      <div className="row tabs">
        {['Explore', 'Submit', 'Review'].map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              if (t === tab) return
              clear()
              choose(t)
              access('')
              published(false)
              page(0)
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === 'Explore' ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            filter(q)
            page(0)
            refresh((x) => x + 1)
          }}
        >
          <input
            aria-label="Search directory"
            value={q}
            maxLength={80}
            onChange={(e) => type(e.target.value)}
            placeholder="Name or address"
          />
          <button>Search directory</button>
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (admin) void run(() => queue(), '')
            else
              void run(async () => {
                await api.submit(draft, code)
                edit(empty)
                access('')
                return undefined
              }, 'Submitted for review. Only approved entries are visible.')
          }}
        >
          <fieldset className="controls05" disabled={pending}>
            {admin ? (
              <label>
                Review list
                <select
                  value={approved ? 'approved' : 'pending'}
                  onChange={(e) => {
                    published(e.target.value === 'approved')
                    clear()
                  }}
                >
                  <option value="pending">Pending submissions</option>
                  <option value="approved">Approved projects</option>
                </select>
              </label>
            ) : (
              <>
                <label>
                  Project name
                  <input
                    required
                    minLength={2}
                    maxLength={64}
                    value={draft.name}
                    onChange={(e) => edit({ ...draft, name: e.target.value })}
                  />
                </label>
                <label>
                  Public description
                  <textarea
                    rows={3}
                    required
                    minLength={8}
                    maxLength={280}
                    value={draft.summary}
                    onChange={(e) => edit({ ...draft, summary: e.target.value })}
                  />
                </label>
                <label>
                  Network
                  <select
                    value={draft.cluster}
                    onChange={(e) => edit({ ...draft, cluster: e.target.value as Cluster })}
                  >
                    <option value="devnet">Devnet</option>
                    <option value="mainnet">Mainnet</option>
                  </select>
                </label>
                <label>
                  Deployed program address
                  <input
                    required
                    maxLength={44}
                    minLength={32}
                    spellCheck={false}
                    value={draft.address}
                    onChange={(e) => edit({ ...draft, address: e.target.value.trim() })}
                  />
                </label>
                <small>
                  Public metadata only. Never paste code, private keys or credentials in the description.
                </small>
              </>
            )}
            <label>
              {admin ? 'Moderator code' : 'Submission code'}
              <input
                required
                type="password"
                autoComplete="off"
                value={code}
                onChange={(e) => {
                  access(e.target.value)
                  clear()
                }}
              />
            </label>
            <small>
              Use the {admin ? 'MKI_DIRECTORY_CODE' : 'MKI_SUBMIT_CODE'} from the operator. The code stays
              in this tab.
            </small>
            <div>
              <button>{admin ? 'Load review list' : 'Submit for review'}</button>
            </div>
          </fieldset>
        </form>
      )}
      {notice && <p role="status">{notice}</p>}
      {!!list?.total && (
        <>
          <div className="row bar">
            <small>
              {offset + 1}–{offset + list.items.length} of {list.total}
            </small>
            <div className="row">
              {[
                [-6, 'Previous'],
                [6, 'Next'],
              ].map(([n, label]) => (
                <button
                  key={label}
                  disabled={pending || offset + Number(n) < 0 || offset + Number(n) >= list.total}
                  onClick={() => {
                    const skip = offset + Number(n)
                    if (admin) void run(() => queue(skip), '')
                    else page(skip)
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <fieldset disabled={pending} className="cards05">
            {list.items.map((item) => (
              <Card
                key={item.id}
                item={item}
                decide={admin ? (action) => decide(item, action) : undefined}
              />
            ))}
          </fieldset>
        </>
      )}
    </section>
  )
}
export function Analytics({ cluster, revision }: { cluster: Cluster; revision: number }) {
  const [network, set] = useState<Network>(),
    [warning, warn] = useState(''),
    [rows, show] = useState<Vote[]>([]),
    [needle, enter] = useState(''),
    [query, search] = useState(''),
    [status, filter] = useState<'current' | 'all' | 'delinquent'>('all')
  useEffect(() => {
    const c = new AbortController(),
      mki = createMki({ base: serviceBase, signal: c.signal })
    set(undefined)
    warn('')
    show([])
    Promise.all([mki.network(cluster), mki.validators({ cluster, q: query, status, limit: 40 })])
      .then(([data, results]) => {
        if (!c.signal.aborted) {
          set(data)
          show(results.items)
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) warn(message(e))
      })
    return () => c.abort()
  }, [cluster, revision, query, status])
  const peak = Math.max(1, ...(network?.history.map((s) => s.tps) || [])),
    current = network?.history[0]
  return (
    <div className="pulse05">
      <h2>Validator pulse</h2>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          search(needle)
        }}
      >
        <input
          value={needle}
          maxLength={44}
          onChange={(e) => enter(e.target.value.trim())}
          aria-label="Vote or identity"
          placeholder="Vote or identity"
        />
        <select
          aria-label="Validator state"
          value={status}
          onChange={(e) => filter(e.target.value as typeof status)}
        >
          <option value="all">All votes</option>
          <option value="current">Current</option>
          <option value="delinquent">Delinquent</option>
        </select>
        <button>Find vote</button>
      </form>
      {warning ? (
        <p role="alert">Snapshot unavailable. {warning}</p>
      ) : !network ? (
        <p role="status">Reading stake and performance samples…</p>
      ) : (
        <>
          <div className="telemetry05">
            {[
              ['Total TPS', current?.tps.toLocaleString() ?? '–'],
              ['Non-vote TPS', current?.nonVoteTps?.toLocaleString() ?? '–'],
              ['Current votes', network.active.toLocaleString()],
              ['Delinquent', network.delinquent],
              ['Top 10 stake', network.topTenStakePct + '%'],
              ['Delinquent stake', network.delinquentStakePct + '%'],
              ['Avg. commission', network.weightedCommission + '%'],
              ['Staked SOL', network.totalStakeSol.toLocaleString()],
            ].map(([k, v]) => (
              <div key={k}>
                <small>{k}</small>
                <strong>{v}</strong>
              </div>
            ))}
          </div>
          {current && (
            <figure className="samples05">
              <figcaption>Throughput · latest {network.history.length} samples</figcaption>
              <div>
                {network.history
                  .slice()
                  .reverse()
                  .map((s) => (
                    <span
                      key={s.slot}
                      title={'Slot ' + s.slot + ' · ' + s.tps + ' TPS · ' + s.seconds + 's'}
                      style={{ height: Math.max(2, (100 * s.tps) / peak) + '%' }}
                    >
                      <i
                        style={{
                          height: Math.min(100, ((s.nonVoteTps || 0) / Math.max(s.tps, 1)) * 100) + '%',
                        }}
                      />
                    </span>
                  ))}
              </div>
              <small>Blue · all transactions &nbsp; Mint · non-votes &nbsp; Latest →</small>
            </figure>
          )}
          <p>
            Slot {network.slot} · {new Date(network.observedAt).toUTCString()} · Up to 40 votes by stake.
            Lag is measured against the sampled slot. Commission is stake-weighted.
          </p>
          {!rows.length && <p>No matching vote accounts.</p>}
          {rows.map((v) => (
            <details key={v.vote}>
              <summary>
                {v.vote.slice(0, 12)}… · {v.delinquent ? 'Delinquent' : 'Current'} · {v.lag} slots behind ·{' '}
                {Math.floor(v.stakeSol).toLocaleString()} SOL
              </summary>
              <p>
                Vote ·{' '}
                <a href={link(v.vote, cluster)} rel="noreferrer" target="_blank">
                  {v.vote}
                </a>
                <br />
                Identity · {v.identity}
                <br />
                Commission {v.commission}% · epoch credits {v.epochCredits ?? 'unknown'} · last vote{' '}
                {v.lastVote}
              </p>
            </details>
          ))}
        </>
      )}
    </div>
  )
}
