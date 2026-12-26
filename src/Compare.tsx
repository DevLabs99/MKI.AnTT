import { useState } from 'react'
import { ModelTrial } from './ProofStudio'
import { compile, delta, type Build, type Files } from './program'
export default function Compare({ data }: { data: Files }) {
  const [amount, a] = useState('101'),
    [bps, b] = useState('5000')
  const [left, l] = useState('counter.rt'),
    [right, r] = useState('rattler_counter.rt')
  const [pair, put] = useState<Build[]>(),
    [message, say] = useState(''),
    [busy, start] = useState(false)
  const valid = /^\d{1,20}$/.test(amount) && /^\d{1,5}$/.test(bps) && BigInt(bps) <= 10000n
  const total = valid ? BigInt(amount) : 0n
  const part = valid ? total * BigInt(bps) : 0n,
    down = part / 10000n,
    up = (part + 9999n) / 10000n
  async function bench() {
    start(true)
    put(undefined)
    say('')
    try {
      put(await Promise.all([left, right].map((f) => compile(f, data.examples[f], data.lib))))
    } catch (e) {
      say(String(e))
    } finally {
      start(false)
    }
  }
  const options = Object.keys(data.examples).map((n) => <option key={n}>{n}</option>)
  return (
    <>
      <div className="halves">
        <section className="panel">
          <h2>Who gets the last unit?</h2>
          <p>Two fee splits conserve the total. They can pay different amounts to the same person.</p>
          <div className="row">
            <label>
              Total fee
              <input
                inputMode="numeric"
                value={amount}
                maxLength={20}
                onChange={(e) => a(e.target.value)}
              />
            </label>
            <label>
              Creator bps
              <input inputMode="numeric" value={bps} maxLength={5} onChange={(e) => b(e.target.value)} />
            </label>
          </div>
          {valid ? (
            <>
              <pre>
                {'                Creator  /  Treasury\nRound down      ' +
                  down +
                  '  /  ' +
                  (total - down) +
                  '\nRound up        ' +
                  up +
                  '  /  ' +
                  (total - up)}
              </pre>
              <p>{down === up ? 'Both policies agree here.' : 'One base unit changes hands.'}</p>
              <button
                disabled={bps === '0' || BigInt(bps) === 0n || BigInt(bps) === 10000n}
                onClick={() => a(String((total * BigInt(bps)) % 10000n === 0n ? total + 1n : 1n))}
              >
                Find a counterexample
              </button>
            </>
          ) : (
            <p>Use whole numbers and 0–10,000 bps.</p>
          )}
          <p>
            <a href="#prover">Open the fee conservation proof ↗</a>
            {valid && total <= 18446744073709551615n && (
              <>
                <br />
                <a href={'#compiler?view=fees&total=' + total + '&bps=' + BigInt(bps)}>
                  Rehearse this payout ↗
                </a>
              </>
            )}
          </p>
        </section>
        <section className="panel">
          <h2>Pool arithmetic</h2>
          <div className="proof-room">
            <ModelTrial id="Swap" />
          </div>
        </section>
      </div>
      <section className="panel">
        <h2>Build comparison</h2>
        <p>
          Compare two unedited examples with the same compiler. Time measures one compilation on this device
          and excludes worker startup.
        </p>
        <div className="row">
          <select
            aria-label="Left example"
            disabled={busy}
            value={left}
            onChange={(e) => {
              l(e.target.value)
              put(undefined)
            }}
          >
            {options}
          </select>
          <select
            aria-label="Right example"
            disabled={busy}
            value={right}
            onChange={(e) => {
              r(e.target.value)
              put(undefined)
            }}
          >
            {options}
          </select>
          <button disabled={busy} onClick={bench}>
            {busy ? 'Building…' : 'Benchmark'}
          </button>
        </div>
        {message && <p role="alert">{message}</p>}
        {pair && (
          <>
            {pair.map((x, i) => (
              <div className="entry" key={i}>
                <b>{x.name}</b>
                <span>
                  {x.so.length} bytes · {x.count} instructions · {x.ms.toFixed(2)} ms
                </span>
              </div>
            ))}
            <p>{delta(pair[0].so, pair[1].so)}. Different bytecode can still behave alike.</p>
          </>
        )}
      </section>
    </>
  )
}
