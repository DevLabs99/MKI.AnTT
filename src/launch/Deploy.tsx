import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronLeft, RefreshCw, ShieldCheck } from 'lucide-react'
import { mainnet, type Wallet } from './client.ts'
import {
  deploymentReview,
  releaseBytes,
  submitStep,
  totalSteps,
  cap,
  fee,
  pending,
  type DeploymentReview,
} from './deploy.ts'
import { payer } from './mainnet.ts'
import { sol } from './policy.ts'
import pins from './mainnet.json' with { type: 'json' }
import original from './build.json' with { type: 'json' }
import opening from './opening.json' with { type: 'json' }
import graduation from './graduation.json' with { type: 'json' }

export const amount = (n: number) => sol(BigInt(n)) + ' SOL'
export function Address({ title, id }: { title: string; id: string }) {
  return (
    <div className="ml-id">
      <span>{title}</span>
      <a href={mainnet.explorer(id)} target="_blank" rel="noreferrer">
        {id}
      </a>
    </div>
  )
}
export default function Deploy() {
  const [review, set] = useState<DeploymentReview>()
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
      warn(e instanceof Error ? e.message : 'Request failed. Verify the last signature before retrying.')
    } finally {
      running.current = false
      task('')
    }
  }
  const load = async (slot = 0) => {
    set(undefined)
    const last = pending()
    if (last) record(last.sig)
    set(await deploymentReview(await releaseBytes(), slot))
  }
  const refresh = () => run('Checking finalized mainnet accounts', () => load())
  useEffect(() => {
    const title = document.title
    document.title = '[MKI.Launch] · Mainnet deployment'
    void refresh()
    return () => {
      document.title = title
    }
  }, [])
  const choose = (name: 'Phantom' | 'Solflare') =>
    run('Connecting ' + name, async () => {
      const w = window as typeof window & { phantom?: { solana?: Wallet }; solflare?: Wallet }
      const provider = name === 'Phantom' ? w.phantom?.solana : w.solflare
      if (!provider?.connect || !provider.signTransaction)
        throw Error('Open this page in ' + name + ' or install its wallet extension.')
      await provider.connect()
      if (String(provider.publicKey) !== payer)
        throw Error('Wrong wallet. Select the MKI payer ' + payer + ' in ' + name + ' and reconnect.')
      connect(provider)
    })
  const submit = () => {
    if (!wallet || !review || review.complete || !agreed) return
    void run('Simulating the reviewed step', async () => {
      const action = async () => {
        try {
          const slot = await submitStep(
            review,
            wallet,
            (s) => {
              record(s)
              task('Waiting for finalization')
            },
            ({ cost, debit, total, floor }) =>
              window.confirm(
                [
                  'Your wallet increased the fee for step ' + (review.step.index + 1) + '.',
                  'Network fee ' + amount(cost) + ' (was ' + amount(fee) + ')',
                  'This step ' + amount(debit),
                  'Updated deployment estimate ' + amount(total),
                  'Hard cap ' + amount(cap),
                  ...(floor ? ['Protected payer balance ' + amount(floor)] : []),
                  'Submit this signed step on mainnet?',
                ].join('\n'),
              ),
          )
          task('Checking finalized program state')
          await load(slot)
        } catch (e) {
          set(undefined)
          if (String(wallet.publicKey) !== payer) connect(undefined)
          throw e
        }
      }
      if (navigator.locks)
        await navigator.locks.request('mki-launch-' + pins.program, { ifAvailable: true }, async (lock) => {
          if (!lock) throw Error('Another tab is reviewing this deployment.')
          await action()
        })
      else await action()
    })
  }
  const build =
    review?.complete && review.generation === 3
      ? opening
      : review?.complete && review.generation === 2
        ? graduation
        : original
  const step = review && !review.complete ? review.step : undefined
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
                <span>AWirv…1fqe</span>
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
              (['Phantom', 'Solflare'] as const).map((n) => (
                <button key={n} disabled={!!working} onClick={() => choose(n)}>
                  {n}
                </button>
              ))
            )}
          </div>
        </header>
        <main>
          <section className="ml-hero">
            <img src="/frames/compare.webp" alt="" />
            <div>
              <span className="ml-kicker">Operator review · Solana</span>
              <h1>
                Launch <em>guard</em>
              </h1>
              <p>Deploy the token creation checks and assign future upgrades to the MKI 2-of-3 vault.</p>
            </div>
          </section>
          <div className="ml-strip">
            <span
              className={'ml-indicator ' + (review ? 'Verified' : working ? 'Checking' : 'Unavailable')}
            >
              {review?.complete
                ? 'Guard verified'
                : review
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
                  <h2>Deployment verified</h2>
                  <p>Program bytes and Squads authority match at finalized slot {review.deployedSlot}.</p>
                  {review.generation === 1 && (
                    <p>
                      <a href="#launch/mainnet/upgrade">Review 100–500 SOL upgrade ↗</a>
                    </p>
                  )}
                  <a href="#launch/mainnet">
                    Open the mainnet launchpad <ArrowUpRight size={16} />
                  </a>
                </>
              ) : review && step ? (
                <>
                  <div className="ml-title">
                    <h2>Deployment</h2>
                    <span className="ml-tag">
                      Step {step.index + 1} of {totalSteps}
                    </span>
                  </div>
                  <progress value={step.index} max={totalSteps} aria-label="Finalized steps" />
                  <h3>{step.title}</h3>
                  <p>
                    {step.index === 0
                      ? 'Fund the temporary account that holds the reviewed program bytes. The final step reuses its deposit.'
                      : step.after
                        ? 'Write one part of the verified build to the MKI buffer. You can leave and resume from finalized bytes.'
                        : 'Create the executable, reclaim the buffer and transfer upgrade authority in one transaction.'}
                  </p>
                  <div className="ml-row">
                    <span>This step, including fee</span>
                    <b>{amount(step.debit)}</b>
                  </div>
                  <div className="ml-row">
                    <span>Default fee per transaction</span>
                    <b>{amount(fee)}</b>
                  </div>
                  <div className="ml-row">
                    <span>Remaining estimate</span>
                    <b>{amount(review.remaining)}</b>
                  </div>
                  <div className="ml-row">
                    <span>Total estimate</span>
                    <b>{amount(review.total)}</b>
                  </div>
                  <div className="ml-row">
                    <span>Deployment cap</span>
                    <b>{amount(cap)}</b>
                  </div>
                  <p>
                    Each step needs a separate approval. You will see any higher wallet fee before
                    submission. Failed transactions can still cost fees. This deployment creates no token
                    and places no trade.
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
                        I checked the payer, program, vault and SOL cost for this step.
                      </label>
                      <button disabled={!agreed || !!working} className="ml-primary" onClick={submit}>
                        Simulate &amp; review step {step.index + 1} in wallet <ArrowUpRight size={16} />
                      </button>
                    </>
                  ) : (
                    <p className="ml-caption">
                      Connect the MKI payer above to review this step in your wallet.
                    </p>
                  )}
                </>
              ) : (
                <h2>Deployment review</h2>
              )}
              {working && <p className="ml-result">{working}…</p>}
              {error && (
                <p className="ml-error" role="alert">
                  {error} Refresh to check finalized state.
                </p>
              )}
              {sig && (
                <p>
                  <a target="_blank" rel="noreferrer" href={mainnet.explorer(sig, true)}>
                    Check last submission ↗
                  </a>
                </p>
              )}
            </section>
            <section className="ml-card">
              <div className="ml-title">
                <h2>Release details</h2>
                <ShieldCheck size={22} />
              </div>
              <Address title="Existing MKI payer" id={payer} />
              <Address title="Launch program" id={pins.program} />
              <Address title="Upgrade vault · 2 of 3" id={pins.vault} />
              <details>
                <summary>Accounts and build</summary>
                <Address title="Squads multisig" id={pins.multisig} />
                <Address title="Program data" id={pins.data} />
                <Address title="Upload buffer" id={pins.buffer} />
                <p>SHA-256 · {build.bytes.toLocaleString('en-US')} bytes</p>
                <code>{build.binary}</code>
                <a
                  href="https://github.com/DevLabs99/MKI.AnTT/tree/main/native/launch-guard"
                  target="_blank"
                  rel="noreferrer"
                >
                  Inspect the Rust source ↗
                </a>
              </details>
              <p>
                The Rust guard checks launch terms, fee shares and the permanent liquidity lock. This
                release has no independent audit attached.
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
