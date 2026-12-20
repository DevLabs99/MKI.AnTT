import { useEffect, useState } from 'react'
import { Connection, PublicKey } from '@solana/web3.js'
import { read, write, save, type Build } from './program'
import {
  execute,
  inspect,
  review,
  reconcile,
  type Form,
  type Journal,
  type Mode,
  type Plan,
  type Wallet,
} from './deployment'
import './release.css'
const rpc = new Connection('https://api.devnet.solana.com', {
  commitment: 'confirmed',
  disableRetryOnRateLimit: true,
})
const modes: Record<Exclude<Mode, 'close'>, string> = {
  deploy: 'Deploy new',
  upgrade: 'Upgrade',
  invoke: 'Invoke',
  transfer: 'Transfer authority',
}
const link = (id: string, kind = 'address') =>
  'https://explorer.solana.com/' + kind + '/' + id + '?cluster=devnet'
const sol = (n: number) => (n / 1e9).toFixed(6)
type State = Awaited<ReturnType<typeof inspect>>
type Connected = { payer: string; wallet: Wallet; brand: string }
function stored(key: string): Journal[] {
  try {
    const rows = JSON.parse(read(key, '[]'))
    return Array.isArray(rows)
      ? rows.filter(
          (r) =>
            r &&
            typeof r.buffer === 'string' &&
            Array.isArray(r.txs) &&
            r.txs.length > 0 &&
            r.txs.every((x: { signature: string }) => typeof x?.signature === 'string'),
        )
      : []
  } catch {
    return []
  }
}
export default function Devnet({ result }: { result: Build }) {
  const [account, setAccount] = useState<Connected>(),
    [pending, busy] = useState(false),
    [msg, say] = useState(''),
    [plan, quote] = useState<Plan>(),
    [report, show] = useState<State>(),
    [receipt, setReceipt] = useState<Journal>(),
    [history, remember] = useState<Journal[]>([]),
    [confirm, type] = useState('')
  const [form, edit] = useState<Form>({
    mode: 'deploy',
    target: '',
    hex: '',
    accounts: '',
    recipient: '',
    extra: 1024,
  })
  const key = 'mki.upload.2.' + account?.payer + '.' + result.hash
  const id = plan?.journal
  const challenge =
    id?.mode === 'transfer'
      ? id.recipient
      : id?.mode === 'close'
        ? id.buffer
        : id?.mode === 'upgrade'
          ? id.target
          : ''
  const incomplete = history.filter(
    (j) =>
      j.buffer &&
      j.txs[0]?.state !== 'failed' &&
      !j.txs.some((x) => ['deploy', 'upgrade', 'close'].includes(x.step) && x.state === 'confirmed'),
  )
  useEffect(() => {
    remember(account ? stored(key) : [])
    quote(undefined)
    show(undefined)
    setReceipt(undefined)
  }, [key, account])
  function change(patch: Partial<Form>) {
    edit({ ...form, ...patch })
    quote(undefined)
    say('')
    type('')
    show(undefined)
    setReceipt(undefined)
  }
  async function act(fn: () => Promise<void>) {
    busy(true)
    say('')
    try {
      await fn()
    } catch (e) {
      say(e instanceof Error ? e.message : String(e))
    } finally {
      busy(false)
    }
  }
  async function connect(brand: 'Phantom' | 'Solflare') {
    const h = window as typeof window & { phantom?: { solana?: Wallet }; solflare?: Wallet }
    const wallet = brand === 'Phantom' ? h.phantom?.solana : h.solflare
    if (!wallet?.connect || (!wallet.signAllTransactions && !wallet.signTransaction))
      throw Error('Open in a browser with ' + brand + ' installed and enabled for this site.')
    await wallet.connect()
    if (!wallet.publicKey) throw Error('No wallet selected.')
    setAccount({ brand, wallet, payer: wallet.publicKey.toBase58() })
  }
  async function prepare(resume?: Journal, close = false) {
    if (!account) return
    if (account.wallet.publicKey?.toBase58() !== account.payer)
      throw Error('Wallet changed. Reconnect and review again.')
    for (const old of stored(key)) {
      if (!old.txs.some((tx) => tx.state === 'pending')) continue
      const refreshed = structuredClone(old)
      await reconcile(rpc, refreshed)
      journal(refreshed)
      const final = refreshed.txs.at(-1)
      if (
        final?.state === 'confirmed' &&
        ['deploy', 'upgrade', 'close', 'invoke', 'transfer'].includes(final.step)
      ) {
        if (final.step !== 'close') {
          await check(old.target)
          setReceipt(refreshed)
        }
        say('Previous transaction confirmed. Review the receipt before starting a new operation.')
        return
      }
    }
    const next = resume
      ? {
          ...form,
          mode: close ? ('close' as const) : (resume.uploadMode ?? resume.mode),
          target: resume.target,
        }
      : form
    change(next)
    say('Reading devnet accounts and estimated rent…')
    const p = await review(
      rpc,
      new PublicKey(account.payer),
      result,
      next,
      resume ? structuredClone(resume) : undefined,
    )
    quote(p)
    say(
      resume && p.program ? 'Your buffer is reusable. Review the new program address before signing.' : '',
    )
  }
  function journal(j: Journal) {
    const copy = structuredClone(j)
    const rows = [
      copy,
      ...stored(key).filter((r) =>
        j.buffer ? r.buffer !== j.buffer : r.txs[0].signature !== j.txs[0].signature,
      ),
    ]
    const kept = rows.filter(
      (r, i) =>
        i < 12 ||
        (r.buffer &&
          !r.txs.some((x) => ['deploy', 'upgrade', 'close'].includes(x.step) && x.state === 'confirmed')),
    )
    if (!write(key, JSON.stringify(kept)))
      throw Error('Local recovery storage is unavailable. Enable it before sending.')
    setReceipt(copy)
    remember(kept)
  }
  async function submit() {
    if (!account || !plan || confirm !== challenge) return
    quote(undefined)
    type('')
    try {
      const out = await execute(rpc, account.wallet, result, plan, journal, say)
      if (out.verified) {
        show(out.verified)
        edit({ ...form, mode: 'invoke', target: out.verified.program })
        say('Confirmed on devnet. Account bytes and authority checked.')
      } else {
        edit({ ...form, mode: 'deploy' })
        say('Buffer closed. Rent returned to your wallet.')
      }
    } catch (e) {
      if (plan.journal.txs.length) setReceipt(structuredClone(plan.journal))
      throw e
    }
  }
  async function sync(original: Journal) {
    const j = structuredClone(original)
    await reconcile(rpc, j)
    journal(j)
    say('Signature status updated. Check the history before retrying.')
  }
  async function check(target: string) {
    change({ target, mode: 'invoke' })
    say('Checking the executable and ProgramData…')
    const state = await inspect(rpc, target, result)
    show(state)
    say(state.matches ? 'Byte match at the observed slot.' : 'Build differs from the deployed program.')
  }
  return (
    <section className="flight">
      <div className="row bar">
        <h2>Devnet deployment</h2>
        <span className="signal">TEST SOL ONLY</span>
      </div>
      <p>
        Set your wallet to devnet. Signing happens in the wallet. Recovery stores public addresses, build
        hashes and signatures in this browser.
      </p>
      <fieldset disabled={pending}>
        {!account ? (
          <div className="row">
            {(['Phantom', 'Solflare'] as const).map((w) => (
              <button key={w} onClick={() => act(() => connect(w))}>
                Connect {w}
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="entry">
              <code>
                {account.brand} · {account.payer}
              </code>
              <button
                onClick={() => {
                  change({ mode: 'deploy' })
                  setAccount(undefined)
                }}
              >
                Switch wallet
              </button>
            </div>
            <div className="row tabs">
              {Object.entries(modes).map(([k, label]) => (
                <button key={k} aria-pressed={form.mode === k} onClick={() => change({ mode: k as Mode })}>
                  {label}
                </button>
              ))}
            </div>
            {!plan && form.mode !== 'close' && (
              <div className="controls05">
                {form.mode === 'deploy' ? (
                  <label>
                    Extra bytes reserved for upgrades
                    <input
                      type="number"
                      min={0}
                      max={1048576 - result.so.length}
                      value={form.extra}
                      onChange={(e) => change({ extra: Number(e.target.value) })}
                    />
                  </label>
                ) : (
                  <label>
                    Program ID
                    <input
                      value={form.target}
                      maxLength={44}
                      spellCheck={false}
                      onChange={(e) => change({ target: e.target.value.trim() })}
                    />
                  </label>
                )}
                {form.mode === 'transfer' && (
                  <>
                    <label>
                      New authority wallet
                      <input
                        value={form.recipient}
                        maxLength={44}
                        onChange={(e) => change({ recipient: e.target.value.trim() })}
                      />
                    </label>
                    <p>
                      This hands control to the new wallet immediately. Check that you control it. The old
                      wallet cannot undo this transfer.
                    </p>
                  </>
                )}
                {form.mode === 'invoke' && (
                  <>
                    <label>
                      Instruction data · hex, empty for hello.rt
                      <input
                        maxLength={2000}
                        value={form.hex}
                        onChange={(e) => change({ hex: e.target.value })}
                      />
                    </label>
                    <label>
                      Accounts in instruction order
                      <textarea
                        rows={3}
                        placeholder="payer ws"
                        maxLength={1200}
                        value={form.accounts}
                        onChange={(e) => change({ accounts: e.target.value })}
                      />
                    </label>
                    <small>
                      One address per line followed by r (read), w (write) or ws (writable signer). Use
                      payer ws for your wallet. Programs can move funds from signer accounts.
                    </small>
                  </>
                )}
                <div className="row">
                  <button onClick={() => act(() => prepare())}>Review transaction</button>
                  {form.target && form.mode !== 'deploy' && (
                    <button onClick={() => act(() => check(form.target))}>Check bytes</button>
                  )}
                </div>
              </div>
            )}
            {plan && id && (
              <div className="quote05">
                <h3>{id.mode === 'close' ? 'Return buffer rent' : modes[id.mode]}</h3>
                <p>
                  Program · {id.target}
                  <br />
                  Build SHA-256 · {result.hash}
                </p>
                {id.buffer && (
                  <p>
                    Buffer · {id.buffer}
                    <br />
                    Capacity · {id.capacity} bytes
                  </p>
                )}
                {id.recipient && <p>Control passes to {id.recipient}</p>}
                {plan.invocation && (
                  <pre>
                    Data · {plan.invocation.data.toString('hex') || 'empty'}
                    {'\n'}
                    {form.accounts || 'No accounts'}
                  </pre>
                )}
                <p>
                  {plan.count} transactions · estimated maximum {sol(plan.cost)} devnet SOL including base
                  fees. Wallet balance {sol(plan.balance)} SOL.{' '}
                  {id.mode === 'deploy' ? 'The estimate includes temporary buffer rent.' : ''}
                </p>
                {challenge && (
                  <label>
                    Confirm the{' '}
                    {id.mode === 'close' ? 'buffer' : id.mode === 'transfer' ? 'new wallet' : 'program'}{' '}
                    address
                    <input
                      autoComplete="off"
                      value={confirm}
                      onChange={(e) => type(e.target.value.trim())}
                    />
                  </label>
                )}
                {plan.balance < plan.cost && (
                  <p>Insufficient test SOL. Fund this devnet wallet before continuing.</p>
                )}
                <div className="row">
                  <button
                    disabled={plan.balance < plan.cost || challenge !== confirm}
                    onClick={() => act(submit)}
                  >
                    Review in wallet
                  </button>
                  <button onClick={() => change({ mode: id.mode === 'close' ? 'deploy' : form.mode })}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </fieldset>
      {msg && (
        <p role="status" className="result05">
          {msg}
        </p>
      )}
      {report && (
        <div className="quote05">
          <b>
            {report.matches ? 'Byte match' : 'Build mismatch'} · slot {report.observedSlot}
          </b>
          <p>
            <a href={link(report.program)} target="_blank" rel="noreferrer">
              {report.program} ↗
            </a>
          </p>
          <p>
            Authority · {report.authority || 'Immutable'}
            <br />
            Last deployment · slot {report.deployedSlot} · {report.capacity} bytes
          </p>
        </div>
      )}
      {(receipt || report) && (
        <button
          onClick={() =>
            save(
              'devnet-receipt.json',
              JSON.stringify(
                { cluster: 'devnet', file: result.name, manifest: result.manifest, receipt, report },
                null,
                2,
              ),
            )
          }
        >
          Export receipt
        </button>
      )}
      {account && !!incomplete.length && (
        <>
          <h3>Interrupted uploads</h3>
          <p>
            Wait for pending signatures before retrying. Resume checks uploaded bytes and uses a fresh
            address for a new program. Closing discards the buffer.
          </p>
          {incomplete.map((j) => (
            <div key={j.buffer} className="entry">
              <code>{j.buffer}</code>
              <div className="row">
                <button disabled={pending} onClick={() => act(() => prepare(j))}>
                  Resume upload
                </button>
                <button disabled={pending} onClick={() => act(() => prepare(j, true))}>
                  Close buffer
                </button>
              </div>
            </div>
          ))}
        </>
      )}
      {!!history.length && (
        <details>
          <summary>Transaction history · this wallet and build</summary>
          {history.map((j) => (
            <div className="quote05" key={j.txs[0]?.signature}>
              <p>{j.target}</p>
              <div className="row">
                <button disabled={pending} onClick={() => act(() => check(j.target))}>
                  Recheck program
                </button>
                {j.txs.some((t) => t.state === 'pending') && (
                  <button disabled={pending} onClick={() => act(() => sync(j))}>
                    Refresh signatures
                  </button>
                )}
              </div>
              {j.txs.map((tx) => (
                <a
                  className="entry"
                  key={tx.signature}
                  href={link(tx.signature, 'tx')}
                  target="_blank"
                  rel="noreferrer"
                >
                  {tx.step} · {tx.state} · {tx.signature.slice(0, 16)} ↗
                </a>
              ))}
            </div>
          ))}
        </details>
      )}
    </section>
  )
}
