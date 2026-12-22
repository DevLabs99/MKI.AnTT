import { useEffect, useState, useRef } from 'react'
import { models, parseClaim } from './models.mjs'
import { save, type Build } from './program'
import { asset } from './asset'
import './lab.css'

import ProofBench from './ProofBench'
import type { Draft, Profile } from './invariants'
import { identify, localWorker, submitJob, type Outcome } from './verification'
export const endpoint = 'https://mki-lab-staging.up.railway.app'
let access = '',
  preferCloud =
    typeof window !== 'undefined' && !['localhost', '127.0.0.1'].includes(window.location.hostname)
const profiles = Object.keys(models) as Profile[]
function example(name: string): Profile {
  return profiles.find((k) => name === 'rattler_' + k + '.rt') ?? 'custom'
}
const fixture = (path?: string) =>
  JSON.stringify(
    path === 'counter.rt'
      ? {
          accounts: [{ owner: 'program', data: '0000000000000000' }],
          instructions: [
            {
              keys: [{ index: 1, writable: true }],
              data: '',
              expect: 'success',
              after: { 1: '0100000000000000' },
            },
          ],
        }
      : { accounts: [], instructions: [{ keys: [], data: '', expect: 'success' }] },
    null,
    2,
  )
function to64(input: Uint8Array) {
  let text = ''
  for (let i = 0; i < input.length; i += 4096) text += String.fromCharCode(...input.subarray(i, i + 4096))
  return btoa(text)
}
function Stamp({ ok }: { ok: boolean }) {
  return <strong className={ok ? 'labYes' : 'labNo'}>{ok ? 'PASS' : 'FAIL'}</strong>
}
export default function Lab({ built, revision }: { built?: Build; revision?: string }) {
  const start = built ? example(built.name) : 'counter'
  const [profile, pick] = useState<Profile>(start)
  const [claim, edit] = useState(models[start].source)
  const [lean, editLean] = useState(''),
    [antt, editAnTT] = useState('')
  const [test, setTest] = useState(fixture(built?.name))
  const [busy, run] = useState(''),
    [error, say] = useState(''),
    [stale, mark] = useState(false)
  const [record, show] = useState<Outcome>(),
    [cloud, toggle] = useState(preferCloud)
  const [code, type] = useState(access)
  const pending = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => pending.current?.abort(), [])
  const [batching, batch] = useState(false)
  const url = cloud ? endpoint : localWorker
  const methods = { lean, antt }
  let preview: ReturnType<typeof parseClaim> | undefined,
    problem = ''
  try {
    preview = parseClaim(claim, methods)
  } catch (e) {
    problem = String(e)
  }
  function apply(value: Draft) {
    clear()
    pick(value.profile)
    edit(value.claim)
    editLean(value.methods.lean)
    editAnTT(value.methods.antt)
  }
  function clear() {
    batch(false)
    if (pending.current || record) mark(true)
    pending.current?.abort()
    pending.current = undefined
    show(undefined)
    say('')
    run('')
  }
  function select(k: Profile) {
    clear()
    pick(k)
    edit(models[k].source)
    editLean('')
    editAnTT('')
  }
  async function request(action: 'simulate' | 'check' | 'proof') {
    clear()
    const current = new AbortController()
    pending.current = current
    run(action)
    const deadline = setTimeout(() => current.abort(), 90000)
    try {
      const body = JSON.stringify({
        action,
        profile,
        ...(built
          ? {
              binary: to64(built.so),
              binaryHash: built.hash,
              manifestHash: built.manifest?.inputHash,
              ...(profile === 'custom' ? { fixture: JSON.parse(test) } : {}),
            }
          : {}),
        ...(action === 'simulate' ? {} : { claim, methods }),
      })
      const result = await submitJob(
        url,
        cloud ? code : '',
        body,
        { profile, claim, methods },
        action,
        current.signal,
        built,
      )
      if (pending.current === current) {
        show(result)
        mark(false)
        if (cloud) access = code.trim()
      }
    } catch (e) {
      if (pending.current === current)
        say(
          e instanceof TypeError
            ? 'Worker unreachable. Check the selected service and allowed origin.'
            : current.signal.aborted
              ? 'Job timed out.'
              : String(e),
        )
    } finally {
      clearTimeout(deadline)
      if (pending.current === current) {
        pending.current = undefined
        run('')
      }
    }
  }
  const report = record && {
    format: 'mki.report/1',
    ...record,
    worker: url,
    profile,
    ...(built
      ? {
          build: {
            ...built.manifest,
            version: built.version,
            bytes: built.so.length,
            sha256: built.hash,
            revision,
          },
          ...(profile === 'custom' ? { fixture: JSON.parse(test) } : {}),
        }
      : {}),
    evidence: {
      vmTested: record.vm?.pass ?? null,
      modelProved: record.proof?.pass ?? null,
      sampledTrace: record.trace?.pass ?? null,
      bytecodeRefinement: 'not established',
      deployment: 'not checked',
    },
  }
  return (
    <div className="lab">
      <div className={!built ? 'intSplit' : 'intStack'}>
        <div className="intInput">
          <div className="label">
            {built ? 'Transaction lab' : 'Model editor'}
            <span>06 / {built ? 'LiteSVM' : 'Lean 4 + AnTT'}</span>
          </div>
          <label>
            {built ? 'Test suite' : 'Start with a model'}
            <select
              aria-label="Test suite"
              value={profile}
              onChange={(e) => select(e.target.value as Profile)}
            >
              {profiles.map((k) => (
                <option key={k} value={k}>
                  {built && k === 'custom' ? 'Custom instructions' : models[k].title}
                </option>
              ))}
            </select>
          </label>
          {built && profile === 'custom' ? (
            <>
              <p>
                Simulate a signed instruction in a fresh VM. Index 0 is the funded payer. Additional
                accounts start at 1. Enter instruction data and expected account bytes in hexadecimal.
              </p>
              <textarea
                aria-label="Custom fixture"
                rows={9}
                spellCheck={false}
                value={test}
                onChange={(e) => {
                  clear()
                  setTest(e.target.value)
                }}
              />
              <details>
                <summary>Fixture example</summary>
                <pre>{fixture('counter.rt')}</pre>
                <p>
                  Each account has an owner of program or system. Each instruction uses keys with index,
                  writable and signer flags. Expect success or reject. The optional after map checks account
                  bytes.
                </p>
              </details>
            </>
          ) : (
            <>
              <label>
                Statement · natural numbers
                <textarea
                  aria-label="Model statement"
                  rows={4}
                  spellCheck={false}
                  value={claim}
                  onChange={(e) => {
                    clear()
                    edit(e.target.value)
                  }}
                />
              </label>
              <p>
                Write one premise per line, then <code className="inline">=&gt;</code> and a conclusion. Use
                +, = and &lt;=.{' '}
                {built ? 'All variables must match observed account values for a trace check.' : ''}
              </p>
              <details>
                <summary>Proof scripts &amp; exact source</summary>
                <p>
                  Only bounded arithmetic claims reach the native tools. Leave scripts empty for automatic
                  proofs. For unrestricted code, use the trusted local CLI.
                </p>
                <label>
                  Lean 4 script
                  <input
                    aria-label="Lean script"
                    maxLength={80}
                    placeholder="by omega"
                    value={lean}
                    onChange={(e) => {
                      clear()
                      editLean(e.target.value)
                    }}
                  />
                </label>
                <label>
                  AnTT proof term
                  <input
                    aria-label="AnTT proof term"
                    maxLength={80}
                    placeholder={preview?.methods.antt || 'omega'}
                    value={antt}
                    onChange={(e) => {
                      clear()
                      editAnTT(e.target.value)
                    }}
                  />
                </label>
                <p>
                  Premises are h0 through h3. Lean also accepts by rfl, by simp, by decide and by exact h0.
                  AnTT accepts an individual hypothesis or omega applied to the premises.
                </p>
                {preview && (
                  <>
                    <code>
                      {preview.variables.map((n: string, i: number) => 'v' + i + ' = ' + n).join(' · ')}
                    </code>
                    <pre>{preview.lean}</pre>
                    <pre>{preview.antt}</pre>
                  </>
                )}
              </details>
              {problem && <p role="alert">{problem}</p>}
            </>
          )}
          <div className="row labControls">
            <label>
              Worker
              <select
                aria-label="Worker location"
                value={cloud ? 'cloud' : 'local'}
                onChange={(e) => {
                  clear()
                  preferCloud = e.target.value === 'cloud'
                  toggle(preferCloud)
                }}
              >
                <option value="cloud">Railway · staging</option>
                <option value="local">Local · 41919</option>
              </select>
            </label>
            {cloud && (
              <label>
                Access code
                <input
                  type="password"
                  aria-label="Staging access code"
                  autoComplete="off"
                  value={code}
                  onChange={(e) => {
                    clear()
                    type(e.target.value)
                    access = ''
                  }}
                />
              </label>
            )}
          </div>
          {cloud ? (
            <p>
              The private worker receives{' '}
              {built
                ? 'the compiled binary, test inputs and selected statement'
                : 'your statement and proof terms'}{' '}
              only when you run a check. Use MKI_ACCESS_CODE from Railway. The code stays in this tab’s
              memory.
            </p>
          ) : (
            <details>
              <summary>Start the local worker</summary>
              <p>
                Load the native environment in the private checkout for proofs. Simulation can run without
                it.
              </p>
              <pre>npm run lab:prepare{'\n'}npm run lab</pre>
              {!built && (
                <>
                  <p>
                    For model proofs only, use the downloaded{' '}
                    <a href={asset('/mki-tools.zip')} download="mki-tools.zip">
                      tools kit
                    </a>{' '}
                    with Node 24, Lean 4 and AnTT. Open the workbench locally on port 5173.
                  </p>
                  <pre>source .tools/env{'\n'}node scripts/proof-worker.mjs</pre>
                </>
              )}
            </details>
          )}
          <div className="row labButtons">
            {built && (
              <button
                disabled={batching || !!busy || (cloud && !code.trim())}
                onClick={() => request('simulate')}
              >
                Simulate
              </button>
            )}
            {(!built || profile !== 'custom') && (
              <button
                className="action"
                disabled={batching || !!busy || !!problem || (cloud && !code.trim())}
                onClick={() => request(built ? 'check' : 'proof')}
              >
                {built ? 'Run suite' : 'Check both proofs'}
              </button>
            )}
            {busy && <button onClick={clear}>Cancel</button>}
          </div>
          {busy && (
            <p role="status">
              Running{' '}
              {busy === 'proof'
                ? 'both checkers'
                : busy === 'simulate'
                  ? 'the simulation'
                  : 'the VM and both checkers'}
              …
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          {stale && !busy && !error && (
            <p role="status">Inputs changed or run cancelled. Run the checks again.</p>
          )}
        </div>
        {(!built || profile !== 'custom') && (
          <ProofBench
            draft={{ profile, claim, methods }}
            parsed={preview}
            worker={url}
            record={record}
            build={identify(built)}
            apply={apply}
            stale={stale}
            code={cloud ? code : ''}
            busy={batching ? 'batch' : busy}
            batch={batch}
          />
        )}
      </div>
      {record && (
        <div className="labReport" aria-live="polite">
          <div className="row">
            <Stamp ok={record.pass} />
            <b>
              {record.vm
                ? record.vm.cases.length + (record.vm.cases.length === 1 ? ' transaction' : ' transactions')
                : 'Model only'}
            </b>
            <button
              onClick={() => save('MKI-' + profile + '-report.json', JSON.stringify(report, null, 2))}
            >
              Report JSON ↓
            </button>
          </div>
          {record.vm && (
            <>
              <p>
                LiteSVM · {record.vm.cases.reduce((s, c) => s + c.units, 0).toLocaleString('en-GB')} compute
                units across all test transactions
              </p>
              {record.vm.error && <p role="alert">{record.vm.error}</p>}
              {record.vm.cases.map((c, i) => (
                <details key={i}>
                  <summary>
                    <Stamp ok={c.pass} /> {c.label} · {c.units} CU
                  </summary>
                  <p>
                    Expected {c.expect}. Observed {c.observed}. {c.explanation} Simulated{' '}
                    {c.simulationUnits} CU.
                  </p>
                  <pre>{c.logs.join('\n')}</pre>
                </details>
              ))}
              {record.vm.checks.map((c, i) => (
                <div className="labCheck" key={i}>
                  <Stamp ok={c.pass} /> {c.label} · {String(c.actual)}
                  {!c.pass ? ' expected ' + c.expected : ''}
                </div>
              ))}
            </>
          )}
          {record.proof &&
            built &&
            [record.proof.lean, record.proof.antt].map((p) => (
              <details key={p.mode}>
                <summary>
                  <Stamp ok={p.pass} /> {p.mode === 'lean' ? 'Lean 4' : 'AnTT'} · {p.elapsedMs} ms
                </summary>
                <pre>{p.source}</pre>
                <code>{p.sourceHash}</code>
                <pre>{p.log}</pre>
              </details>
            ))}
          {record.trace && (
            <>
              <div className="labCheck">
                <Stamp ok={record.trace.pass} /> Observed values against the statement
              </div>
              <code>
                {Object.entries(record.vm?.values ?? {})
                  .map(([k, v]) => k + ' = ' + v)
                  .join(' · ')}
              </code>
              {record.trace.missing && <p>Missing values · {record.trace.missing.join(', ')}</p>}
              {record.trace.comparisons?.map((c, i) => (
                <div key={i}>
                  <Stamp ok={c.holds} /> {c.left} {c.op} {c.right}
                </div>
              ))}
            </>
          )}
          <p>{record.scope}</p>
        </div>
      )}
    </div>
  )
}
