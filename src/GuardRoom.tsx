import { useEffect, useRef, useState } from 'react'
import { PublicKey } from '@solana/web3.js'
import { compile, save, type Files } from './program'
import { asset } from './asset'
import { devnetConnection } from './deployment'
import { checkRegistry } from './guard-client'
import {
  buildGuard,
  certificate,
  checkCertificate,
  matchEvidence,
  policy,
  preset,
  type GuardBuild,
  type GuardPlan,
  type GuardEvidence,
} from './guards'
import recorded from './guard-record.json'
import './verified.css'
import './guards.css'

const columns = [
  ['total', 'Sample lamports'],
  ['creatorBps', 'Creator rate (bps)'],
  ['limit', 'Maximum payout'],
] as const
const filename = (n: string) => 'mki-guard-' + n
function split(plan: GuardPlan) {
  try {
    policy(plan)
    return certificate(BigInt(plan.total), BigInt(plan.creatorBps))
  } catch (e) {
    return (e as Error).message
  }
}
function Signature({ b }: { b: GuardBuild }) {
  return (
    <details>
      <summary>Release commitments and generated sources</summary>
      <p>
        SHA-256 commitments bind the program, policy, proof source bundle and compiler. The registry records
        the upgrade authority’s statement. A reviewer still needs to run the proofs.
      </p>
      {Object.entries(b.commitments).map(([name, value]) => (
        <div key={name}>
          <small>{name}</small>
          <pre>{value}</pre>
        </div>
      ))}
      {[
        ['guard.rt', b.program],
        ['Guard.lean', b.proofs.lean],
        ['Guard.antt', b.proofs.antt],
      ].map(([name, src]) => (
        <details key={name}>
          <summary>{name}</summary>
          <button onClick={() => save(name, src)}>Save {name}</button>
          <pre>{src}</pre>
        </details>
      ))}
    </details>
  )
}
type Lookup = Awaited<ReturnType<typeof checkRegistry>>
function Measurements({ e, fresh }: { e: GuardEvidence; fresh: boolean }) {
  return (
    <section className="guard-cases">
      <strong className="vr-ok">{fresh ? 'Local checks passed' : 'Recorded example matched'}</strong>
      <p>
        {fresh
          ? 'Fresh native execution on your paired computer.'
          : 'Your build matched the bundled native run. Use the local runner for fresh evidence.'}
      </p>
      <p>
        Lean {e.native.lean} · AnTT {e.native.antt} · {e.cases.length} LiteSVM cases · {e.storage.vault} B
        vault · {e.storage.record} B record
      </p>
      <div className="guard-table">
        <b>Instruction</b>
        <b>Result</b>
        <b>CU</b>
        <b>Bytes</b>
      </div>
      {e.cases.map((c) => (
        <div key={c.label} className="guard-table">
          <span>{c.label}</span>
          <span className={c.code ? 'guard-orange' : 'vr-ok'}>
            {c.code ? 'Reject ' + c.code : 'Accept'}
          </span>
          <span>{c.cu}</span>
          <span>{c.bytes}</span>
        </div>
      ))}
      <p>
        All rejections above were expected. CU measures compute units. Bytes include the complete signed
        test transaction.
      </p>
      <button onClick={() => save(filename('report.json'), JSON.stringify(e, null, 2))}>
        Export evidence
      </button>
    </section>
  )
}
export default function GuardRoom({ data }: { data: Files }) {
  const [plan, set] = useState<GuardPlan>(preset),
    [changed, flip] = useState(false)
  const [built, build] = useState<GuardBuild>(),
    [evidence, show] = useState<GuardEvidence>(),
    [fresh, mark] = useState(false)
  const [code, key] = useState(''),
    [busy, status] = useState(''),
    [error, warn] = useState('')
  const [id, target] = useState(''),
    [record, found] = useState<Lookup>()
  const active = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      active.current?.abort()
      active.current = null
    },
    [],
  )
  function change(p: GuardPlan) {
    set(p)
    build(undefined)
    show(undefined)
    found(undefined)
    flip(false)
    warn('')
  }
  const words = split(plan)
  const valid = typeof words !== 'string'
  const sample = valid ? [...words] : []
  if (changed && valid) sample[6] += 1n
  const ok = valid && checkCertificate(plan, sample)
  function cancel() {
    active.current?.abort()
    active.current = null
    status('')
  }
  async function run(mode: 'compile' | 'local' | 'registry') {
    if (active.current) return
    warn('')
    found(undefined)
    if (mode !== 'registry') show(undefined)
    const job = new AbortController(),
      signal = job.signal
    active.current = job
    status('Rebuilding sBPF twice…')
    try {
      policy(plan)
      if (mode === 'local' && !code.trim()) throw Error('Enter the local pairing code first.')
      let address: PublicKey | undefined
      if (mode === 'registry') {
        try {
          address = new PublicKey(id.trim())
        } catch {
          throw Error('Enter a valid devnet program ID.')
        }
      }
      const b = await buildGuard(plan, data.lib, (q) => compile(q.name, q.source, q.lib, q.version, signal))
      signal.throwIfAborted()
      build(b)
      if (address) {
        status('Checking loader bytes and the release account…')
        const r = await checkRegistry(devnetConnection(), address, b)
        if (!signal.aborted) found(r)
      } else if (mode === 'local') {
        status('Checking Lean 4 and AnTT, then executing in LiteSVM…')
        const r = await fetch('http://127.0.0.1:41920/guards', {
          method: 'POST',
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          headers: { Authorization: 'Bearer ' + code.trim(), 'Content-Type': 'application/json' },
          body: JSON.stringify(plan),
          signal: AbortSignal.any([signal, AbortSignal.timeout(185000)]),
        })
        if (!r.ok)
          throw Error(
            r.status === 401
              ? 'Pairing code rejected.'
              : r.status === 429
                ? 'Runner busy. Try again shortly.'
                : 'Native check incomplete. Check the runner and toolchain.',
          )
        const report = await r.json()
        signal.throwIfAborted()
        matchEvidence(plan, b, report)
        mark(true)
        show(report)
      } else if (JSON.stringify(plan) === JSON.stringify(preset)) {
        matchEvidence(plan, b, recorded)
        mark(false)
        show(recorded)
      }
    } catch (e) {
      if (!signal.aborted)
        warn(
          e instanceof TypeError && mode === 'local'
            ? 'Check the runner on port 41920 and your browser’s local network permission.'
            : (e as Error).message,
        )
    } finally {
      if (active.current === job) {
        active.current = null
        status('')
      }
    }
  }
  return (
    <section className="vr guards" aria-label="On-chain guards">
      <header>
        <div>
          <small>V1.1.0 / DEVNET PROTOTYPE</small>
          <h2>On-chain guards</h2>
          <p>
            Compile a fee split into a Solana program. Check the arithmetic in Lean 4 and AnTT, then test
            the payout in LiteSVM.
          </p>
        </div>
        <img src={asset('/frames/guards.webp')} alt="Penguin watching a pinball gate" />
      </header>
      <fieldset disabled={!!busy}>
        <div className="vr-caps">
          {columns.map(([k, label]) => (
            <label key={k}>
              {label}
              <input
                aria-label={label}
                inputMode="numeric"
                autoComplete="off"
                maxLength={20}
                value={plan[k]}
                onChange={(e) => change({ ...plan, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        {valid ? (
          <>
            <div className="guard-board">
              <div>
                <small>Creator</small>
                <strong>{String(words[1])}</strong>
                <span>rounded down</span>
              </div>
              <div>
                <small>Treasury</small>
                <strong>{String(words[2])}</strong>
                <span>gets the remainder</span>
              </div>
              <div>
                <small>Certificate preview</small>
                <strong className={ok ? 'vr-ok' : 'vr-bad'}>{ok ? 'Accepted' : 'Rejected'}</strong>
                <span>{changed ? 'Remainder changed by 1' : 'Two division checks'}</span>
              </div>
            </div>
            <div className="vr-line">
              <button aria-pressed={changed} onClick={() => flip(!changed)}>
                {changed ? 'Restore remainder' : 'Change remainder +1'}
              </button>
              <button onClick={() => change(preset)}>Reset policy</button>
            </div>
            <details open={changed || undefined}>
              <summary>Inspect the arithmetic certificate</summary>
              <p>
                Four numbers let the program check the split without multiplying the entire payout by the
                rate. Both remainders must be below 10,000.
              </p>
              <pre>
                {String(sample[0]) + ' = ' + sample[3] + ' × 10,000 + ' + sample[4] + '\n'}
                <span className={ok ? 'vr-ok' : 'vr-bad'}>
                  {sample[4] +
                    ' × ' +
                    plan.creatorBps +
                    (ok ? ' = ' : ' ≠ ') +
                    sample[5] +
                    ' × 10,000 + ' +
                    sample[6]}
                </span>
                {'\nCreator = ' +
                  sample[3] +
                  ' × ' +
                  plan.creatorBps +
                  ' + ' +
                  sample[5] +
                  ' = ' +
                  sample[1]}
              </pre>
              <p>
                This browser preview changes only the witness. The local suite tests valid and altered
                certificates separately.
              </p>
            </details>
          </>
        ) : (
          <>
            <p role="alert" className="vr-bad">
              {words}
            </p>
            <button onClick={() => change(preset)}>Reset policy</button>
          </>
        )}
        <div className="vr-line">
          <button className="vr-go" disabled={!valid} onClick={() => run('compile')}>
            Build guard
          </button>
          <button
            disabled={!valid}
            onClick={() => save(filename('plan.json'), JSON.stringify(plan, null, 2))}
          >
            Export policy
          </button>
          <a href={asset('/mki-tools.zip')} download="mki-tools.zip">
            Developer kit ↓
          </a>
        </div>
        <p>
          One policy generates the program and both proof sources. The sBPF program verifies a fixed payout
          certificate. Lean and AnTT run off-chain.
        </p>
        <details>
          <summary>Run fresh native checks</summary>
          <p>
            In the prepared developer kit, run npm run verified:serve. Allow local network access and enter
            the session code. The browser sends the policy and code to 127.0.0.1.
          </p>
          <label>
            Pairing code
            <input type="password" autoComplete="off" value={code} onChange={(e) => key(e.target.value)} />
          </label>
          <button disabled={!valid} onClick={() => run('local')}>
            Run local suite
          </button>
          <pre>
            {
              'npm run guards -- --plan mki-guard-plan.json --out report.json\nnpm run guards -- --plan mki-guard-plan.json --verify report.json'
            }
          </pre>
        </details>
        <details>
          <summary>Check a devnet registry record</summary>
          <p>
            Compare the current program bytes, deployment slot, upgrade authority and four commitments with
            this build. Read only. No wallet or transaction required.
          </p>
          <label>
            Devnet program ID
            <input
              autoComplete="off"
              spellCheck={false}
              value={id}
              onChange={(e) => {
                target(e.target.value)
                found(undefined)
                warn('')
              }}
            />
          </label>
          <button disabled={!valid} onClick={() => run('registry')}>
            Check devnet
          </button>
          {record && (
            <div>
              <strong className="vr-ok">Commitments match</strong>
              <p>
                Deployed at slot {record.deployed} · recorded at {record.registered} · read at{' '}
                {record.observed}
              </p>
              <p>Publisher {record.publisher}</p>
              <a
                href={'https://explorer.solana.com/address/' + record.record + '?cluster=devnet'}
                target="_blank"
                rel="noreferrer"
              >
                View {record.bytes} B registry account ↗
              </a>
            </div>
          )}
          <p>For deployment instructions, see docs/guards.md in the kit. An upgrade needs a new record.</p>
        </details>
      </fieldset>
      <div role="status">
        {busy && (
          <p>
            {busy} <button onClick={cancel}>Cancel</button>
          </p>
        )}
        {error && <p className="vr-bad">{error}</p>}
      </div>
      {built && (
        <div className="guard-build">
          <div className="vr-line">
            <strong>Reproducible build</strong>
            <button onClick={() => save('guard.so', built.build.so)}>Save guard.so</button>
          </div>
          <p>
            {built.build.so.length.toLocaleString('en-US')} bytes · Rattle 0.4.0 · {built.build.hash}
          </p>
          <Signature b={built} />
          {!evidence && (
            <p>Native checks pending. Run the local suite or export this policy for the CLI.</p>
          )}
          {evidence && <Measurements e={evidence} fresh={fresh} />}
        </div>
      )}
    </section>
  )
}
