import { useEffect, useRef, useState } from 'react'
import { createMki, staging, type Program } from './mki-sdk'
import { classify, explore, type Parsed, type Sampling, type Sample } from './invariants'
import { changes } from './verification'

// Only a public address is sent. Polling is opt-in and scoped to a mounted monitor.
export function UpgradeWatch() {
  const [address, enter] = useState('')
  const [first, baseline] = useState<Program>()
  const [latest, set] = useState<Program>()
  const [watching, toggle] = useState(false)
  const [busy, wait] = useState(false)
  const [issue, warn] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  async function check() {
    if (active.current) return
    const id = address.trim()
    const controller = new AbortController()
    active.current = controller
    wait(true)
    warn('')
    try {
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(id)) throw Error('Enter a public devnet program address.')
      const now = await createMki({
        base: staging,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(22000)]),
      }).program(id, 'devnet')
      controller.signal.throwIfAborted()
      if (
        now.address !== id ||
        now.cluster !== 'devnet' ||
        !Number.isSafeInteger(now.slot) ||
        !Number.isSafeInteger(now.deployedSlot) ||
        !/^[\da-f]{64}$/.test(now.accountHash) ||
        typeof now.programData !== 'string'
      )
        throw Error('Invalid program snapshot.')
      if (latest) changes(latest, now)
      if (!first) baseline(now)
      set(now)
    } catch (e) {
      if (!controller.signal.aborted) {
        warn(String(e))
        toggle(false)
      }
    } finally {
      if (active.current === controller) {
        active.current = null
        wait(false)
      }
    }
  }
  useEffect(() => {
    if (!watching || busy) return
    const timer = setTimeout(() => void check(), 60000)
    return () => clearTimeout(timer)
  }, [watching, busy, latest])
  const delta = first && latest ? changes(first, latest) : []
  return (
    <div className="intWatch">
      <h3>Devnet watch</h3>
      <p>
        Check a public program for upgrades. This sends its address to the staging read API. No wallet
        required.
      </p>
      <label>
        Program address
        <input
          value={address}
          spellCheck={false}
          placeholder="Devnet program ID"
          onChange={(e) => {
            active.current?.abort()
            active.current = null
            wait(false)
            enter(e.target.value)
            baseline(undefined)
            set(undefined)
            warn('')
            toggle(false)
          }}
        />
      </label>
      <div className="row">
        <button disabled={busy || !address.trim()} onClick={check}>
          {busy ? 'Reading…' : first ? 'Refresh snapshot' : 'Capture snapshot'}
        </button>
        {first && (
          <button disabled={!!issue} aria-pressed={watching} onClick={() => toggle(!watching)}>
            {watching ? 'Stop watching' : 'Watch every minute'}
          </button>
        )}
      </div>
      {issue && (
        <p role="alert">
          {issue} {first && 'Previous snapshot only. Monitoring stopped.'}
        </p>
      )}
      {first && latest && (
        <div>
          <b>
            {delta.length
              ? 'Recheck required · ' + delta.join(', ') + ' changed'
              : first === latest
                ? 'Baseline captured'
                : 'No change observed'}
          </b>
          <p>
            Slots {first.slot} → {latest.slot}. Last deployed at {latest.deployedSlot}.
          </p>
          <details>
            <summary>Program data</summary>
            <code>{latest.programData}</code>
            <p>Account hash</p>
            <code>{latest.accountHash}</code>
            <p>Upgrade authority</p>
            <code>{latest.authority ?? 'Immutable'}</code>
          </details>
          <p>
            Watching stops when you leave this panel. This read does not link the deployed program to your
            model.
          </p>
        </div>
      )}
    </div>
  )
}

export function WitnessLab({ parsed }: { parsed: Parsed }) {
  const [scan, update] = useState<Sampling>()
  const [sample, edit] = useState<Sample>(() =>
    Object.fromEntries(parsed.variables.map((x: string) => [x, '0'])),
  )
  let result = ''
  try {
    result = classify(parsed, sample)
  } catch {
    result = 'Enter natural numbers of up to 40 digits.'
  }
  function search() {
    const r = explore(parsed)
    update(r)
    if (r.counterexample || r.witness) edit((r.counterexample ?? r.witness)!)
  }
  return (
    <>
      <p>
        Check small numbers, statement constants and the u64 boundary locally. Only samples meeting every
        premise count.
      </p>
      <button onClick={search}>Search for counterexamples</button>
      {scan && (
        <div role="status" className="intFinding">
          <b>
            {scan.counterexample
              ? 'Counterexample found'
              : !scan.matched
                ? 'No eligible samples'
                : 'No counterexample in this sample'}
          </b>
          <p>
            {scan.matched} eligible / {scan.tried} tried. This search is bounded and cannot establish a
            proof.
          </p>
          {scan.counterexample && <code>{JSON.stringify(scan.counterexample)}</code>}
        </div>
      )}
      <div className="intValues">
        {parsed.variables.map((v: string) => (
          <label key={v}>
            {v}
            <input
              aria-label={'Value for ' + v}
              value={sample[v] ?? ''}
              maxLength={40}
              inputMode="numeric"
              onChange={(e) => edit({ ...sample, [v]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="intSample" role="status" data-alert={result === 'Counterexample'}>
        {result}
      </div>
    </>
  )
}
