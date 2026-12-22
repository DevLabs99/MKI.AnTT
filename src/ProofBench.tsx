import { useEffect, useRef, useState } from 'react'
import { Activity, ArrowLeftRight, BadgeCheck, GitCompare, ListRestart, Sparkles } from 'lucide-react'
import { save } from './program'
import { parseClaim } from './models.mjs'
import { preset, proofDiff, suggest, type Change, type Draft, type Parsed } from './invariants'
import {
  compareVerdicts,
  decisions,
  limit,
  localWorker,
  maxBytes,
  readShelf,
  replay,
  seal,
  sourceModes,
  storeKey,
  storeShelf,
  unseal,
  verdict,
  type Envelope,
  type Identity,
  type Outcome,
} from './verification'
import { UpgradeWatch, WitnessLab } from './ProofWatch'
import './intelligence.css'

const tabs = [
  ['Dual Checker', ArrowLeftRight],
  ['Invariant Generator', Sparkles],
  ['Proof Diff', GitCompare],
  ['Proof Monitor', Activity],
  ['Regression Lab', ListRestart],
  ['Verification Passport', BadgeCheck],
] as const
const short = (s: string) => s.slice(0, 10)
const title = (e: Envelope) =>
  e.passport.draft.profile + ' · ' + short(e.digest) + ' · ' + verdict(e.passport.receipt)
type Props = {
  draft: Draft
  parsed?: Parsed
  record?: Outcome
  build: Identity | null
  apply: (d: Draft) => void
  stale: boolean
  worker: string
  code: string
  busy: string
  batch: (on: boolean) => void
}
type Row = { name: string; draft: Draft; note: string; alert?: boolean }
const suite = (['counter', 'escrow', 'vault', 'amm', 'multisig'] as const).map(preset)
function nativeName(m: string) {
  return m === 'lean' ? 'Lean 4' : 'AnTT'
}
const mark = (v: boolean | null | undefined) => (v == null ? 'Unchecked' : v ? 'Passed' : 'Failed')
const download = (row: Envelope) =>
  save(
    'MKI-' + row.passport.draft.profile + '-' + short(row.digest) + '.passport.json',
    JSON.stringify(row, null, 2),
  )

export default function ProofBench({
  draft,
  parsed,
  record,
  build,
  apply,
  stale,
  worker,
  code,
  busy,
  batch,
}: Props) {
  const [section, select] = useState(0)
  const [shelf, set] = useState<Envelope[]>([])
  const [loading, wait] = useState(true)
  const [chosen, pick] = useState<string | null>(null)
  const [file, inspect] = useState<Envelope>()
  const [error, warn] = useState('')
  const [storageError, flag] = useState(false)
  const [notice, say] = useState('')
  const [saving, freeze] = useState(false)
  const [rows, report] = useState<Row[]>([])
  const active = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  const abort = () => {
    if (active.current) {
      active.current.abort()
      active.current = null
      batch(false)
    }
  }
  useEffect(() => {
    mounted.current = true
    let sequence = 0
    function load() {
      const tag = ++sequence
      wait(true)
      Promise.resolve()
        .then(() => readShelf(localStorage))
        .then((saved) => {
          if (mounted.current && sequence === tag) {
            set(saved)
            flag(false)
          }
        })
        .catch(() => {
          if (mounted.current && sequence === tag) {
            set([])
            flag(true)
          }
        })
        .finally(() => {
          if (mounted.current && sequence === tag) wait(false)
        })
    }
    function sync(e: StorageEvent) {
      if (!e.key || e.key === storeKey) load()
    }
    load()
    window.addEventListener('storage', sync)
    return () => {
      mounted.current = false
      sequence++
      active.current?.abort()
      active.current = null
      window.removeEventListener('storage', sync)
    }
  }, [])
  const fingerprint = JSON.stringify([draft, build, worker])
  useEffect(() => {
    abort()
    report([])
    say('')
    warn('')
  }, [fingerprint, code])
  const selected =
    chosen === null
      ? shelf.find((x) => x.passport.draft.profile === draft.profile)
      : file && chosen === file.digest
        ? file
        : shelf.find((s) => s.digest === chosen)
  const base = selected?.passport
  const previous = base?.draft ?? preset(draft.profile)
  const changes: Change[] = parsed ? proofDiff(previous, draft) : []
  if (base && (base.build || build)) {
    for (const k of ['binary', 'inputs', 'compiler', 'version'] as const) {
      const a = base.build?.[k] ?? '',
        b = build?.[k] ?? ''
      if (a !== b) changes.push({ field: 'Build · ' + k, before: a, after: b })
    }
  }
  const current = record?.proof ? decisions(record.proof) : null
  const lock = !!busy || saving
  const canRun = !lock && (worker === localWorker || !!code.trim())
  const changed = !!base && changes.length > 0
  const status =
    busy === 'batch'
      ? 'Replaying…'
      : busy === 'simulate'
        ? 'Simulating…'
        : busy
          ? 'Checking…'
          : !parsed
            ? 'Invalid input'
            : current
              ? verdict(current)
              : stale
                ? 'Recheck needed'
                : 'Unchecked'
  function switchTo(n: number) {
    select(n)
    warn('')
    say('')
  }
  async function snapshot(persist: boolean) {
    if (!parsed || lock) return
    freeze(true)
    warn('')
    say('')
    try {
      const box = await seal(draft, build, record, worker === localWorker)
      if (!persist) {
        download(box)
        return
      }
      const list = await readShelf(localStorage)
      const next = [box, ...list]
      storeShelf(localStorage, next)
      set(next)
      pick(box.digest)
      say('Saved ' + short(box.digest) + ' as the comparison baseline.')
    } catch (e) {
      warn(String(e))
    } finally {
      freeze(false)
    }
  }
  async function remove(id: string) {
    try {
      const list = (await readShelf(localStorage)).filter((x) => x.digest !== id)
      storeShelf(localStorage, list)
      set(list)
      if (id === chosen) pick('')
      warn('')
      say('Removed the saved version.')
    } catch (e) {
      warn(String(e))
    }
  }
  async function open(f?: File) {
    if (!f) return
    warn('')
    say('')
    inspect(undefined)
    freeze(true)
    try {
      if (f.size > maxBytes) throw Error('Choose a passport under 24 KiB.')
      const box = await unseal(await f.text())
      inspect(box)
      pick(box.digest)
    } catch (e) {
      warn('Import rejected. ' + String(e))
    } finally {
      freeze(false)
    }
  }
  async function regress(saved: boolean) {
    if (!canRun || active.current) return
    const queue = saved
      ? shelf.map((x) => ({ name: short(x.digest), draft: x.passport.draft, expected: x.passport.receipt }))
      : suite.map((x) => ({ name: x.profile, draft: x, expected: { lean: true, antt: true } }))
    if (!queue.length) return
    const controller = new AbortController()
    active.current = controller
    batch(true)
    warn('')
    say('')
    const results: Row[] = queue.map((x) => ({ name: x.name, draft: x.draft, note: 'Queued' }))
    report([...results])
    try {
      for (const [i, x] of queue.entries()) {
        if (controller.signal.aborted) return
        results[i] = { ...results[i], note: 'Running…' }
        report([...results])
        try {
          const r = await replay(x.draft, worker, code, controller.signal)
          if (controller.signal.aborted) return
          const v = decisions(r.proof!)
          results[i] = { ...results[i], note: compareVerdicts(x.expected, v), alert: !v.lean || !v.antt }
        } catch (e) {
          if (controller.signal.aborted) return
          results[i] = { ...results[i], note: 'No verdict · ' + String(e), alert: true }
          for (let j = i + 1; j < results.length; j++) results[j] = { ...results[j], note: 'Skipped' }
          report([...results])
          break
        }
        report([...results])
      }
    } finally {
      if (active.current === controller) {
        active.current = null
        batch(false)
      }
    }
  }

  const baselinePicker = (
    <label>
      Compare with
      <select value={selected?.digest ?? ''} onChange={(e) => pick(e.target.value)}>
        <option value="">Original {draft.profile} model</option>
        {file && <option value={file.digest}>Imported · {title(file)}</option>}
        {shelf
          .filter((x) => x.digest !== file?.digest)
          .map((x) => (
            <option key={x.digest} value={x.digest}>
              {title(x)}
            </option>
          ))}
      </select>
    </label>
  )

  return (
    <aside className="intBench" aria-label="Verification tools">
      <div className="intBar">
        <div>
          <span className="intKicker">Proof monitor</span>
          <strong
            aria-live="polite"
            data-flag={
              current ? (current.lean && current.antt ? 'ok' : 'bad') : stale || !parsed ? 'warn' : 'idle'
            }
          >
            {status}
          </strong>
        </div>
        <button disabled={!parsed || lock || loading || storageError} onClick={() => snapshot(true)}>
          Save version
        </button>
      </div>
      {current && record?.vm && (
        <p className="intSample" data-alert={!record.pass}>
          Suite {mark(record.pass)} · VM {mark(record.vm.pass)} · Trace {mark(record.trace?.pass)}
        </p>
      )}
      {changed && (
        <button className="intDrift" onClick={() => switchTo(2)}>
          {changes.length} {changes.length === 1 ? 'change' : 'changes'} against {short(selected!.digest)} ·
          See diff
        </button>
      )}
      <div className="intGrid" role="group" aria-label="Proof tools">
        {tabs.map(([n, Icon], i) => (
          <button key={n} aria-pressed={section === i} onClick={() => switchTo(i)}>
            <Icon aria-hidden />
            {n}
          </button>
        ))}
      </div>
      {storageError && (
        <p role="alert">Saved versions are unavailable. You can still export individual passports.</p>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {busy === 'batch' && (
        <div className="row">
          <span>Replaying models…</span>
          <button
            onClick={() => {
              abort()
              report([])
              say('Replay cancelled.')
            }}
          >
            Cancel replay
          </button>
        </div>
      )}
      <div className="intBody">
        <h3>{tabs[section][0]}</h3>
        {section === 0 && (
          <>
            <p>
              Both checkers receive the same parsed claim. Inspect the generated files before running them.
            </p>
            <div className="intDuo">
              {sourceModes.map((mode) => {
                const run = record?.proof?.[mode]
                return (
                  <div key={mode} className="intCheck">
                    <span>{nativeName(mode)}</span>
                    <b data-flag={run ? (run.pass ? 'ok' : 'bad') : 'idle'}>
                      {run
                        ? mark(run.pass)
                        : busy && busy !== 'batch' && busy !== 'simulate'
                          ? 'Running…'
                          : 'Unchecked'}
                    </b>
                    <small>
                      {run ? run.elapsedMs + ' ms' : (parsed?.methods[mode] ?? 'Fix the claim')}
                    </small>
                  </div>
                )
              })}
            </div>
            {current && current.lean !== current.antt && (
              <p role="alert">
                The checkers disagree. Inspect the failing term and diagnostics. This model has no joint
                pass.
              </p>
            )}
            {parsed &&
              sourceModes.map((k) => (
                <details key={k}>
                  <summary>
                    {nativeName(k)} source {current ? 'and output' : ''}
                  </summary>
                  <pre>{parsed[k]}</pre>
                  {record?.proof && (
                    <>
                      <code>{record.proof[k].sourceHash}</code>
                      <pre>{record.proof[k].log || 'No diagnostics.'}</pre>
                    </>
                  )}
                </details>
              ))}
            <p>
              A passing proof covers the model under its premises. It does not certify deployed bytecode.
            </p>
          </>
        )}
        {section === 1 && (
          <>
            <p>
              These suggestions come from the sums and comparisons in your premises. Choosing one replaces
              the goal and resets both proof scripts.
            </p>
            {!parsed ? (
              <p>Fix the statement to generate suggestions.</p>
            ) : (
              suggest(parsed).map((x) => (
                <div className="intCandidate" key={x.claim}>
                  <div>
                    <b>{x.goal}</b>
                    <p>{x.reason}</p>
                  </div>
                  <button
                    aria-label={'Use ' + x.goal}
                    disabled={lock}
                    onClick={() => {
                      apply({ ...preset(draft.profile), claim: x.claim })
                      switchTo(2)
                    }}
                  >
                    Use goal
                  </button>
                </div>
              ))
            )}
            <p>Each suggestion needs a fresh check.</p>
          </>
        )}
        {section === 2 && (
          <>
            {baselinePicker}
            {!parsed ? (
              <p>Fix the current statement to compare it.</p>
            ) : !changes.length ? (
              <p>No differences in the compared inputs.</p>
            ) : (
              changes.map((c) => (
                <div key={c.field} className="intChange">
                  <small>{c.field}</small>
                  {c.before && <code>− {c.before}</code>}
                  {c.after && <code>+ {c.after}</code>}
                </div>
              ))
            )}
            {base?.receipt && (
              <p>
                Recorded baseline · {verdict(base.receipt)}.{' '}
                {current && compareVerdicts(base.receipt, current)}
              </p>
            )}
            {parsed && (
              <details>
                <summary>Compare generated files</summary>
                {sourceModes.map((m) => (
                  <div key={m}>
                    <p>{nativeName(m)} · baseline</p>
                    <pre>{parseClaim(previous.claim, previous.methods)[m]}</pre>
                    <p>Current</p>
                    <pre>{parsed[m]}</pre>
                  </div>
                ))}
              </details>
            )}
            <button
              disabled={lock || (!!build && previous.profile === 'custom')}
              onClick={() => apply(previous)}
            >
              Restore claim and methods
            </button>
            <p>Restoring a claim does not restore a binary or a verdict.</p>
          </>
        )}
        {section === 3 && (
          <>
            {baselinePicker}
            <p>
              {!base
                ? 'Save a version to track claim and build changes.'
                : !parsed
                  ? 'Invalid draft. Recheck required.'
                  : changed
                    ? 'Inputs changed. The recorded result no longer describes this draft.'
                    : 'Inputs match this version. Stored verdicts remain historical.'}
            </p>
            <p>
              {shelf.length} / {limit} saved in this browser. Versions contain your statement and proof
              methods.
            </p>
            {shelf.map((x) => (
              <div className="intHistory" key={x.digest}>
                <b>{title(x)}</b>
                <small>{new Date(x.passport.created).toLocaleString()}</small>
                <div className="row">
                  <button
                    onClick={() => {
                      pick(x.digest)
                      switchTo(2)
                    }}
                  >
                    Compare
                  </button>
                  <button onClick={() => download(x)}>Export</button>
                  <button disabled={lock} onClick={() => remove(x.digest)}>
                    Remove
                  </button>
                </div>
              </div>
            ))}
            <UpgradeWatch />
          </>
        )}
        {section === 4 && (
          <>
            {parsed ? (
              <WitnessLab key={fingerprint} parsed={parsed} />
            ) : (
              <p>Fix the current statement before sampling.</p>
            )}
            <h3>Replay model proofs</h3>
            <p>
              Run both native checkers sequentially for each selected model using the current worker. Saved
              versions send their claims and scripts. VM transactions are excluded.
            </p>
            <div className="row">
              <button disabled={!canRun} onClick={() => regress(false)}>
                Run 5 built-ins
              </button>
              <button disabled={!canRun || !shelf.length} onClick={() => regress(true)}>
                Replay saved ({shelf.length})
              </button>
            </div>
            {worker !== localWorker && !code.trim() && (
              <p>Enter the staging access code to run native checks.</p>
            )}
            <div aria-live="polite">
              {rows.map((r) => (
                <details key={r.name} className="intReplay" data-alert={r.alert}>
                  <summary>
                    {r.name} · {r.note}
                  </summary>
                  <pre>{r.draft.claim}</pre>
                  <button
                    disabled={lock || (!!build && r.draft.profile === 'custom')}
                    onClick={() => {
                      apply(r.draft)
                      switchTo(0)
                    }}
                  >
                    Load model
                  </button>
                </details>
              ))}
            </div>
          </>
        )}
        {section === 5 && (
          <>
            <p>
              Export the claim, scripts, source hashes, build identifiers and any checker verdicts. The file
              excludes credentials, logs and program bytes.
            </p>
            {record?.proof && (
              <details>
                <summary>Current receipt · {record.generatedAt.slice(0, 10)}</summary>
                <p>
                  {verdict(current)} · {worker === localWorker ? 'Local' : 'Staging'} · Unsigned
                </p>
                <p>Request SHA-256</p>
                <code>{record.requestHash}</code>
                {build && (
                  <>
                    <p>Program SHA-256</p>
                    <code>{build.binary}</code>
                  </>
                )}
              </details>
            )}
            <button disabled={lock || !parsed} onClick={() => snapshot(false)}>
              Export {current ? 'checked' : 'draft'} passport ↓
            </button>
            <label>
              Inspect a passport
              <input
                type="file"
                aria-label="Import passport"
                disabled={lock}
                accept=".json,application/json"
                onChange={(e) => {
                  void open(e.target.files?.[0])
                  e.target.value = ''
                }}
              />
            </label>
            {file && (
              <>
                <b>Checksum matched · unsigned record</b>
                <code>{file.digest}</code>
                <p>
                  {title(file)} · {new Date(file.passport.created).toLocaleString()}
                </p>
                <pre>{file.passport.draft.claim}</pre>
                {file.passport.receipt && (
                  <p>
                    Recorded Lean 4 · {mark(file.passport.receipt.lean)}
                    <br />
                    Recorded AnTT · {mark(file.passport.receipt.antt)}
                    <br />
                    VM · {mark(file.passport.receipt.vm)} · Trace · {mark(file.passport.receipt.trace)}
                  </p>
                )}
                <div className="row">
                  <button
                    onClick={() => {
                      pick(file.digest)
                      switchTo(2)
                    }}
                  >
                    Compare to draft
                  </button>
                  <button
                    disabled={lock || (!!build && file.passport.draft.profile === 'custom')}
                    onClick={() => {
                      apply(file.passport.draft)
                      switchTo(0)
                    }}
                  >
                    Load for recheck
                  </button>
                </div>
              </>
            )}
            <p>
              Checksums detect accidental changes. Anyone can create an unsigned record. Only a fresh check
              can set the current result.
            </p>
          </>
        )}
      </div>
    </aside>
  )
}
