import { createContext, useEffect, useRef, useState } from 'react'
import { asset } from './asset'
import { compile, save, type Files } from './program'
import { binaryLimit, lockLimit, readLock, requestFor, suites, type Suite } from './replay'
import { localWorker, submitJob } from './verification'
import { staging } from './mki-sdk'
import {
  assess,
  bundled,
  limit,
  rehearse,
  type Artifact,
  type Comparison,
  type EvidenceSource,
  type RehearsalReport,
} from './rehearsal.ts'
import './rehearsal.css'

export type Snapshot = { artifact: Artifact; suite?: Suite }
export const OpenRehearsal = createContext<((snapshot: Snapshot) => void) | null>(null)
type Selection = { kind: 'bundle' | 'broken' | 'current' | 'files'; lock?: File; so?: File }
const demo: Selection = { kind: 'broken' }
const original: Selection = { kind: 'bundle' }
const integer = (n: number) => n.toLocaleString('en-US')
const signed = (n: number) => (n > 0 ? '+' : '') + integer(n)
const short = (s: string) => s.slice(0, 10) + '…' + s.slice(-6)
const caption = { recorded: 'Recorded samples', local: 'Live · Local lab', staging: 'Live · Staging lab' }

function Slot({
  name,
  choice,
  set,
  profile,
  snapshot,
}: {
  name: string
  choice: Selection
  set: (v: Selection) => void
  profile: Suite
  snapshot?: Snapshot
}) {
  return (
    <div className="rh-slot">
      <small>{name}</small>
      <select
        aria-label={name + ' build'}
        value={choice.kind}
        onChange={(e) => set({ kind: e.target.value as Selection['kind'] })}
      >
        <option value="bundle">Bundled {profile}</option>
        {profile === 'counter' && <option value="broken">Always add 1</option>}
        {snapshot && <option value="current">Compiler snapshot</option>}
        <option value="files">Load lock and .so</option>
      </select>
      {choice.kind === 'files' ? (
        <div className="rh-files">
          <label>
            Build lock{' '}
            <input
              type="file"
              accept=".json"
              aria-label={name + ' lock'}
              onChange={(e) => set({ ...choice, lock: e.target.files?.[0] })}
            />
          </label>
          <label>
            Executable{' '}
            <input
              type="file"
              accept=".so,.bin"
              aria-label={name + ' executable'}
              onChange={(e) => set({ ...choice, so: e.target.files?.[0] })}
            />
          </label>
        </div>
      ) : (
        <code>
          {choice.kind === 'current' && snapshot
            ? snapshot.artifact.lock.identity.root +
              ' · ' +
              short(snapshot.artifact.lock.identity.binaryHash)
            : profile === 'counter'
              ? choice.kind === 'broken'
                ? 'a.counter.count += 1;'
                : 'a.counter.count += amount;'
              : 'rattler_' + profile + '.rt'}
        </code>
      )}
    </div>
  )
}

async function filePair(choice: Selection): Promise<Artifact> {
  const { lock, so } = choice
  if (!lock || !so) throw Error('Select the build lock and its executable.')
  if (!lock.size || lock.size > lockLimit || !so.size || so.size > binaryLimit)
    throw Error('Choose a nonempty lock up to 2 MiB and program up to 8 MiB.')
  return {
    origin: 'files',
    lock: await readLock(new TextDecoder('utf8', { fatal: true }).decode(await lock.arrayBuffer())),
    so: new Uint8Array(await so.arrayBuffer()),
  }
}

const verdicts = {
  blocked: 'Upgrade blocked',
  incomplete: 'Evidence incomplete',
  sample_pass: 'Recorded checks passed',
  live_pass: 'Live checks passed',
}
type BytePair = { offset: number; before: string; after: string }
const hex = (n?: number) => (n === undefined ? '--' : n.toString(16).toUpperCase().padStart(2, '0'))
function Results({ report, hexPairs }: { report: RehearsalReport; hexPairs: BytePair[] }) {
  const [changedOnly, filter] = useState(false)
  const { binary, status, baseline, candidate, rows, suite, limits } = report
  const failed = candidate.evidence?.equations.find((e) => e.holds === false)
  const visible = rows.filter((r) => !changedOnly || r.change !== 'same')
  const labels = [...new Set(visible.map((r) => r.group))]
  const different = rows.filter((r) => r.change !== 'same').length
  return (
    <div className="rh-results">
      <div
        className="rc-verdict"
        role="status"
        data-ok={status === 'sample_pass' || status === 'live_pass'}
      >
        <strong>{verdicts[status]}</strong>
        <span>
          {caption[report.mode]} · {suite}
        </span>
      </div>
      {report.issues.length > 0 && (
        <ul>
          {report.issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
      {failed && (
        <p className="rh-claim">
          {failed.kind} failed · <code>{failed.text}</code>{' '}
          {suite === 'counter' && candidate.evidence ? (
            ' · ' +
            candidate.evidence.values.prior +
            ' + ' +
            candidate.evidence.values.delta +
            ' gives ' +
            failed.left +
            '. The program returned ' +
            failed.right +
            '.'
          ) : (
            <>
              evaluated to{' '}
              <strong>
                {failed.left} {failed.op} {failed.right}
              </strong>
              .
            </>
          )}
        </p>
      )}
      <div className="rh-stats">
        <div>
          <small>Changed bytes</small>
          <strong>{integer(binary.count)}</strong>
        </div>
        <div>
          <small>First offset</small>
          <strong>{binary.first === null ? 'Identical' : integer(binary.first)}</strong>
        </div>
        <div>
          <small>Size delta</small>
          <strong>{signed(binary.sizeDelta)} B</strong>
        </div>
        <div>
          <small>Changed rows</small>
          <strong>
            {different} / {rows.length}
          </strong>
        </div>
      </div>
      {hexPairs.length > 0 && (
        <div className="rh-hex">
          <small>Offset / hex</small>
          {hexPairs.map((h) => (
            <div key={h.offset}>
              <span>{integer(h.offset)}</span>
              <div>
                <b>{h.before}</b> → <em>{h.after}</em>
              </div>
            </div>
          ))}
        </div>
      )}
      <details className="rh-inputs">
        <summary>Build identities and byte offsets</summary>
        {[baseline, candidate].map((s, i) => (
          <div key={i}>
            <small>
              {i ? 'Candidate' : 'Baseline'} · {s.origin}
            </small>
            <p>
              {s.lock.identity.root} · Rattle {s.lock.identity.version} · {integer(s.lock.identity.bytes)}{' '}
              bytes
            </p>
            <p>SHA-256 · {s.lock.identity.binaryHash}</p>
            <p>Lock · {s.lock.checksum}</p>
            {s.evidence && <p>Checked · {new Date(s.evidence.checked).toISOString()}</p>}
          </div>
        ))}
        {!!binary.count && (
          <p>
            {binary.count > binary.offsets.length ? 'First 16 offsets' : 'Changed offsets'} (zero-based) ·{' '}
            {binary.offsets.join(', ')}
          </p>
        )}
        <p>
          {report.changes.length
            ? 'Changed fields · ' + report.changes.map((t) => t.field).join(', ')
            : 'Same build lock and executable.'}
        </p>
      </details>
      {rows.length > 0 && (
        <>
          <div className="rh-caption">
            <strong>Side by side</strong>
            <label>
              <input type="checkbox" checked={changedOnly} onChange={(e) => filter(e.target.checked)} />{' '}
              Changes only
            </label>
          </div>
          {!visible.length ? (
            <p>No changed observations.</p>
          ) : (
            <table className="rh-table">
              <thead>
                <tr>
                  <th scope="col">Observation</th>
                  <th scope="col">Baseline</th>
                  <th scope="col">Candidate</th>
                  <th scope="col">Change</th>
                </tr>
              </thead>
              {labels.map((group) => (
                <tbody key={group}>
                  <tr>
                    <th scope="rowgroup" colSpan={4}>
                      <small>{group}</small>
                    </th>
                  </tr>
                  {visible
                    .filter((r) => r.group === group)
                    .map((r) => {
                      const over =
                        r.cuDelta !== null && limits.extraCU !== undefined && r.cuDelta > limits.extraCU
                      return (
                        <tr key={r.label} data-diff={r.change}>
                          <th scope="row">{r.label}</th>
                          {[r.baseline, r.candidate].map((cell, i) => (
                            <td key={i} data-ok={cell?.pass ?? undefined}>
                              {cell ? (
                                <>
                                  {cell.value}
                                  {cell.pass === false ? ' ✕' : ''}
                                  {cell.units !== undefined && <span>{integer(cell.units)} CU</span>}
                                </>
                              ) : (
                                'No result'
                              )}
                            </td>
                          ))}
                          <td data-ok={over || r.change === 'regression' ? false : undefined}>
                            {r.change !== 'compute' && r.change !== 'same'
                              ? r.change
                              : r.cuDelta
                                ? ''
                                : '='}
                            {r.cuDelta !== null && r.cuDelta !== 0 && (
                              <span>
                                {signed(r.cuDelta)} CU{over ? ' · over' : ''}
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                </tbody>
              ))}
            </table>
          )}
        </>
      )}
      <div className="rc-controls">
        <button onClick={() => save(suite + '.rehearsal.json', JSON.stringify(report, null, 2) + '\n')}>
          Download rehearsal ↓
        </button>
      </div>
      <p className="note">
        Unsigned report with file paths, hashes, measurements and observed values. Each version starts with
        fresh fixture accounts. These checks do not exercise an existing account migration.
      </p>
    </div>
  )
}
export default function Rehearsal({ data, snapshot }: { data: Files; snapshot?: Snapshot }) {
  const [profile, choose] = useState<Suite>(snapshot?.suite ?? 'counter')
  const [before, left] = useState<Selection>(original)
  const [after, right] = useState<Selection>(snapshot ? { kind: 'current' } : demo)
  const [mode, worker] = useState<EvidenceSource['mode']>('recorded')
  const [code, setCode] = useState('')
  const [cu, setCU] = useState('')
  const [bytes, setBytes] = useState('')
  const [comparison, show] = useState<{ pair: Comparison; hexPairs: BytePair[] }>()
  const [problem, error] = useState('')
  const [phase, progress] = useState('')
  const job = useRef<AbortController | null>(null)
  let limits,
    invalid = ''
  try {
    limits = { extraCU: limit(cu), extraBytes: limit(bytes) }
  } catch (e) {
    invalid = (e as Error).message
  }
  const report = comparison && limits ? assess(comparison.pair, limits) : undefined
  function clear() {
    job.current?.abort()
    job.current = null
    show(undefined)
    error('')
    progress('')
  }
  async function run() {
    if (job.current || invalid) return
    clear()
    const c = new AbortController()
    job.current = c
    const signal = c.signal
    const tell = (v: string) => {
      signal.throwIfAborted()
      progress(v)
    }
    setCode('')
    async function load(side: string, choice: Selection) {
      tell('Preparing ' + side + '…')
      if (choice.kind === 'files') return filePair(choice)
      if (choice.kind === 'current') {
        if (!snapshot) throw Error('Reopen the compiler snapshot.')
        return snapshot.artifact
      }
      return bundled(data, profile, choice.kind === 'broken', (q) =>
        compile(q.name, q.source, q.lib, q.version, signal),
      )
    }
    try {
      const a = await load('baseline', before)
      const b = await load('candidate', after)
      tell('Checking build locks…')
      let source: EvidenceSource
      if (mode === 'recorded') {
        const res = await fetch(asset('/proofs/replays.json'), { signal })
        if (!res.ok) throw Error('Could not load recorded observations.')
        source = { mode, catalog: await res.json() }
      } else {
        source = {
          mode,
          run: async (build, suite, side) => {
            tell('Running ' + side + ' in ' + caption[mode] + '…')
            const { body, draft } = requestFor(build, suite)
            return submitJob(
              mode === 'local' ? localWorker : staging,
              mode === 'local' ? '' : code,
              body,
              draft,
              'check',
              AbortSignal.any([signal, AbortSignal.timeout(90000)]),
              build,
            )
          },
        }
      }
      const result = await rehearse(a, b, profile, source, signal)
      if (job.current === c)
        show({
          pair: result,
          hexPairs: result.binary.offsets.map((offset) => ({
            offset,
            before: hex(a.so[offset]),
            after: hex(b.so[offset]),
          })),
        })
    } catch (e) {
      if (job.current === c) error(e instanceof Error ? e.message : 'Rehearsal failed.')
    } finally {
      if (job.current === c) {
        job.current = null
        progress('')
      }
    }
  }
  useEffect(() => {
    // Only the bundled example runs on open. User artifacts are always opt-in.
    if (!snapshot) void run()
    return () => {
      job.current?.abort()
      job.current = null
    }
  }, [])
  const busy = !!phase
  return (
    <section className="panel rc rh">
      <div className="rc-head">
        <div>
          <small>v1.2.0 / Upgrade rehearsal</small>
          <h2>What changed between builds?</h2>
          <p>
            Compare two programs under one test suite. Inspect compute costs, account state and the
            assumptions behind the proofs.{' '}
            <a href="#compiler?view=fees">Replay a fee split from saved state ↗</a>
          </p>
        </div>
        <img src={asset('/frames/compare.webp')} alt="" />
      </div>
      <div className="rc-controls">
        <label>
          Suite
          <select
            aria-label="Rehearsal suite"
            value={profile}
            onChange={(e) => {
              clear()
              choose(e.target.value as Suite)
              left(original)
              right(
                snapshot ? { kind: 'current' } : e.target.value === 'counter' ? demo : { kind: 'files' },
              )
            }}
          >
            {suites.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Evidence
          <select
            aria-label="Rehearsal evidence"
            value={mode}
            onChange={(e) => {
              clear()
              worker(e.target.value as EvidenceSource['mode'])
              setCode('')
            }}
          >
            <option value="recorded">Recorded samples</option>
            <option value="local">Local lab</option>
            <option value="staging">Staging lab</option>
          </select>
        </label>
        {mode === 'staging' && (
          <input
            aria-label="Private lab code"
            type="password"
            placeholder="Private lab code"
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        )}
      </div>
      <div className="rh-pair" key={profile}>
        <Slot
          name="Baseline"
          choice={before}
          profile={profile}
          snapshot={snapshot}
          set={(v) => {
            clear()
            left(v)
          }}
        />
        <Slot
          name="Candidate"
          choice={after}
          profile={profile}
          snapshot={snapshot}
          set={(v) => {
            clear()
            right(v)
          }}
        />
      </div>
      {profile === 'counter' && before.kind === 'bundle' && after.kind === 'broken' && (
        <p className="rh-demo">
          <b>Counter demo</b> · The candidate deliberately adds 1 on every call. Choose Restore original to
          try the fix.
        </p>
      )}
      <div className="rc-controls rh-limits">
        <label>
          Extra CU per transaction
          <input
            inputMode="numeric"
            placeholder="No limit"
            value={cu}
            onChange={(e) => setCU(e.target.value)}
          />
        </label>
        <label>
          Extra bytes
          <input
            inputMode="numeric"
            placeholder="No limit"
            value={bytes}
            onChange={(e) => setBytes(e.target.value)}
          />
        </label>
      </div>
      {invalid && <p role="alert">{invalid}</p>}
      <p className="note">
        {mode === 'recorded'
          ? 'Offline comparison uses historical results only for exact matches. Files stay on this device.'
          : 'Both executables, input digests and the model go to the selected lab. Cancelling stops this page waiting. A submitted job may finish.'}{' '}
        No wallet or deployment.
      </p>
      <div className="rc-controls">
        {busy ? (
          <>
            <button
              onClick={() => {
                clear()
                error('Rehearsal cancelled.')
              }}
            >
              Cancel rehearsal
            </button>
            <span role="status">{phase}</span>
          </>
        ) : (
          <button
            className="rc-primary"
            disabled={!!invalid || (mode === 'staging' && !code.trim())}
            onClick={() => void run()}
          >
            {mode === 'recorded' ? 'Compare builds' : 'Run both in lab ↗'}
          </button>
        )}
        {profile === 'counter' && before.kind === 'bundle' && after.kind === 'broken' && (
          <button
            onClick={() => {
              clear()
              right(original)
            }}
          >
            Restore original
          </button>
        )}
      </div>
      {problem && <p role="alert">{problem}</p>}
      {report && comparison && <Results report={report} hexPairs={comparison.hexPairs} />}
    </section>
  )
}
