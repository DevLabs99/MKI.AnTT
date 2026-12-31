import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronLeft, RefreshCw, ShieldCheck } from 'lucide-react'
import { mainnet, type Wallet } from './client.ts'
import { Address, amount } from './Deploy.tsx'
import { payer } from './mainnet.ts'
import { fee } from './deploy.ts'
import {
  upgradeBytes,
  upgradeReview,
  submitUpgrade,
  checkMember,
  steps,
  uploads,
  lastUpgrade,
  upfrontCap,
  netCap,
  type UpgradeReview,
} from './upgrade.ts'
import pins from './mainnet.json' with { type: 'json' }
import plan from './opening-plan.json' with { type: 'json' }
import build from './opening.json' with { type: 'json' }

function Cost({ title, n }: { title: string; n: number }) {
  return (
    <div className="ml-row">
      <span>{title}</span>
      <b>{amount(n)}</b>
    </div>
  )
}
export default function Upgrade() {
  const [review, set] = useState<UpgradeReview>()
  const [error, warn] = useState(''),
    [working, task] = useState(''),
    [sig, record] = useState('')
  const [wallet, connect] = useState<Wallet>(),
    [agreed, agree] = useState(false)
  const running = useRef(false)
  const run = async (title: string, action: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    warn('')
    task(title)
    agree(false)
    try {
      await action()
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Unable to verify the review. Check the last submission.')
    } finally {
      running.current = false
      task('')
    }
  }
  const load = async (slot = 0) => {
    set(undefined)
    const last = lastUpgrade()
    if (last) record(last.sig)
    const next = await upgradeReview(await upgradeBytes(), slot)
    if (next.complete || (next.executing && String(wallet?.publicKey) === payer)) {
      connect(undefined)
      void wallet?.disconnect?.().catch(() => {})
    }
    set(next)
  }
  const refresh = () => run('Checking finalized accounts', () => load())
  useEffect(() => {
    const title = document.title
    document.title = '[MKI.Launch] · Opening upgrade'
    void refresh()
    return () => {
      document.title = title
    }
  }, [])
  const r = review && !review.complete ? review : null
  const choose = (name: 'Solflare' | 'Phantom') =>
    run('Connecting ' + name, async () => {
      if (!r) return
      const w = window as typeof window & { phantom?: { solana?: Wallet }; solflare?: Wallet }
      const provider = name === 'Phantom' ? w.phantom?.solana : w.solflare
      if (!provider?.connect || !provider.signTransaction)
        throw Error('Open this page in ' + name + ' or install its wallet extension.')
      await provider.connect()
      checkMember(r, String(provider.publicKey))
      connect(provider)
    })
  const submit = () => {
    if (!wallet || !agreed || !r) return
    void run('Simulating before wallet review', async () => {
      const action = async () => {
        try {
          const slot = await submitUpgrade(
            r,
            wallet,
            (id) => {
              record(id)
              task('Waiting for finalization')
            },
            (change) =>
              window.confirm(
                [
                  'The wallet increased the fee for step ' + (r.index + 1) + '.',
                  'Network fee ' + amount(change.cost) + ' (was ' + amount(fee) + ')',
                  'This step ' + amount(change.debit),
                  'Upfront ' + amount(change.upfront) + ' of ' + amount(upfrontCap),
                  'After execution ' + amount(change.net) + ' of ' + amount(netCap),
                  'Submit this signed step on mainnet?',
                ].join('\n'),
              ),
          )
          task('Verifying finalized state')
          await load(slot)
        } catch (e) {
          set(undefined)
          throw e
        }
      }
      if (navigator.locks)
        await navigator.locks.request('mki-launch-' + pins.program, { ifAvailable: true }, async (lock) => {
          if (!lock) throw Error('Another tab is reviewing this upgrade.')
          await action()
        })
      else await action()
    })
  }
  const id = String(wallet?.publicKey)
  return (
    <div className="ml">
      <div className="ml-wrap ml-deploy">
        <header className="ml-head">
          <a className="ml-brand" href="#launch/mainnet">
            <ChevronLeft size={17} />
            <span>
              [MKI.<em>Launch</em>]
            </span>
          </a>
          <span className="ml-chip">Mainnet · real SOL</span>
          <div className="ml-wallet">
            {wallet ? (
              <>
                <span>
                  {id.slice(0, 5)}…{id.slice(-4)}
                </span>
                <button
                  disabled={!!working}
                  onClick={() => {
                    connect(undefined)
                    agree(false)
                    void wallet.disconnect?.().catch(() => {})
                  }}
                >
                  Disconnect
                </button>
              </>
            ) : (
              !review?.complete &&
              (['Phantom', 'Solflare'] as const).map((name) => (
                <button key={name} disabled={!r || !!working} onClick={() => choose(name)}>
                  {name}
                </button>
              ))
            )}
          </div>
        </header>
        <main>
          <section className="ml-hero">
            <img src="/frames/compare.webp" alt="" />
            <div>
              <span className="ml-kicker">Creator first buy · Guard v3</span>
              <h1>
                <em>30 SOL</em> opening
              </h1>
              <p>
                New launches use MKi mint addresses and a 30 SOL opening market cap. The optional first buy
                runs inside the launch transaction.
              </p>
            </div>
          </section>
          <div className="ml-strip">
            <span
              className={'ml-indicator ' + (review ? 'Verified' : working ? 'Checking' : 'Unavailable')}
            >
              {review?.complete
                ? 'Guard verified'
                : r?.executing
                  ? '1 of 2 approvals'
                  : r
                    ? 'Custody verified'
                    : working
                      ? 'Checking mainnet'
                      : 'Review paused'}
            </span>
            {review && <span>Slot {review.slot.toLocaleString('en-US')}</span>}
            <button disabled={!!working} onClick={refresh}>
              <RefreshCw size={15} /> Refresh
            </button>
          </div>
          <div className="ml-grid ml-record">
            <section className="ml-card" aria-live="polite">
              {review?.complete ? (
                <>
                  <h2>Upgrade verified</h2>
                  <p>Guard v3 and the 2-of-3 authority match at finalized slot {review.deployedSlot}.</p>
                  <a href="#launch/mainnet">Open the mainnet launchpad ↗</a>
                </>
              ) : r ? (
                <>
                  <div className="ml-title">
                    <h2>Guard upgrade</h2>
                    <span className="ml-tag">
                      Step {r.index + 1} of {steps}
                    </span>
                  </div>
                  <progress value={r.index} max={steps} aria-label="Finalized steps" />
                  <h3>{r.title}</h3>
                  <p>
                    {r.executing
                      ? 'A second member must approve and execute in one transaction. The temporary deposit returns to the MKI payer after the guard grows.'
                      : r.upload
                        ? 'The MKI payer uploads the binary in ' +
                          uploads +
                          ' steps. You can close this page and resume from the last finalized write.'
                        : 'Transfer the completed buffer to the vault, create Squads proposal 2 and vote for it. Only the vault can use the buffer after this step.'}
                  </p>
                  {r.executing ? (
                    pins.operators
                      .slice(1)
                      .map((op, i) => (
                        <Address key={op} title={'Eligible voter · ' + amount(r.balances[i + 1])} id={op} />
                      ))
                  ) : (
                    <Address title="Required signer" id={payer} />
                  )}
                  <Cost
                    title={r.executing ? 'Second signer fee' : 'This step including fee'}
                    n={r.quote.debit}
                  />
                  <Cost title="Fees already paid" n={r.paid} />
                  <Cost title="Total upfront estimate" n={r.quote.upfront} />
                  <Cost title="Expected back to payer" n={r.quote.refund} />
                  <Cost title="Net after execution" n={r.quote.net} />
                  <p>
                    Fees apply to failed transactions. A higher wallet fee requires an extra confirmation.
                    The deposit stays committed until execution.
                  </p>
                  {wallet ? (
                    <>
                      <label className="ml-accept">
                        <input
                          type="checkbox"
                          checked={agreed}
                          disabled={!!working}
                          onChange={(e) => agree(e.target.checked)}
                        />
                        I checked the wallet, upgrade and SOL amounts for this step.
                      </label>
                      <button className="ml-primary" disabled={!agreed || !!working} onClick={submit}>
                        Simulate &amp; review step {r.index + 1} in wallet <ArrowUpRight size={16} />
                      </button>
                    </>
                  ) : (
                    <p className="ml-caption">
                      Connect {r.executing ? 'one of the two eligible voters' : 'the existing MKI payer'}{' '}
                      above to review this step.
                    </p>
                  )}
                </>
              ) : (
                <h2>Upgrade review</h2>
              )}
              {working && <p className="ml-result">{working}…</p>}
              {error && (
                <p className="ml-error" role="alert">
                  {error} Refresh to check finalized state.
                </p>
              )}
              {sig && (
                <p>
                  <a href={mainnet.explorer(sig, true)} target="_blank" rel="noreferrer">
                    Check last submission ↗
                  </a>
                </p>
              )}
            </section>
            <section className="ml-card">
              <div className="ml-title">
                <h2>Upgrade limits</h2>
                <ShieldCheck size={22} />
              </div>
              <p>
                The guard permits up to 3% in creator rewards after Meteora’s share at each stage. The
                maximum trader fee is 3.75% per swap. Existing launches keep their terms.
              </p>
              <Cost title="Maximum upfront" n={upfrontCap} />
              <Cost title="Maximum net after execution" n={netCap} />
              <p>
                Both limits include the two wallets’ network fees. The first vote keeps the current guard
                live. The second vote upgrades the same program under the same vault.
              </p>
              <Address title="Program" id={pins.program} />
              <Address title="Refund recipient · MKI payer" id={payer} />
              <Address title="Upgrade vault · 2 of 3" id={pins.vault} />
              <details>
                <summary>Proposal and build</summary>
                <Address title="Squads multisig" id={pins.multisig} />
                <Address title="Vault transaction" id={plan.tx} />
                <Address title="Proposal" id={plan.proposal} />
                <Address title="Program data" id={pins.data} />
                <Address title="Upload buffer" id={plan.buffer} />
                <p>SHA-256 · {build.bytes.toLocaleString('en-US')} bytes</p>
                <code>{build.binary}</code>
                <a
                  href="https://github.com/DevLabs99/MKI.AnTT/tree/main/native/launch-opening"
                  target="_blank"
                  rel="noreferrer"
                >
                  Inspect the Rust source ↗
                </a>
              </details>
              <p>
                Existing pools keep their original terms. This release has no independent audit attached.
                Every transaction requires wallet approval.
              </p>
            </section>
          </div>
        </main>
        <footer>
          <a href="#launch/mainnet">MKI.Launch</a>
          <a href="#launch">Open devnet ↗</a>
        </footer>
      </div>
    </div>
  )
}
