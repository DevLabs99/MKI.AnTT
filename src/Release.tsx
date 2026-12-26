import { OpenRehearsal } from './UpgradeRoom'
import { useContext, useEffect, useRef, useState } from 'react'
import { asset } from './asset'
import { compile, save, type Build, type Files } from './program'
import { digest, type BuildInput } from './engine'
import { localWorker, submitJob } from './verification'
import { staging } from './mki-sdk'
import {
  binaryLimit,
  compareReference,
  compareLocks,
  exampleInput,
  firstDifference,
  lockLimit,
  readLock,
  refKey,
  reproduce,
  requestFor,
  review,
  suiteFor,
  suites,
  type BuildLock,
  type Catalog,
  type Differences,
  type Review,
  type Suite,
} from './replay'
import './replay.css'

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
function buildOne(q: BuildInput, signal: AbortSignal) {
  return compile(q.name, q.source, q.lib, q.version, signal)
}
async function catalog(signal: AbortSignal): Promise<Catalog> {
  const response = await fetch(asset('/proofs/replays.json'), { signal })
  if (!response.ok) throw Error('The example records are unavailable.')
  return response.json()
}
function download(name: string, payload: unknown) {
  save(name + '.json', JSON.stringify(payload, null, 2) + '\n')
}
function DifferencesList({ rows }: { rows: Differences }) {
  return (
    <div className="rc-diff">
      {rows.map(({ field, before, after }) => (
        <div key={field}>
          <strong>{field}</strong>
          <del>{before}</del>
          <ins>{after}</ins>
        </div>
      ))}
    </div>
  )
}
function Evidence({ e }: { e: Review }) {
  return (
    <>
      <div className="rc-strip">
        {(['LiteSVM', 'Lean 4', 'AnTT', 'Witness'] as const).map((label, i) => {
          const passed = [e.vm, e.lean, e.antt, e.trace][i]
          return (
            <div data-ok={passed} key={label}>
              <small>
                0{i + 1} / {label}
              </small>
              <strong>{passed ? 'Pass' : 'Fail'}</strong>
            </div>
          )
        })}
      </div>
      <div className="rc-witness">
        <div>
          <small>Observed state</small>
          <dl>
            {Object.entries(e.values).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {!!e.missing.length && <p>Missing values · {e.missing.join(', ')}</p>}
        </div>
        <div>
          <small>Model vs. execution</small>
          {e.equations.map((row) => (
            <div className="rc-equation" key={row.kind}>
              <div>
                <span>{row.kind}</span>
                <br />
                {row.text}
              </div>
              <strong data-ok={row.holds}>
                {row.holds === null
                  ? 'Unknown'
                  : row.left + ' ' + row.op + ' ' + row.right + (row.holds ? ' ✓' : ' ✕')}
              </strong>
            </div>
          ))}
        </div>
      </div>
      {e.lean && e.antt && !e.trace && (
        <p className="rc-warning">
          {e.profile === 'counter' && e.equations[0]?.holds === false
            ? 'The proof assumes the full increment was applied. Starting at ' +
              e.values.prior +
              ' and adding ' +
              e.values.delta +
              ' should give ' +
              e.equations[0].left +
              '. LiteSVM observed ' +
              e.values.current +
              '.'
            : e.missing.length
              ? 'The model passed both provers. The transaction left too few values to check it.'
              : 'Both provers accepted the model. The highlighted condition failed on this execution.'}
        </p>
      )}
      {e.error && <p className="rc-warning">{e.error}</p>}
      <details>
        <summary>
          {e.cases.length} transactions · {e.checks.length} state checks
        </summary>
        {e.cases.map((c) => (
          <div className="rc-detail" key={c.label}>
            <span data-ok={c.pass}>
              {c.pass ? 'Pass' : 'Fail'} · {c.label}
            </span>
            <span>
              {c.units} CU · expected {c.expect} · saw {c.observed}
            </span>
          </div>
        ))}
        {e.checks.map((c) => (
          <div className="rc-detail" key={c.label}>
            <span data-ok={c.pass}>
              {c.pass ? 'Pass' : 'Fail'} · {c.label}
            </span>
            <span>
              expected {String(c.expected)} · saw {String(c.actual)}
            </span>
          </div>
        ))}
        <p>Request SHA-256 · {e.request}</p>
      </details>
    </>
  )
}

type FileCheck = {
  busy?: boolean
  error?: string
  changes?: Differences
  offset?: number | null
  hash?: string
}
function FileCompare({
  kind,
  build,
  lock,
  result,
  update,
}: {
  kind: 'lock' | 'program'
  build: Build
  lock: BuildLock
  result?: FileCheck
  update: (r?: FileCheck) => void
}) {
  const serial = useRef(0)
  const field = useRef<HTMLInputElement>(null)
  const isLock = kind === 'lock'
  async function read(file?: File) {
    const id = ++serial.current
    if (!file) {
      update()
      return
    }
    update({ busy: true })
    try {
      if (!file.size || file.size > (isLock ? lockLimit : binaryLimit))
        throw Error(
          isLock ? 'Choose a nonempty lock up to 2 MiB.' : 'Choose a nonempty program up to 8 MiB.',
        )
      const bytes = new Uint8Array(await file.arrayBuffer())
      const data = isLock
        ? {
            changes: compareLocks(
              await readLock(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
              lock,
            ),
          }
        : { offset: firstDifference(build.so, bytes), hash: await digest(bytes) }
      if (id === serial.current) update(data)
    } catch (e) {
      if (id === serial.current)
        update({ error: isLock ? 'Cannot read build lock. ' + message(e) : 'Cannot read program.' })
    }
  }
  return (
    <div className="rc-file">
      <label>
        {isLock ? 'Build lock (.json)' : 'Program (.so)'}
        <input
          type="file"
          accept={isLock ? '.json' : '.so,.bin'}
          ref={field}
          onChange={(ev) => void read(ev.target.files?.[0])}
        />
      </label>
      {result && (
        <>
          <button
            onClick={() => {
              if (field.current) field.current.value = ''
              void read()
            }}
          >
            Clear {kind}
          </button>
          <div role="status">
            {result.busy ? (
              'Reading…'
            ) : result.error ? (
              <span data-ok="false">{result.error}</span>
            ) : result.changes ? (
              result.changes.length ? (
                <DifferencesList rows={result.changes} />
              ) : (
                <span data-ok="true">Build lock matches</span>
              )
            ) : result.offset === null ? (
              <span data-ok="true">Byte-for-byte match</span>
            ) : (
              <span data-ok="false">First difference at byte {result.offset}</span>
            )}
          </div>
        </>
      )}
    </div>
  )
}

type Pair = { a: Build; b: Build; lock: BuildLock; at: string }
type History = { recorded?: Review; changes?: Differences; problem?: string }
type Live = { worker: 'local' | 'staging'; evidence?: Review; error?: string; busy?: boolean }
function Inspection({ pair, broken }: { pair: Pair; broken: boolean }) {
  const { a, b, lock } = pair
  const rehearse = useContext(OpenRehearsal)
  const [suite, choose] = useState<Suite | undefined>(() => suiteFor(a.name))
  const [history, setHistory] = useState<History>()
  const [live, setLive] = useState<Live>()
  const [local, useLocal] = useState(() => ['localhost', '127.0.0.1'].includes(location.hostname))
  const [code, setCode] = useState('')
  const job = useRef<AbortController | null>(null)
  const [baseline, setBaseline] = useState<FileCheck>()
  const [binary, setBinary] = useState<FileCheck>()
  useEffect(() => {
    const request = new AbortController()
    async function load() {
      const index = await catalog(request.signal)
      const key = refKey(a, broken)
      const item = Object.hasOwn(index, key) ? index[key] : undefined
      const match = item ? await compareReference(a, lock, suite, item) : {}
      if (!request.signal.aborted) setHistory(match)
    }
    load().catch((e) => {
      if (!request.signal.aborted) setHistory({ problem: message(e) })
    })
    return () => {
      request.abort()
      job.current?.abort()
      job.current = null
    }
  }, [a, broken, lock, suite])
  async function run() {
    if (!suite || job.current || (!local && !code.trim())) return
    const controller = new AbortController()
    job.current = controller
    const worker = local ? 'local' : 'staging'
    setLive({ worker, busy: true })
    setCode('')
    try {
      const { body, draft } = requestFor(a, suite)
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90000)])
      const received = await submitJob(
        local ? localWorker : staging,
        local ? '' : code,
        body,
        draft,
        'check',
        signal,
        a,
      )
      const evidence = await review(a, suite, received)
      signal.throwIfAborted()
      if (job.current === controller) setLive({ worker, evidence })
    } catch (e) {
      if (job.current === controller)
        setLive({ worker, error: controller.signal.aborted ? 'Live check cancelled.' : message(e) })
    } finally {
      if (job.current === controller) job.current = null
    }
  }
  const evidence = live ? live.evidence : history?.recorded
  const mismatch = !!(
    baseline?.error ||
    binary?.error ||
    baseline?.changes?.length ||
    binary?.offset != null
  )
  const pending = !!(baseline?.busy || binary?.busy || live?.busy || (!history && !live))
  const scope = live ? 'Live · ' + live.worker : evidence ? 'Recorded sample' : 'Build only'
  const status = pending
    ? 'Checking…'
    : mismatch
      ? 'Comparison failed'
      : live?.error
        ? 'Live check incomplete'
        : evidence
          ? evidence.passed
            ? live
              ? 'Live suite passed'
              : 'Sample passed'
            : live
              ? 'Live suite failed'
              : 'Sample failed'
          : 'Rebuild matched'
  const name = a.name.split('/').pop()!.replace(/\.rt$/, '')
  return (
    <>
      <div className="rc-build">
        <div className="rc-pair">
          <small>Build 01 · {a.ms.toFixed(1)} ms</small>
          <small>Build 02 · {b.ms.toFixed(1)} ms</small>
        </div>
        <div className="rc-detail">
          <strong>Identical builds</strong>
          <span>
            {a.so.length.toLocaleString('en-US')} bytes · Rattle {a.version}
          </span>
        </div>
        <code>SHA-256 · {a.hash}</code>
        <details>
          <summary>Compiler and {Object.keys(lock.identity.files).length} inputs</summary>
          <p>Compiler · {lock.identity.compilerHash}</p>
          <p>Inputs · {lock.identity.inputHash}</p>
          <div className="rc-scroll">
            {Object.entries(lock.identity.files).map(([path, hash]) => (
              <div key={path}>
                <b>{path}</b>
                <br />
                {hash}
              </div>
            ))}
          </div>
        </details>
        {history?.problem ? (
          <p className="rc-warning">Sample unavailable · {history.problem}</p>
        ) : history?.changes?.length ? (
          <details>
            <summary>
              Input or output differs from the bundled example · {history.changes.length}{' '}
              {history.changes.length === 1 ? 'change' : 'changes'}
            </summary>
            <DifferencesList rows={history.changes} />
          </details>
        ) : null}
      </div>
      <div className="rc-controls">
        <label>
          Test suite{' '}
          <select
            aria-label="Test suite"
            disabled={live?.busy}
            value={suite ?? ''}
            onChange={(ev) => {
              setLive(undefined)
              setHistory(undefined)
              choose((ev.target.value as Suite) || undefined)
            }}
          >
            <option value="">Build only</option>
            {suites.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        {suite && (
          <>
            <select
              aria-label="Check worker"
              value={local ? 'local' : 'staging'}
              disabled={live?.busy}
              onChange={(ev) => {
                useLocal(ev.target.value === 'local')
                setCode('')
              }}
            >
              <option value="local">Local lab</option>
              <option value="staging">Staging lab</option>
            </select>
            {!local && (
              <input
                type="password"
                aria-label="Private lab code"
                autoComplete="off"
                placeholder="Private lab code"
                value={code}
                disabled={live?.busy}
                onChange={(ev) => setCode(ev.target.value)}
              />
            )}
            {live?.busy ? (
              <button onClick={() => job.current?.abort()}>Cancel live check</button>
            ) : (
              <button className="rc-primary" onClick={run} disabled={!local && !code.trim()}>
                Run live suite ↗
              </button>
            )}
          </>
        )}
      </div>
      {suite && (
        <p className="note">
          A live run sends this executable, input digest and model to the selected lab. No wallet is
          involved.
        </p>
      )}
      <div
        className="rc-verdict"
        role="status"
        data-ok={pending ? undefined : !(live?.error || mismatch || (evidence && !evidence.passed))}
      >
        <strong>{status}</strong>
        <span>
          {scope}
          {evidence
            ? ' · ' + new Date(evidence.checked).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
            : ''}
        </span>
      </div>
      {live?.error && <p role="alert">{live.error}</p>}
      {evidence ? (
        <>
          <Evidence e={evidence} />
          <p className="note">
            {live ? 'Fresh lab results.' : 'Historical lab results for these exact inputs and bytes. '} Lean
            4 and AnTT prove the model. LiteSVM exercises specific transactions. These checks do not cover
            every execution.
          </p>
        </>
      ) : (
        !live &&
        history && (
          <p>
            Only the rebuild was checked.{' '}
            {suite
              ? 'Run the live suite for fresh transaction and proof results.'
              : 'Select a compatible suite to test transactions and proofs.'}
          </p>
        )
      )}
      <details className="rc-files">
        <summary>Compare local files · build lock or executable</summary>
        <p>
          Files stay on this device. Byte offsets start at zero. A lock identifies inputs and outputs
          without authenticating their author.
        </p>
        <div className="rc-columns">
          <FileCompare kind="lock" lock={lock} build={a} result={baseline} update={setBaseline} />
          <FileCompare kind="program" lock={lock} build={a} result={binary} update={setBinary} />
        </div>
      </details>
      <div className="rc-controls">
        {rehearse && (
          <button
            disabled={pending}
            onClick={() => rehearse({ artifact: { origin: 'compiler', lock, so: a.so.slice() }, suite })}
          >
            Use as candidate
          </button>
        )}
        <button onClick={() => download(name + '.build-lock', lock)}>Download build lock ↓</button>
        <button
          disabled={pending}
          onClick={() =>
            download(name + '.release', {
              format: 'mki.release-report/1',
              rebuiltAt: pair.at,
              lock,
              identicalBuilds: true,
              scope,
              status,
              suite,
              referenceChanges: history?.changes,
              baseline,
              binary,
              evidence,
              liveIncomplete: !!live?.error,
            })
          }
        >
          Download report ↓
        </button>
        <button onClick={() => save(name + '.so', a.so)}>Download executable ↓</button>
      </div>
      <p className="note">
        Exports include file paths and hashes. The report also includes test outcomes and observed values.
      </p>
    </>
  )
}

export function ReleasePanel({
  input: sourceInput,
  built,
  broken = false,
}: {
  input: BuildInput
  built?: Build
  broken?: boolean
}) {
  // Parents key this component by the example variant or input digest.
  // Freeze each build request across unrelated parent renders.
  const [input] = useState(sourceInput)
  const [pair, done] = useState<Pair>()
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [phase, tell] = useState('Starting…')
  const job = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    job.current = controller
    const { signal } = controller
    async function run() {
      done(undefined)
      tell('Compiling first copy…')
      const a = built ?? (await buildOne(input, signal))
      if (signal.aborted) return
      tell('Compiling independent copy…')
      const b = await buildOne(input, signal)
      const lock = await reproduce(a, b)
      if (!signal.aborted) done({ a, b, lock, at: new Date().toISOString() })
    }
    run().catch((e) => {
      if (!signal.aborted) fail(message(e))
    })
    return () => controller.abort()
  }, [built, input, attempt])
  return (
    <div className="rc">
      {error ? (
        <p role="alert">{error}</p>
      ) : pair ? (
        <Inspection pair={pair} broken={broken} />
      ) : (
        <div className="rc-controls">
          <span role="status">{phase}</span>
          <button
            onClick={() => {
              job.current?.abort()
              fail('Build cancelled.')
            }}
          >
            Cancel rebuild
          </button>
        </div>
      )}
      {error && (
        <button
          onClick={() => {
            fail('')
            retry((x) => x + 1)
          }}
        >
          Retry rebuild
        </button>
      )}
    </div>
  )
}

type BatchRow = { name: string; pass: boolean; note: string }
function Batch({ data }: { data: Files }) {
  const [rows, setRows] = useState<BatchRow[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const job = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      job.current?.abort()
      job.current = null
    },
    [],
  )
  const names = Object.keys(data.examples)
  async function all() {
    const c = new AbortController()
    job.current = c
    setRows([])
    setBusy(true)
    setError('')
    try {
      const index = await catalog(c.signal)
      for (const name of names) {
        try {
          const input = exampleInput(data, name)
          const a = await buildOne(input, c.signal)
          const lock = await reproduce(a, await buildOne(input, c.signal))
          const { changes, recorded } = await compareReference(a, lock, suiteFor(name), index[name])
          const pass = !changes.length && (!suiteFor(name) || recorded?.passed === true)
          c.signal.throwIfAborted()
          setRows((old) => [
            ...old,
            {
              name,
              pass,
              note: changes.length
                ? 'Reference changed'
                : recorded
                  ? recorded.passed
                    ? 'Recorded pass'
                    : 'Recorded fail'
                  : pass
                    ? 'Build only'
                    : 'Sample missing',
            },
          ])
        } catch (e) {
          c.signal.throwIfAborted()
          setRows((old) => [...old, { name, pass: false, note: message(e) }])
        }
      }
    } catch (e) {
      if (job.current === c) setError(c.signal.aborted ? 'Batch cancelled.' : message(e))
    } finally {
      if (job.current === c) {
        job.current = null
        setBusy(false)
      }
    }
  }
  return (
    <div className="rc-batch">
      <div className="rc-controls">
        {busy ? (
          <button onClick={() => job.current?.abort()}>Cancel batch</button>
        ) : (
          <button onClick={all}>Check all {names.length} examples</button>
        )}
        <span role="status">
          {error ||
            (busy
              ? rows.length + ' / ' + names.length + ' checked'
              : rows.length
                ? rows.filter((r) => r.pass).length + ' / ' + names.length + ' matched'
                : 'Rebuild twice and compare with bundled records.')}
        </span>
      </div>
      {!!rows.length && (
        <details open={!!rows.find((r) => !r.pass)}>
          <summary>Example results · offline</summary>
          {rows.map((r) => (
            <div className="rc-detail" key={r.name}>
              <span>{r.name}</span>
              <span data-ok={r.pass}>{r.note}</span>
            </div>
          ))}
        </details>
      )}
    </div>
  )
}
export default function ReleaseRoom({ data }: { data: Files }) {
  const [name, choose] = useState('rattler_counter.rt')
  const [broken, change] = useState(false)
  const input = exampleInput(data, name, broken)
  return (
    <section className="panel rc">
      <div className="rc-head">
        <div>
          <small>v1.1.0 / Release checks</small>
          <h2>Does the program match the proof?</h2>
          <p>
            Rebuild a bundled example twice, then inspect what LiteSVM observed. Your editor drafts stay
            untouched.
          </p>
        </div>
        <img src={asset('/frames/compile.webp')} alt="" />
      </div>
      <div className="rc-controls">
        <select
          aria-label="Release example"
          value={name}
          onChange={(ev) => {
            choose(ev.target.value)
            change(false)
          }}
        >
          {Object.keys(data.examples).map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
        {name === 'rattler_counter.rt' && (
          <>
            <button aria-pressed={!broken} onClick={() => change(false)}>
              Original counter
            </button>
            <button aria-pressed={broken} onClick={() => change(true)}>
              Always add 1
            </button>
            <code>{broken ? 'a.counter.count += 1;' : 'a.counter.count += amount;'}</code>
          </>
        )}
      </div>
      <ReleasePanel key={name + String(broken)} input={input} broken={broken} />
      <Batch data={data} />
    </section>
  )
}
