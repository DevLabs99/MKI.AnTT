import { asset } from './asset'
import { useEffect, useRef, useState } from 'react'
import './proof-studio.css'

type Mode = 'lean' | 'antt'
type Task = Mode | 'translate' | 'compile'
type Receipt = {
  ok: boolean
  task: Task
  sourceHash: string
  log: string
  elapsedMs: number
  binary?: string
  binaryHash?: string
  certificate?: string
  certificateHash?: string
}
type Checked = Receipt & { source: string }
type Claim = {
  key: string
  title: string
  symbol: string
  statement: string
  lean: Checked
  antt?: Checked
  bridge?: Receipt
}
type Registry = { versions: Record<string, string>; records: Claim[]; generated: string }
interface Model {
  creator: (total: bigint, bps: number, up: number) => bigint
  release_ok: (start: bigint, delay: bigint, now: bigint) => number
  budget_ok: (spent: bigint, fill: bigint, cap: bigint) => number
  deposit: (x: bigint, y: bigint, dx: bigint, dy: bigint) => number
  swap_output: (x: bigint, y: bigint, amount: bigint, bps: number) => bigint
}
const tasks: Record<Task, string> = {
  lean: 'Lean 4',
  antt: 'AnTT',
  translate: 'Lean → AnTT',
  compile: 'Lean → sBPF',
}
const bounds = (1n << 64n) - 1n
const from64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
async function digest(value: string | Uint8Array) {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (v) =>
    v.toString(16).padStart(2, '0'),
  ).join('')
}
function save(name: string, value: string | Uint8Array) {
  const url = URL.createObjectURL(
    new Blob([typeof value === 'string' ? value : new Uint8Array(value)], {
      type: 'application/octet-stream',
    }),
  )
  const el = document.createElement('a')
  el.href = url
  el.download = name
  el.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
function draft(id: string, base: string) {
  try {
    return localStorage.getItem(id) ?? base
  } catch {
    return base
  }
}
function remember(id: string, value: string) {
  try {
    localStorage.setItem(id, value)
  } catch {
    /* storage disabled */
  }
}
function useModel() {
  const [model, set] = useState<Model>()
  const [error, fail] = useState('')
  useEffect(() => {
    let active = true
    fetch(asset('/engine/models.wasm'))
      .then((r) => r.arrayBuffer())
      .then((bytes) => WebAssembly.instantiate(bytes, {}))
      .then((w) => {
        if (active) set(w.instance.exports as unknown as Model)
      })
      .catch(() => {
        if (active) fail('Arithmetic module unavailable. Reload to try again.')
      })
    return () => {
      active = false
    }
  }, [])
  return { model, error }
}
const trials: Record<string, [string, string][]> = {
  Fee: [
    ['Total fee', '101'],
    ['Creator bps', '5000'],
  ],
  Budget: [
    ['Spent', '660'],
    ['New fill', '350'],
    ['Limit', '1000'],
  ],
  Escrow: [
    ['Start slot', '1200'],
    ['Delay', '80'],
    ['Now', '1279'],
  ],
  Liquidity: [
    ['Reserve X', '2900'],
    ['Reserve Y', '550'],
    ['Add X', '200'],
    ['Add Y', '30'],
  ],
  Swap: [
    ['Reserve X', '10000'],
    ['Reserve Y', '25000'],
    ['Pay X', '1000'],
    ['Fee bps', '30'],
  ],
}
function runTrial(key: string, m: Model, values: string[]) {
  if (values.some((v) => !/^\d{1,20}$/.test(v) || BigInt(v) > bounds))
    return 'Use whole numbers from 0 to 2⁶⁴ − 1.'
  const [a, b, c, d] = values.map(BigInt)
  if (key === 'Fee') {
    if (b > 10000n) return 'Enter a share between 0 and 10,000 bps.'
    const floor = BigInt.asUintN(64, m.creator(a, Number(b), 0)),
      ceil = BigInt.asUintN(64, m.creator(a, Number(b), 1))
    return (
      'Floor   ' +
      floor +
      ' creator + ' +
      (a - floor) +
      ' treasury = ' +
      a +
      '\nCeil    ' +
      ceil +
      ' creator + ' +
      (a - ceil) +
      ' treasury = ' +
      a +
      (floor === ceil ? '\nSame payout.' : '\nBoth conserve. The recipient of one unit changes.')
    )
  }
  if (key === 'Budget')
    return (
      (m.budget_ok(a, b, c) ? 'Within limit' : 'Rejected') + ' · ' + (a + b) + ' total vs ' + c + ' limit'
    )
  if (key === 'Escrow')
    return (
      (m.release_ok(a, b, c) ? 'Released' : 'Locked') +
      ' · unlocks at ' +
      (a + b) +
      (a + b > bounds ? ' (outside u64)' : '')
    )
  if (key === 'Liquidity')
    return m.deposit(a, b, c, d) === 2
      ? 'Rejected · reserve overflow'
      : 'Product   ' + a * b + ' → ' + (a + c) * (b + d)
  if (d >= 10000n) return 'Fee must be less than 10,000 bps.'
  const y = BigInt.asUintN(64, m.swap_output(a, b, c, Number(d)))
  return y === bounds
    ? 'Rejected · check reserves or overflow'
    : 'Output   ' + y + ' Y\nProduct   ' + a * b + ' → ' + (a + c) * (b - y)
}
export function ModelTrial({ id }: { id: string }) {
  const fields = trials[id]
  const { model, error } = useModel()
  const [v, set] = useState(() => fields.map((f) => f[1]))
  return (
    <section className="p-lab">
      <b>Try inputs</b> <small>Rust · WebAssembly · one case</small>
      <div className="p-row">
        {fields.map(([label], i) => (
          <label key={label}>
            {label}
            <input
              inputMode="numeric"
              value={v[i]}
              maxLength={21}
              onChange={(e) => set(v.map((x, k) => (k === i ? e.target.value : x)))}
            />
          </label>
        ))}
      </div>
      <output>{error || (model ? runTrial(id, model, v) : 'Loading local module…')}</output>
      {id === 'Swap' && (
        <small>
          Fee retained in the pool. Net input and output round down. This calculation is separate from the
          deposit theorem.
        </small>
      )}
    </section>
  )
}

const api = 'http://127.0.0.1:41917/v1/'
async function localCall(task: string, token: string, body = '', symbol = '') {
  const resp = await fetch(api + task, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'X-MKI-Name': symbol,
      'Content-Type': 'text/plain;charset=UTF-8',
    },
    body,
    signal: AbortSignal.timeout(task === 'translate' ? 330000 : 460000),
  })
  const data = await resp.json()
  if (!resp.ok) throw new Error(data.error || 'Worker request failed')
  return data
}
function ReceiptView({ report, label }: { report: Receipt; label: string }) {
  const [downloadError, fail] = useState('')
  async function exportBinary() {
    try {
      const bytes = from64(report.binary ?? '')
      if (!report.binaryHash || (await digest(bytes)) !== report.binaryHash)
        throw new Error('Binary digest differs from the recorded value.')
      save('MKI-' + report.binaryHash.slice(0, 12) + '.so', bytes)
    } catch (e) {
      fail(String(e))
    }
  }
  async function exportCertificate() {
    try {
      const bytes = from64(report.certificate ?? '')
      if (!report.certificateHash || (await digest(bytes)) !== report.certificateHash)
        throw Error('Certificate hash mismatch')
      save('MKI-' + report.binaryHash?.slice(0, 12) + '.cert', bytes)
    } catch (e) {
      fail(String(e))
    }
  }
  return (
    <div className="p-result">
      <b>
        {tasks[report.task]} · {report.ok ? 'passed' : 'failed'}
      </b>
      <div>
        {label} · {report.elapsedMs.toLocaleString()} ms
      </div>
      {report.binary && (
        <div className="p-binary">
          <small>ELF · {from64(report.binary).length.toLocaleString()} bytes</small>
          <code>{report.binaryHash}</code>
          <button onClick={exportBinary}>Save .so ↓</button>{' '}
          {report.certificate && <button onClick={exportCertificate}>Save .cert ↓</button>}
          {downloadError}
        </div>
      )}
      <details open={!report.ok}>
        <summary>Checker output</summary>
        <pre>{report.log}</pre>
      </details>
    </div>
  )
}
function FilePane({
  item,
  mode,
  token,
  trusted,
}: {
  item: Claim
  mode: Mode
  token: string
  trusted: boolean
}) {
  const initial = item[mode]!
  const cacheKey = 'mki.proof.1.' + initial.sourceHash + '.' + mode
  const [src, setSrc] = useState(() => draft(cacheKey, initial.source))
  const [sum, setSum] = useState(''),
    [err, setError] = useState(''),
    [busy, setBusy] = useState('')
  const [run, setRun] = useState<Receipt>(),
    [sym, setSym] = useState(item.symbol)
  const [checked, setChecked] = useState(false)
  const request = useRef(0)
  const path = item.key + '.' + mode
  const changed = src !== initial.source
  const allow = !!token && (trusted || !changed)
  const match = !changed && !!sum && sum === initial.sourceHash && sym === item.symbol
  const program = initial.task === 'compile'
  useEffect(() => {
    let ok = true
    setSum('')
    digest(src)
      .then((d) => {
        if (ok) setSum(d)
      })
      .catch(() => {
        if (ok) setError('SHA-256 needs a secure browser context.')
      })
    return () => {
      ok = false
    }
  }, [src])
  function edit(s: string) {
    setSrc(s)
    remember(cacheKey, s)
    setRun(undefined)
    setChecked(false)
    setError('')
    request.current++
  }
  async function runTool(task: Task) {
    setError('')
    setRun(undefined)
    setBusy(tasks[task])
    const n = ++request.current
    try {
      const data = (await localCall(task, token, src, sym)) as Receipt
      if (data.task !== task || data.sourceHash !== (await digest(src)))
        throw new Error('Worker returned a result for different source.')
      if (request.current === n) setRun(data)
    } catch (e) {
      if (request.current === n) setError(String(e))
    } finally {
      setBusy('')
    }
  }
  return (
    <div className="p-columns">
      <section>
        <div className="p-strip">
          <b>
            {path} {changed ? ' •' : ''}
          </b>
          <span>
            <button
              onClick={() => {
                setSym(item.symbol)
                edit(initial.source)
              }}
              disabled={!!busy || (!changed && sym === item.symbol)}
            >
              Reset
            </button>
            <button onClick={() => save(path, src)}>Save file ↓</button>
          </span>
        </div>
        <textarea
          aria-label={tasks[mode] + ' proof source'}
          value={src}
          onChange={(e) => edit(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        {mode === 'lean' && (
          <label className="p-name">
            {program ? 'Entrypoint' : 'Theorem'}{' '}
            <input
              value={sym}
              onChange={(e) => {
                setSym(e.target.value)
                setRun(undefined)
                setChecked(false)
                request.current++
              }}
              disabled={!!busy}
            />
          </label>
        )}
        <div className="p-row">
          <button className="p-highlight" disabled={!sum || !!busy} onClick={() => setChecked(true)}>
            Check against record
          </button>
          {allow && (
            <button disabled={!!busy || !sum} onClick={() => runTool(initial.task)}>
              {program ? 'Compile sBPF' : 'Run ' + tasks[mode]}
            </button>
          )}
          {allow && mode === 'lean' && !program && (
            <button disabled={!!busy || !sum} onClick={() => runTool('translate')}>
              Translate & check
            </button>
          )}
        </div>
        {busy && <p role="status">Running {busy}…</p>}
        {err && <p role="alert">{err}</p>}
        {run && run.sourceHash === sum && <ReceiptView report={run} label="Local run" />}
        {!allow && (
          <small>
            {changed
              ? 'Your edits have no stored verdict. Run your own code with the local tools.'
              : 'Pair the local worker to rerun the check. The stored result covers only the exact source.'}
          </small>
        )}
        <div className="p-hash">
          Current source · SHA-256<code>{sum || '…'}</code>
        </div>
      </section>
      <section aria-live="polite">
        <b>{checked ? (match ? 'Exact source match' : 'No matching record') : 'Build record'}</b>
        {match && initial.ok ? (
          <>
            <ReceiptView report={initial} label="Recorded run" />
            {mode === 'lean' && item.bridge?.ok && item.bridge.sourceHash === sum && (
              <ReceiptView report={item.bridge} label="Recorded translation" />
            )}
          </>
        ) : (
          <p>
            {!sum
              ? 'Checking source identity…'
              : 'The source or symbol differs. Stored checks do not apply.'}
          </p>
        )}
        {match && (
          <button onClick={() => save(item.key + '-record.json', JSON.stringify(item, null, 2))}>
            Export record ↓
          </button>
        )}
        {item.antt && <ModelTrial id={item.key} />}
        <small>
          {program
            ? 'The compiler checked lowering and refinement and rechecked the emitted ELF. The .cert file belongs to this specific build. Source proofs cover the model and its hypotheses only.'
            : 'The AnTT file is a separate model. Translation rechecks the Lean terms in both AnTT kernels. Neither check proves equivalence to deployed bytecode.'}
        </small>
      </section>
    </div>
  )
}
export function ProofStudio() {
  const [data, load] = useState<Registry>(),
    [error, fail] = useState(''),
    [reload, retry] = useState(0)
  const [token, setToken] = useState(''),
    [pair, setPair] = useState(''),
    [status, setStatus] = useState(''),
    [trusted, setTrusted] = useState(false)
  const [id, select] = useState('Fee'),
    [mode, choose] = useState<Mode>('lean')
  useEffect(() => {
    let live = true
    fail('')
    fetch(asset('/proofs/index.json'))
      .then(async (r) => {
        if (!r.ok) throw Error(String(r.status))
        return r.json()
      })
      .then((d) => {
        if (live) load(d)
      })
      .catch(() => {
        if (live) fail('Unable to load the proof records.')
      })
    return () => {
      live = false
    }
  }, [reload])
  async function connect() {
    if (token) {
      setToken('')
      setPair('')
      setStatus('')
      setTrusted(false)
      return
    }
    try {
      const data = await localCall('health', pair.trim())
      if (!data.ok) throw Error('Invalid response')
      setToken(pair.trim())
      setPair('')
      setTrusted(!!data.trusted)
      setStatus(
        data.trusted
          ? 'Local developer mode. Run only code you wrote or reviewed.'
          : 'Connected · bundled files only',
      )
    } catch {
      setStatus('Check the pairing code, the allowed origin and whether the worker is running.')
    }
  }
  if (error)
    return (
      <div className="proof-room">
        {error} <button onClick={() => retry(reload + 1)}>Retry</button>
      </div>
    )
  if (!data) return <div className="proof-room">Loading evidence…</div>
  const item = data.records.find((x) => x.key === id) ?? data.records[0]
  const lang = item.antt ? mode : 'lean'
  return (
    <div className="proof-room">
      <div className="p-strip">
        <label>
          Example{' '}
          <select aria-label="Choose a proof" value={item.key} onChange={(e) => select(e.target.value)}>
            {data.records.map((x) => (
              <option key={x.key} value={x.key}>
                {x.title}
              </option>
            ))}
          </select>
        </label>
        <span>
          <button aria-pressed={lang === 'lean'} onClick={() => choose('lean')}>
            Lean 4
          </button>
          {item.antt && (
            <button aria-pressed={lang === 'antt'} onClick={() => choose('antt')}>
              AnTT
            </button>
          )}
        </span>
      </div>
      <p>{item.statement}</p>
      <FilePane item={item} key={item.key + lang} mode={lang} token={token} trusted={trusted} />
      {location.protocol === 'file:' ? (
        <p>Open the local development server to pair a worker. Stored records are available here.</p>
      ) : (
        <details>
          <summary>Local worker {token ? '· paired' : '· setup'}</summary>
          <p>
            The preview checks file identity against recorded results. Pair with the Java 21 worker to rerun
            the native tools on your machine. A changed file needs the local CLI or trusted local mode.
          </p>
          <p>
            <a href={asset('/mki-tools.zip')} download="mki-tools.zip">
              Download the tools kit ↓
            </a>{' '}
            and follow docs/native.md, then run
          </p>
          <pre>
            {'MKI_ORIGIN=' +
              (typeof window === 'undefined' ? 'http://127.0.0.1:5173' : window.location.origin) +
              ' scripts/mki serve'}
          </pre>
          <div className="p-row">
            {!token && (
              <input
                type="password"
                aria-label="Local pairing code"
                autoComplete="off"
                value={pair}
                onChange={(e) => setPair(e.target.value)}
                placeholder="Local pairing code"
              />
            )}
            <button onClick={connect} disabled={!pair.trim() && !token}>
              {token ? 'Disconnect' : 'Pair worker'}
            </button>
          </div>
          <p role="status">{status}</p>
          <small>
            Only the local address 127.0.0.1:41917 receives the code. Pairing lasts for this view. No wallet
            is needed.
          </small>
        </details>
      )}
      <details>
        <summary>Versions & assumptions</summary>
        <p>
          Lean {data.versions.lean} · Lean {data.versions.bridgeLean} for translation · AnTT{' '}
          {data.versions.antt.slice(0, 9)} · lean-svm {data.versions.leanSvm.slice(0, 9)}
        </p>
        <p>
          The translation checks terms under translated definitions. Review the axioms in each output. The
          compiler, model and runtime are separate trust boundaries. The Rust calculator uses u64 values and
          checks overflow. The mathematical examples use unbounded natural numbers.
        </p>
        <a href={asset('/proofs/index.json')} download="mki-proofs.json">
          Download registry with source and run logs ↓
        </a>
      </details>
    </div>
  )
}
export default ProofStudio
