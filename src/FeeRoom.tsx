import { useState } from 'react'
import { asset } from './asset'
import { save } from './program'
import { audit, example, expectedSplit, sample, type Policy, type Observation } from './payout'
import { proofs, replay } from './payout-record.json'
import './payout.css'

function initialPolicy() {
  const params = new URLSearchParams(location.hash.split('?')[1])
  return { ...sample, total: params.get('total') ?? sample.total, bps: params.get('bps') ?? sample.bps }
}
const titles = {
  conservation: 'Total conserved',
  floor: 'Creator rounded down',
  remainder: 'Treasury gets the balance',
  creator: 'Creator address',
  treasury: 'Treasury address',
}
const roles = ['Vault', 'Creator', 'Treasury', 'Other account']
const builds = ['baseline', 'candidate'] as const
const codes: Record<number, string> = {
  0: 'Accepted',
  5: 'Wrong authority',
  6: 'Total mismatch',
  7: 'Wrong recipient',
  9: 'Wrong rounding',
}

function Replay() {
  const [index, select] = useState(1)
  const row = replay.cases[index]
  const [total, c, t] = row.amounts
  const active = replay.candidate.steps[index]
  const old = replay.baseline.steps[index]
  const diff = active.cu - old.cu
  return (
    <section className="panel fee-replay">
      <small>02 / Recorded · {replay.engine}</small>
      <h2>Same vault, two builds</h2>
      <p>
        A 40-lamport payout seeded both runs. Each build then processed the same seven instructions in order
        at 5,000 bps. Pick a step to inspect its result. This recording stays fixed when you edit the split
        above.
      </p>
      <div className="fee-steps">
        <nav aria-label="Recorded payout steps">
          {replay.cases.map((item, i) => (
            <button key={item.label} aria-pressed={i === index} onClick={() => select(i)}>
              <span>0{i + 1}</span>
              {item.label}
            </button>
          ))}
        </nav>
        <div className="fee-trace">
          <small>
            Step {index + 1} / {replay.cases.length}
          </small>
          <h3>{row.label}</h3>
          <p>
            {total} lamports requested · {c} to{' '}
            {row.swap ? 'treasury' : row.redirect ? 'another account' : 'creator'} · {t} to{' '}
            {row.swap ? 'creator' : 'treasury'}
            {row.unauthorized ? ' · different signer' : ''}
          </p>
          <table>
            <thead>
              <tr>
                <th>Result</th>
                <th>Baseline</th>
                <th>Candidate</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Program</th>
                {[old, active].map((s, i) => (
                  <td key={i} className={s.code ? 'fee-warn' : 'fee-ok'}>
                    {codes[s.code]}
                  </td>
                ))}
              </tr>
              <tr>
                <th>Compute units</th>
                <td>{old.cu}</td>
                <td>
                  {active.cu} ({diff > 0 ? '+' : ''}
                  {diff})
                </td>
              </tr>
              {roles.map((role, i) => (
                <tr key={role}>
                  <th>{role}</th>
                  {builds.map((k) => {
                    const step = replay[k].steps[index]
                    const prev = index === 0 ? replay.seed : replay[k].steps[index - 1]
                    const delta = BigInt(step.balances[i]) - BigInt(prev.balances[i])
                    return (
                      <td key={k}>
                        {step.balances[i]}
                        <span>
                          {delta > 0 ? '+' : ''}
                          {String(delta)}
                        </span>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">
            Balances after this step, with each change in lamports. A separate payer covers transaction
            fees. Compute measures the payout program only.
          </p>
        </div>
      </div>
      <details>
        <summary>Inspect build hashes and starting balances</summary>
        <p>
          {replay.compiler} · Seed balances in table order · {replay.seed.balances.join(' / ')}
        </p>
        {builds.map((k) => (
          <p key={k}>
            {k} · {replay[k].bytes} bytes
            <br />
            ELF SHA-256 · {replay[k].binaryHash}
          </p>
        ))}
        <button onClick={() => save('mki-payout-replay.json', JSON.stringify(replay, null, 2))}>
          Save replay JSON
        </button>
      </details>
    </section>
  )
}

function ProofRecord() {
  return (
    <section className="panel">
      <small>03 / Off-chain proof record</small>
      <h2>What did the checkers prove?</h2>
      <p>
        The model gives the creator the unique whole-unit floor and the treasury the rest. Each distinct key
        receives its assigned amount. Every other key gets zero. The proofs use natural numbers and assume a
        rate of 0 to 10,000 bps for conservation.
      </p>
      <p>
        These recorded checks cover the model. They do not verify the compiled binary, wallet ownership or a
        live transaction. AnTT does not run on-chain in this release.
      </p>
      {proofs.map((p) => (
        <details key={p.mode}>
          <summary>
            {p.mode === 'lean' ? 'Lean' : 'AnTT'} {p.version} ·{' '}
            {p.exitCode === 0 ? 'Model accepted' : 'Check failed'}
          </summary>
          <p>
            {p.rejected
              ? 'The checker rejected a changed model that paid the treasury amount to the creator.'
              : 'No negative control recorded.'}
          </p>
          <p>Source SHA-256 · {p.sourceHash}</p>
          <pre>{p.source}</pre>
          <pre>{p.log}</pre>
          <button onClick={() => save('Payout.' + p.mode, p.source)}>Save source</button>
        </details>
      ))}
      <p>
        <a href={asset('/mki-tools.zip')} download="mki-tools.zip">
          Get the developer kit
        </a>{' '}
        · <a href="#compiler?view=rehearsal">Upgrade rehearsal</a>
      </p>
    </section>
  )
}

export default function FeeRoom() {
  const [policy, setPolicy] = useState<Policy>(initialPolicy)
  const [custom, setCustom] = useState<Observation>()
  let expected: ReturnType<typeof expectedSplit> | undefined,
    report: ReturnType<typeof audit> | undefined,
    error = ''
  try {
    expected = expectedSplit(policy)
    report = audit(policy, custom ?? example(policy))
  } catch (e) {
    error = (e as Error).message
  }
  const paid = custom ?? (expected && example(policy))
  function term(k: keyof Policy, label: string, numeric = false) {
    return (
      <label>
        {label}
        <input
          value={policy[k]}
          spellCheck={false}
          autoComplete="off"
          inputMode={numeric ? 'numeric' : 'text'}
          onChange={(e) => setPolicy({ ...policy, [k]: e.target.value })}
        />
      </label>
    )
  }
  function observed(k: keyof Observation, label: string, numeric = false) {
    return (
      <label>
        {label}
        <input
          disabled={!paid}
          value={paid?.[k] ?? ''}
          spellCheck={false}
          autoComplete="off"
          inputMode={numeric ? 'numeric' : 'text'}
          onChange={(e) => paid && setCustom({ ...paid, [k]: e.target.value })}
        />
      </label>
    )
  }
  return (
    <div className="fee-room">
      <section className="panel">
        <div className="fee-head">
          <div>
            <small>v0.9.0 / Fee rehearsal</small>
            <h2>Who gets the last lamport?</h2>
            <p>
              Check a two-way payout against a fixed rule. Round the creator’s share down and give the
              treasury every remaining lamport.
            </p>
          </div>
          <img src={asset('/frames/compare.webp')} alt="" />
        </div>
        <div className="fee-grid">
          <div>
            <small>01 / Expected split</small>
            <div className="fee-pair">
              {term('total', 'Total lamports', true)}
              {term('bps', 'Creator bps', true)}
            </div>
            {expected && (
              <div className="fee-ticket">
                <div>
                  <span>
                    Creator<strong>{expected.creatorPaid}</strong>
                  </span>
                  <span>
                    Treasury<strong>{expected.treasuryPaid}</strong>
                  </span>
                </div>
                <div className="fee-track" aria-hidden="true">
                  <i
                    style={{
                      width:
                        (policy.total === '0'
                          ? 0
                          : Number((BigInt(expected.creatorPaid) * 10000n) / BigInt(policy.total)) / 100) +
                        '%',
                    }}
                  />
                </div>
                {expected.remainder === '0' ? (
                  'Exact split. No fractional remainder.'
                ) : (
                  <>
                    Creator fraction · {expected.remainder}/10,000 of a lamport. Treasury receives the last
                    whole lamport.
                  </>
                )}
              </div>
            )}
            <div className="fee-keys">
              {term('creator', 'Expected creator')}
              {term('treasury', 'Expected treasury')}
            </div>
          </div>
          <div>
            <small>Observed payout / {custom ? 'Fixed values' : 'Follows policy'}</small>
            <div className="fee-pair">
              {observed('creatorPaid', 'Creator paid', true)}
              {observed('treasuryPaid', 'Treasury paid', true)}
            </div>
            <div className="fee-actions">
              <button
                disabled={!expected || expected.remainder === '0'}
                onClick={() => setCustom(example(policy, 'up'))}
              >
                Round up
              </button>
              <button disabled={!expected} onClick={() => setCustom(example(policy, 'swap'))}>
                Swap recipients
              </button>
              <button
                disabled={!expected || policy.total === '0'}
                onClick={() => setCustom(example(policy, 'short'))}
              >
                Drop 1
              </button>
              <button onClick={() => setCustom(undefined)}>Use expected</button>
            </div>
            <div className="fee-keys">
              {observed('creatorTo', 'Creator destination')}
              {observed('treasuryTo', 'Treasury destination')}
            </div>
            <p className="note">
              Edit a payout to hold it fixed as you change the policy. Use public addresses only. Inputs
              stay on this device.
            </p>
          </div>
        </div>
        <div aria-live="polite">
          {error && <p role="alert">{error}</p>}
          {report && (
            <div className="fee-verdict">
              <div>
                <strong className={report.pass ? 'fee-ok' : 'fee-warn'}>
                  {report.pass ? 'Split matches' : 'Split blocked'}
                </strong>
                <span>
                  {report.delta === '0'
                    ? 'All lamports accounted for'
                    : report.delta +
                      (['1', '-1'].includes(report.delta) ? ' lamport' : ' lamports') +
                      ' vs total'}
                </span>
              </div>
              <ul>
                {(Object.keys(titles) as (keyof typeof titles)[]).map((k) => (
                  <li key={k} className={report?.checks[k] ? 'fee-ok' : 'fee-warn'}>
                    {report?.checks[k] ? '✓' : '×'} {titles[k]}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div className="fee-actions">
          <button
            disabled={!report}
            onClick={() => save('mki-payout.json', JSON.stringify(report, null, 2))}
          >
            Export check JSON
          </button>
          <button
            onClick={() => {
              setPolicy(sample)
              setCustom(undefined)
            }}
          >
            Reset example
          </button>
        </div>
        <p className="note">This local check compares amounts and addresses. It sends no transaction.</p>
      </section>
      <Replay />
      <ProofRecord />
    </div>
  )
}
