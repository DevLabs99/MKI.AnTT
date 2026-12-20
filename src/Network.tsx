import { useEffect, useRef, useState } from 'react'
import { Analytics } from './Community'
type Vote = {
  votePubkey: string
  nodePubkey: string
  activatedStake: number
  commission: number
  lastVote: number
  delinquent?: boolean
}
type Peer = { pubkey: string; version: string | null }
type Activity = { signature: string; slot: number; err: unknown }
type Status = { epoch: number; slotIndex: number; slotsInEpoch: number; absoluteSlot: number }
const pages = ['Overview', 'Validators', 'Clients', 'Blocks', 'Programs', 'Validator pulse']
export default function Network() {
  const [cluster, setCluster] = useState('mainnet-beta'),
    [tab, choose] = useState(0),
    [tries, retry] = useState(0)
  const [data, put] = useState<unknown>(),
    [message, say] = useState(''),
    [time, stamp] = useState('')
  const [filter, search] = useState(''),
    [limit, more] = useState(40)
  const [program, setProgram] = useState('11111111111111111111111111111111')
  const [input, type] = useState(program)
  const [auto, tick] = useState(false)
  const seen = useRef('')
  const current = [cluster, tab, program, tries].join('/')
  useEffect(() => {
    if (!auto) return
    const i = setInterval(() => {
      if (!document.hidden) retry((t) => t + 1)
    }, 30000)
    return () => clearInterval(i)
  }, [auto])
  useEffect(() => {
    const controller = new AbortController()
    let live = true
    async function rpc(method: string, params: unknown[] = []) {
      const endpoint =
        cluster === 'mainnet-beta' ? 'https://solana-rpc.publicnode.com' : 'https://api.devnet.solana.com'
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      })
      if (!response.ok) throw Error('RPC ' + response.status)
      const x = await response.json()
      if (x.error) throw Error(x.error.message)
      return x.result
    }
    async function load() {
      if (tab === 5) return true
      if (tab === 0) return rpc('getEpochInfo', [{ commitment: 'confirmed' }])
      if (tab === 1) {
        const r = await rpc('getVoteAccounts')
        return [...r.current, ...r.delinquent.map((v: Vote) => ({ ...v, delinquent: true }))].sort(
          (a, b) => b.activatedStake - a.activatedStake,
        )
      }
      if (tab === 2) {
        const peers: Peer[] = await rpc('getClusterNodes'),
          map = new Map<string, number>()
        for (const peer of peers)
          map.set(peer.version || 'Unknown', (map.get(peer.version || 'Unknown') || 0) + 1)
        return [...map].sort((a, b) => b[1] - a[1])
      }
      if (tab === 3) {
        const slot = await rpc('getSlot', [{ commitment: 'confirmed' }])
        const rows = await rpc('getBlocks', [slot - 30, slot, { commitment: 'confirmed' }])
        return rows.reverse()
      }
      return rpc('getSignaturesForAddress', [program, { limit: 15 }])
    }
    say('')
    put(undefined)
    stamp('')
    load()
      .then((r) => {
        if (live) {
          seen.current = current
          put(r)
          stamp(new Date().toISOString().slice(11, 19) + ' UTC')
        }
      })
      .catch((e) => {
        if (live) say(String(e) + ' · Public RPC unavailable or rate limited. Try again shortly.')
      })
    return () => {
      live = false
      controller.abort()
    }
  }, [current])
  const rows = seen.current === current ? data : undefined
  const status = rows as Status
  const validators =
    tab === 1 && rows
      ? (rows as Vote[]).filter((v) => (v.votePubkey + ' ' + v.nodePubkey).includes(filter))
      : []
  const link = (kind: string, value: string) =>
    'https://explorer.solana.com/' + kind + '/' + value + '?cluster=' + cluster
  return (
    <section className="panel">
      <div className="row bar">
        <select aria-label="Cluster" value={cluster} onChange={(e) => setCluster(e.target.value)}>
          <option value="mainnet-beta">Mainnet · read only</option>
          <option value="devnet">Devnet · read only</option>
        </select>
        <button onClick={() => retry((t) => t + 1)}>Refresh</button>
        <button aria-pressed={auto} onClick={() => tick(!auto)}>
          Auto 30s · {auto ? 'on' : 'off'}
        </button>
        <small>
          {tab === 5
            ? 'MKI snapshots'
            : time + ' · ' + (cluster === 'mainnet-beta' ? 'PublicNode' : 'Solana devnet')}
        </small>
      </div>
      <div className="row tabs">
        {pages.map((p, i) => (
          <button key={p} aria-pressed={tab === i} onClick={() => choose(i)}>
            {p}
          </button>
        ))}
      </div>
      {tab === 4 && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            setProgram(input)
            retry((t) => t + 1)
          }}
        >
          <input
            aria-label="Program address"
            value={input}
            maxLength={44}
            onChange={(e) => type(e.target.value.trim())}
          />
          <button disabled={!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input)}>Read activity</button>
        </form>
      )}
      {tab === 5 ? (
        <Analytics cluster={cluster === 'devnet' ? 'devnet' : 'mainnet'} revision={tries} />
      ) : message ? (
        <p role="alert">{message}</p>
      ) : !rows ? (
        <p role="status">Reading {cluster}…</p>
      ) : tab === 0 ? (
        <div className="metrics">
          <div>
            Confirmed slot<strong>{status.absoluteSlot.toLocaleString()}</strong>
          </div>
          <div>
            Epoch<strong>{status.epoch}</strong>
          </div>
          <div>
            Progress<strong>{((status.slotIndex / status.slotsInEpoch) * 100).toFixed(2)}%</strong>
          </div>
          <progress aria-label="Epoch progress" max={status.slotsInEpoch} value={status.slotIndex} />
        </div>
      ) : tab === 1 ? (
        <>
          <div className="row">
            <input
              aria-label="Filter validators"
              placeholder="Vote account or identity"
              value={filter}
              onChange={(e) => {
                search(e.target.value.trim())
                more(40)
              }}
            />
            <b>{validators.length} votes</b>
          </div>
          {validators.slice(0, limit).map((v) => (
            <div key={v.votePubkey} className="entry">
              <a href={link('address', v.votePubkey)} rel="noreferrer" target="_blank">
                {v.votePubkey}
              </a>
              <span>
                {v.delinquent ? 'Delinquent · ' : ''}
                {(v.activatedStake / 1e9).toLocaleString()} SOL · {v.commission}% · slot {v.lastVote}
              </span>
            </div>
          ))}
          {limit < validators.length && <button onClick={() => more(limit + 40)}>More validators</button>}
        </>
      ) : tab === 2 ? (
        <>
          <p>Versions reported by public peers. Counts are by node and are independent of stake.</p>
          {(rows as [string, number][]).map(([v, c]) => (
            <div className="entry" key={v}>
              <b>{v}</b>
              {c} peers
            </div>
          ))}
        </>
      ) : tab === 3 ? (
        (rows as number[]).map((n) => (
          <a className="entry" key={n} href={link('block', String(n))} target="_blank" rel="noreferrer">
            Block {n} ↗
          </a>
        ))
      ) : (
        <>
          {!(rows as Activity[]).length && <p>No recent activity found.</p>}
          {(rows as Activity[]).map((a) => (
            <div className="entry" key={a.signature}>
              <a href={link('tx', a.signature)} target="_blank" rel="noreferrer">
                {a.signature.slice(0, 24)}…
              </a>
              Slot {a.slot} · {a.err ? 'Failed' : 'Confirmed'}
            </div>
          ))}
        </>
      )}
      <details>
        <summary>Rattle validator research</summary>
        <p>
          The M0 discovery client resolves Solana entrypoints, runs the IP echo handshake and learns the
          shred version. This panel reads public Solana RPC nodes. It does not run a validator, replay
          blocks or vote.
        </p>
        <a href="https://github.com/RattleSolana/Rattle-Solana-Client" target="_blank" rel="noreferrer">
          Read the client source ↗
        </a>
      </details>
    </section>
  )
}
