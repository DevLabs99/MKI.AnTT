import { useEffect, useRef, useState } from 'react'
import { asset } from './asset'
import { compile, save, type Files } from './program'
import { suites, type Suite } from './replay'
import { models, parseClaim } from './models.mjs'
import {
  checkpoints,
  decide,
  equal,
  readReport,
  rebuild,
  replayReport,
  sample,
  validate,
  type Decision,
  type Evidence,
  type Plan,
} from './verified.ts'
import records from './verified-records.json'
import './verified.css'

const sides = ['baseline', 'candidate'] as const
const caps = [
  ['maxExtraCU', 'Extra CU per transaction'],
  ['maxCU', 'CU ceiling per transaction'],
  ['maxExtraBytes', 'Extra executable bytes'],
] as const
const signed = (n: number) => (n > 0 ? '+' + n : String(n))
type Result = { kind: 'Recorded' | 'Local' | 'Imported'; d: Decision }
function Receipt({ result }: { result: Result }) {
  const { kind, d } = result
  const { plan } = d.report
  const imported = kind === 'Imported'
  return (
    <section className="vr-result" aria-label="Release evidence">
      <div className="vr-line">
        <strong className={imported ? '' : d.pass ? 'vr-ok' : 'vr-bad'}>
          {imported ? 'Rebuilt · untrusted evidence' : d.pass ? kind + ' checks passed' : 'Release blocked'}
        </strong>
        <button onClick={() => save('mki-release.json', JSON.stringify(d.report))}>Export report</button>
      </div>
      <p>
        {imported
          ? 'The sources recompiled and the saved evidence is internally consistent. Run the CLI with --verify to independently test the claims.'
          : kind === 'Recorded'
            ? 'Rebuilt here using saved native results for these inputs. Run locally for fresh evidence.'
            : 'Fresh native checks on the paired computer. Only the selected model and sampled executions are covered.'}
      </p>
      {d.issues.length > 0 && (
        <ul className="vr-bad">
          {d.issues.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      )}
      <div className="vr-split">
        {sides.map((side) => {
          const a = d[side],
            r = a.checks[0]
          return (
            <div className="vr-tile" key={side}>
              <small>
                {side.toUpperCase()} / {a.lock.identity.bytes} B
              </small>
              <code title={a.lock.identity.binaryHash}>{a.lock.identity.binaryHash.slice(0, 16)}…</code>
              <b>
                LiteSVM {r.vm ? '✓' : '×'} · Lean 4 {a.checks.every((c) => c.lean) ? '✓' : '×'} · AnTT{' '}
                {a.checks.every((c) => c.antt) ? '✓' : '×'}
              </b>
              <p>
                Clean run ·{' '}
                {Object.entries(r.values)
                  .map(([k, v]) => k + ' = ' + v)
                  .join(' · ')}
              </p>
              <p>
                After upgrade ·{' '}
                {Object.entries(a.carry.values)
                  .map(([k, v]) => k + ' = ' + v)
                  .join(' · ')}
              </p>
              {a.checks.map((c) => (
                <div key={c.claim}>
                  {c.equations.map((e, i) => (
                    <div className={e.holds ? 'vr-ok' : 'vr-bad'} key={i}>
                      {e.kind} · {e.left ?? '?'} {e.op} {e.right ?? '?'} {e.holds ? '✓' : '×'}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )
        })}
      </div>
      <h3>Transaction costs</h3>
      <p>
        Executable change {signed(d.growth)} B · Upgrade starts at “{checkpoints[plan.suite]}”.
      </p>
      <div className="vr-row">
        <b>Instruction</b>
        <b>Old CU</b>
        <b>New CU</b>
        <b>Δ CU</b>
      </div>
      {d.rows.map((r) => (
        <div key={r.phase + r.label} className={'vr-row ' + (r.ok ? '' : 'vr-bad')}>
          <span>
            {r.phase} / {r.label}
          </span>
          <span>{r.before}</span>
          <span>{r.after}</span>
          <span>{signed(r.delta)}</span>
        </div>
      ))}
      <details>
        <summary>Account snapshots and instructions</summary>
        <p>
          Each step includes the payer, instruction bytes, account owners, balances and data before and
          after execution.
        </p>
        {sides.map((s) => (
          <details key={s}>
            <summary>
              {s} · {d[s].carry.steps.length} steps
            </summary>
            <pre>{JSON.stringify(d[s].carry, null, 2)}</pre>
          </details>
        ))}
      </details>
      <details>
        <summary>Statements and proof sources</summary>
        {d.report.evidence.candidate.receipts.map(({ proof }) => (
          <div key={proof.claim}>
            <pre>{proof.claim}</pre>
            {(['lean', 'antt'] as const).map((m) => (
              <div key={m}>
                <b>
                  {m} {(proof[m] as (typeof proof)[typeof m] & { version: string }).version} ·{' '}
                  {proof[m].pass ? 'passed' : 'failed'}
                </b>
                <pre>
                  {proof[m].source}
                  {proof[m].log}
                </pre>
              </div>
            ))}
          </div>
        ))}
      </details>
      <details>
        <summary>Build identities</summary>
        {sides.map((s) => (
          <pre key={s}>{JSON.stringify(d[s].lock, null, 2)}</pre>
        ))}
      </details>
    </section>
  )
}
export default function Verified({ data }: { data: Files }) {
  const [p, set] = useState(() => sample(data)),
    [paired, pair] = useState(false),
    [code, key] = useState(''),
    [result, show] = useState<Result>(),
    [busy, status] = useState(''),
    [error, warn] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      active.current?.abort()
      active.current = null
    },
    [],
  )
  function reset() {
    show(undefined)
    warn('')
  }
  function change(delta: Partial<Plan>) {
    reset()
    set({ ...p, ...delta })
  }
  function exportPlan() {
    try {
      validate(p)
      save('plan.json', JSON.stringify(p, null, 2))
    } catch (e) {
      warn((e as Error).message)
    }
  }
  async function run(file?: File) {
    if (active.current) return
    reset()
    const controller = new AbortController(),
      signal = controller.signal
    active.current = controller
    status('Checking inputs…')
    try {
      if (file && file.size > 8388608) throw Error('Choose a report up to 8 MiB.')
      const saved = file ? await readReport(await file.text()) : null
      const plan = saved?.plan ?? p
      validate(plan)
      signal.throwIfAborted()
      status('Rebuilding both programs twice…')
      const builds = await rebuild(plan, data, (q) => compile(q.name, q.source, q.lib, q.version, signal))
      signal.throwIfAborted()
      let next: Result
      if (saved) {
        next = { kind: 'Imported', d: await replayReport(saved, builds) }
      } else if (paired) {
        if (!code.trim()) throw Error('Enter your local pairing code.')
        status('Running Lean 4, AnTT and LiteSVM locally…')
        const response = await fetch('http://127.0.0.1:41920/verify', {
          method: 'POST',
          redirect: 'error',
          credentials: 'omit',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + code.trim() },
          body: JSON.stringify(plan),
          signal: AbortSignal.any([signal, AbortSignal.timeout(185000)]),
        })
        if (!response.ok)
          throw Error(
            response.status === 401
              ? 'Pairing code rejected.'
              : response.status === 429
                ? 'Runner busy. Try again shortly.'
                : 'Native check incomplete. Check the local runner and tools.',
          )
        const report = await readReport(await response.text())
        if (!equal(report.plan, plan)) throw Error('The runner returned a different plan.')
        next = { kind: 'Local', d: await replayReport(report, builds) }
      } else {
        const reference = sample(data, plan.suite)
        const fault = plan.suite === 'counter' && plan.candidate === sample(data, 'counter', true).candidate
        if (
          plan.baseline !== reference.baseline ||
          (!fault && plan.candidate !== reference.candidate) ||
          plan.claim !== reference.claim
        )
          throw Error(
            'Builds reproduced. Custom inputs need fresh evidence. Pair the local runner or export this plan to the CLI.',
          )
        const evidence = records[fault ? 'fault' : plan.suite] as unknown as Evidence
        next = { kind: 'Recorded', d: await decide(plan, builds, evidence) }
      }
      signal.throwIfAborted()
      if (saved) set(saved.plan)
      show(next)
    } catch (e) {
      if (!signal.aborted)
        warn(
          e instanceof TypeError && paired
            ? 'Could not reach the local runner. Check port 41920 and browser permissions.'
            : (e as Error).message,
        )
    } finally {
      if (active.current === controller) {
        active.current = null
        status('')
      }
    }
  }
  return (
    <section className="vr" aria-label="Verified Release">
      <header>
        <div>
          <small>V1.1.0 &nbsp; / &nbsp; SOLANA</small>
          <h2>Verified Release</h2>
          <p>
            Build twice. Check the proofs against real program output. Replay an upgrade with the accounts
            intact.
          </p>
        </div>
        <img src={asset('/frames/compile.webp')} alt="" />
      </header>
      <fieldset disabled={!!busy}>
        <div className="vr-line">
          <label>
            Program family{' '}
            <select
              aria-label="Program family"
              value={p.suite}
              onChange={(e) => change(sample(data, e.target.value as Suite))}
            >
              {suites.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <button onClick={() => change(sample(data, p.suite))}>Reset example</button>
          <button onClick={() => change(sample(data, 'counter', true))}>Try faulty counter</button>
        </div>
        <details>
          <summary>01 / Program sources and invariant</summary>
          <p>
            Use single-file Rattle programs with the selected instruction and account layout. The baseline
            sets up both runs. The upgrade starts at “{checkpoints[p.suite]}”.
          </p>
          <div className="vr-split">
            {sides.map((s) => (
              <label key={s}>
                {s === 'baseline' ? 'Baseline source' : 'Candidate source'}
                <textarea
                  aria-label={s === 'baseline' ? 'Baseline source' : 'Candidate source'}
                  spellCheck={false}
                  value={p[s]}
                  maxLength={131072}
                  onChange={(e) => change({ [s]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <label>
            Invariant
            <textarea
              aria-label="Invariant"
              spellCheck={false}
              rows={3}
              maxLength={1200}
              value={p.claim}
              onChange={(e) => change({ claim: e.target.value })}
            />
          </label>
          <p>
            Use natural numbers, +, = and &lt;=. End with =&gt; and a conclusion. Observed fields include{' '}
            {parseClaim(models[p.suite].source).variables.join(', ')}. Custom statements run alongside the
            built-in model.
          </p>
        </details>
        <details>
          <summary>02 / Compute and size limits</summary>
          <div className="vr-caps">
            {caps.map(([k, label]) => (
              <label key={k}>
                {label}
                <input
                  type="number"
                  min={k === 'maxCU' ? 1 : 0}
                  step="1"
                  value={Number.isNaN(p[k]) ? '' : p[k]}
                  onChange={(e) => change({ [k]: e.target.valueAsNumber })}
                />
              </label>
            ))}
          </div>
        </details>
        <div className="vr-line">
          <label>
            Evidence{' '}
            <select
              aria-label="Evidence"
              value={paired ? 'local' : 'recorded'}
              onChange={(e) => {
                reset()
                key('')
                pair(e.target.value === 'local')
              }}
            >
              <option value="recorded">Recorded examples</option>
              <option value="local">Local runner</option>
            </select>
          </label>
          <button className="vr-go" onClick={() => run()}>
            {paired ? 'Run locally' : 'Check release'}
          </button>
          <button onClick={exportPlan}>Export plan</button>
          <label className="vr-file">
            Import report
            <input
              aria-label="Import report"
              type="file"
              accept=".json"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void run(file)
              }}
            />
          </label>
        </div>
        {paired ? (
          <>
            <p>
              Run npm run verified:serve in the prepared kit. Run locally sends both sources and your
              invariant to 127.0.0.1 only.
            </p>
            <label>
              Pairing code
              <input
                autoComplete="off"
                type="password"
                aria-label="Pairing code"
                value={code}
                onChange={(e) => {
                  reset()
                  key(e.target.value)
                }}
              />
            </label>
          </>
        ) : (
          <p>
            Examples rebuild in your browser and use recorded LiteSVM, Lean 4 and AnTT evidence. Exports
            include source code.
          </p>
        )}
      </fieldset>
      <div role="status">
        {busy && (
          <>
            {busy}{' '}
            <button
              onClick={() => {
                active.current?.abort()
                active.current = null
                status('')
              }}
            >
              Cancel
            </button>
          </>
        )}
        {error && <p className="vr-bad">{error}</p>}
        {result && <Receipt result={result} />}
      </div>
      <details>
        <summary>Independent replay and CI</summary>
        <p>
          <a href={asset('/mki-tools.zip')} download="mki-tools.zip">
            Download developer kit
          </a>{' '}
          · Follow docs/verified.md for setup. Save a trusted plan separately from the unsigned report.
        </p>
        <pre>
          {
            'npm run verified -- --plan plan.json --out mki-release.json\nnpm run verified -- --plan plan.json --verify mki-release.json'
          }
        </pre>
      </details>
      <p>
        These checks cover selected properties and test sequences. They do not certify every instruction,
        perform a security audit or deploy to Solana.
      </p>
    </section>
  )
}
