import { useState, useEffect, useRef, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
  Copy,
  Download,
  ExternalLink,
  Play,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Wallet as WalletIcon,
  X,
} from 'lucide-react'
import {
  defaults,
  defaultFeeBps,
  rewardBps,
  rewardChoices,
  percent,
  rules,
  supplies,
  reserves,
  minTarget,
  maxTarget,
  wholeTarget,
  targetError,
  modes,
  rehearse,
  serialise,
  sol,
  validate,
  type Scenario,
  type LaunchSpec,
} from './policy.ts'
import { devnet, mainnet, type Plan, type Receipt, type Wallet } from './client.ts'
import { LaunchScope, useLaunch } from './context.ts'
import { deploymentRoute, upgradeRoute, routeNetwork } from './networks.ts'
import Deploy from './Deploy.tsx'
import Upgrade from './Upgrade.tsx'
import graduation from './graduation.json' with { type: 'json' }
import { walletAddress, shape } from './venue.ts'
import build from './build.json' with { type: 'json' }
import flight from './flight.json'
import { Trading, FirstBuy, savedBuy, remember } from './Trading.tsx'
import { creatorInput, display, type Order } from './trades.ts'
import { Artwork, ProfileUpload, TokenProfile } from './Artwork.tsx'
import { blank, active, normalize, type Details } from './profile.ts'
import { pack } from './record.ts'
import demos from './examples.json'
import './launch.css'

const fmt = (n: number | bigint) => n.toLocaleString('en-US')
const short = (s: string) => s.slice(0, 5) + '…' + s.slice(-5)
const repo = 'https://github.com/DevLabs99/MKI.AnTT'
const amounts = (n: number) => sol(BigInt(n)) + ' SOL'
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="ml-row">
      <span>{label}</span>
      <b>{children}</b>
    </div>
  )
}
function Link({ id, tx = false, full = false }: { id: string; tx?: boolean; full?: boolean }) {
  const { explorer } = useLaunch()
  return (
    <a target="_blank" rel="noreferrer" href={explorer(id, tx)}>
      {full ? id : short(id)} <ExternalLink size={13} />
    </a>
  )
}
function download(data: unknown, name: string) {
  const blob = new Blob([serialise(data)], { type: 'application/json' }),
    url = URL.createObjectURL(blob),
    a = document.createElement('a')
  a.href = url
  a.download = name + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
function stored(key: string) {
  try {
    return localStorage.getItem(key) || ''
  } catch {
    return ''
  }
}
const mainnetDraft = {
  reserve: String(minTarget),
  creatorPct: 100,
  curveFeeBps: defaultFeeBps,
  poolFeeBps: defaultFeeBps,
  partner: '',
}
const legacyDraft = {
  reserve: defaults.reserve,
  creatorPct: defaults.creatorPct,
  curveFeeBps: undefined,
  poolFeeBps: undefined,
  partner: '',
}
function RewardRates({
  rates,
}: {
  rates: { curveFeeBps?: number; poolFeeBps?: number; creatorPct: number }
}) {
  const { curveFeeBps: pre = defaultFeeBps, poolFeeBps: post = defaultFeeBps, creatorPct } = rates
  return (
    <>
      <Row label="Pre-bond creator">{percent(rewardBps(pre, creatorPct))} of volume</Row>
      <Row label="Post-bond creator">Up to {percent(rewardBps(post))} of volume</Row>
      <Row label="Trader fees · pre / post">
        {percent(pre)} / {percent(post)}
      </Row>
    </>
  )
}
function Rehearsal({
  s,
  mode,
  set,
  locked,
}: {
  s: LaunchSpec
  mode: Scenario
  set: (m: Scenario) => void
  locked: boolean
}) {
  const { promised: p, actual: a, failures, passed } = rehearse(s, mode)
  const rows = [
    ['Graduation reserve', 'SOL · minimum', sol(p.threshold), sol(a.threshold)],
    ['Creator share', s.creatorPct + '% · lamports', fmt(p.creator), fmt(a.creator)],
    ['Partner share', 100 - s.creatorPct + '% · lamports', fmt(p.partner), fmt(a.partner)],
    ...(wholeTarget(s.reserve)
      ? [
          [
            'Pre-bond reward',
            'Creator rate',
            percent(rewardBps(p.curveFeeBps, s.creatorPct)),
            percent(rewardBps(a.curveFeeBps, s.creatorPct)),
          ],
          [
            'Post-bond reward',
            'Maximum',
            percent(rewardBps(p.poolFeeBps)),
            percent(rewardBps(a.poolFeeBps)),
          ],
        ]
      : []),
    ['Permanent lock', 'Migrated liquidity', p.lock + '%', a.lock + '%'],
  ]
  return (
    <section className="ml-card ml-rehearse">
      <div className="ml-title">
        <h2>Break my launch</h2>
        <span className="ml-tag">Local model</span>
      </div>
      <p>Change one rule and compare the outcome with your terms.</p>
      <div className="ml-modes" role="group" aria-label="Test a scenario">
        {modes.map((m) => (
          <button type="button" key={m} disabled={locked} aria-pressed={mode === m} onClick={() => set(m)}>
            {m}
          </button>
        ))}
      </div>
      <table>
        <thead>
          <tr>
            <th>Launch rule</th>
            <th>Promised</th>
            <th>Simulated</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([l, u, x, y]) => (
            <tr key={l} className={x === y ? '' : 'ml-diff'}>
              <th scope="row">
                {l}
                <small>{u}</small>
              </th>
              <td>{x}</td>
              <td>{y}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className={'ml-result ' + (passed ? '' : 'ml-fail')} aria-live="polite">
        <b>{passed ? 'Rehearsal passed' : 'Rehearsal failed'}</b>
        {passed ? 'The reserve, both payouts and the liquidity lock match.' : failures.join(' ')}
      </div>
      <p className="ml-caption">
        {wholeTarget(s.reserve)
          ? 'Split shown for a 1 SOL pre-bond buy after Meteora’s 20% cut of the fee.'
          : 'One swap with 10,000 lamports after protocol deductions.'}{' '}
        The creator share rounds down and the partner gets the remainder.
      </p>
      {!passed && (
        <button className="ml-outline" disabled={locked} onClick={() => set(modes[0])}>
          Reset to published terms
        </button>
      )}
    </section>
  )
}
function Verification({ verified, generation }: { verified: boolean; generation: number }) {
  const manifest = generation === 2 ? graduation : build
  const { chain } = useLaunch()
  return (
    <details className="ml-card ml-details">
      <summary>
        <ShieldCheck size={19} /> Verification scope <span>+</span>
      </summary>
      <p>
        Lean 4 and AnTT check separate arithmetic models off-chain. The models cover fee rounding, payout
        conservation, lock allocation and reserve bounds. They do not prove the deployed AMM or a token’s
        value.
      </p>
      <p>
        LiteSVM tests {generation === 2 ? '802 profiles' : 'eight templates'} against captured {chain.name}{' '}
        programs. The browser model above is illustrative. Wallet review separately simulates your exact
        transaction on {chain.name}.
      </p>
      <p>
        The Rust guard checks the resulting SPL mint, DBC accounts, fee recipient, share, curve parameters
        and permanent lock configuration. A mismatch aborts creation. It cannot control later calls made
        directly to Meteora.
      </p>
      <Row label="Guard">
        <Link id={chain.program} />
      </Row>
      <Row label="Deployed code">{verified ? 'Matches build' : 'Awaiting chain check'}</Row>
      <p>Guard SHA-256</p>
      <code>{manifest.binary}</code>
      <p>Model SHA-256</p>
      <code>{manifest.models}</code>
      <div className="ml-links">
        <a href={repo + '/tree/main/proofs/launch'} target="_blank" rel="noreferrer">
          Lean 4 &amp; AnTT ↗
        </a>
        <a href={repo + '/blob/main/tests/launch-vm.mjs'} target="_blank" rel="noreferrer">
          LiteSVM tests ↗
        </a>
        <a href={repo + '/tree/main/native/launch-guard'} target="_blank" rel="noreferrer">
          Rust source ↗
        </a>
      </div>
    </details>
  )
}
export default function Launch({ route }: { route: string }) {
  const network = routeNetwork(route)
  if (route === upgradeRoute) return <Upgrade />
  if (route === deploymentRoute) return <Deploy />
  return (
    <LaunchScope.Provider value={network === 'mainnet' ? mainnet : devnet}>
      <LaunchScreen key={network} route={route} />
    </LaunchScope.Provider>
  )
}
function LaunchScreen({ route }: { route: string }) {
  const {
    chain,
    main,
    prepare,
    prepareTrade,
    prepareClaim,
    readiness,
    receipt,
    signSend,
    waitFinal,
    follow,
  } = useLaunch()
  const { route: base, label, name: network } = chain
  const lastKey = main ? 'mki.launch.mainnet.last' : 'mki.launch.last'
  const sig = route.startsWith(base + '/') ? route.slice(base.length + 1) : ''
  const [generation, setGeneration] = useState(0)
  const [range, setRange] = useState(main)
  const [spec, change] = useState<LaunchSpec>({ ...defaults, ...(main ? mainnetDraft : {}) }),
    [mode, setMode] = useState<Scenario>(modes[0]),
    [provider, setProvider] = useState<Wallet>(),
    [owner, setOwner] = useState('')
  const [details, setDetails] = useState({ ...blank })
  const [uploadBusy, busy] = useState(false)
  const withProfile = active(details)
  const profile = { ...details, name: spec.name, symbol: spec.symbol }
  const changeProfile = (v: Partial<Details>) => {
    reset()
    change({ ...spec, uri: '' })
    setDetails({ ...details, ...v })
  }
  const [first, setFirst] = useState('')
  const [queued, queue] = useState<{ sig: string; owner: string; amount: string }>()
  const skip = () => {
    const skipIntent = { sig, owner, amount: '' }
    remember(skipIntent, main)
    queue(skipIntent)
  }
  const intent = queued?.sig === sig && queued.owner === owner ? queued.amount : savedBuy(sig, owner, main)
  const [status, setStatus] = useState<'Checking' | 'Verified' | 'Unavailable'>('Checking')
  const [task, setTask] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const [plan, setPlan] = useState<Plan>(),
    [agree, setAgree] = useState(false),
    [report, show] = useState<Receipt>()
  const [lookup, setLookup] = useState(''),
    [last, setLast] = useState(() => stored(lastKey)),
    [sent, setSent] = useState('')
  const running = useRef(false),
    reviewPane = useRef<HTMLDivElement>(null)
  const preview = range && generation !== 2
  const invalid = (() => {
    if (range && !wholeTarget(spec.reserve)) return targetError
    try {
      validate(spec)
      if (withProfile) pack(profile)
      creatorInput(first, rules(spec).threshold)
      if (range && spec.creatorPct < 100 && (!spec.partner || spec.partner === owner))
        return 'Enter a separate partner wallet or keep 100% of pre-bond rewards.'
      if (spec.partner) walletAddress(spec.partner)
      return ''
    } catch (e) {
      return (e as Error).message
    }
  })()
  const blocked = !!task || uploadBusy,
    canPrepare =
      !blocked &&
      !preview &&
      (!withProfile || !!spec.uri) &&
      !!owner &&
      status === 'Verified' &&
      !invalid &&
      mode === modes[0]
  const run = async (label: string, fn: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setTask(label)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed. Try again.')
    } finally {
      setTask('')
      running.current = false
    }
  }
  const reset = () => {
    setPlan(undefined)
    setAgree(false)
    setError('')
    setNotice('')
  }
  const update = (fields: Partial<LaunchSpec>) => {
    reset()
    change({
      ...spec,
      ...fields,
      ...(withProfile && ('name' in fields || 'symbol' in fields) ? { uri: '' } : {}),
    })
  }
  const check = async () => {
    setStatus('Checking')
    try {
      const ready = await readiness()
      setGeneration(ready.generation)
      if (ready.generation === 2 && !range) {
        setRange(true)
        update(mainnetDraft)
      }
      setStatus('Verified')
    } catch (e) {
      setStatus('Unavailable')
      throw e
    }
  }
  const inspect = async (id: string) => {
    setStatus('Checking')
    try {
      const result = await receipt(id)
      if (location.hash === base + '/' + id) {
        show(result)
        setGeneration(result.program.generation)
        setStatus('Verified')
      }
    } catch (e) {
      setStatus('Unavailable')
      throw e
    }
  }
  useEffect(() => {
    const oldTitle = document.title
    document.title = '[MKI.Launch] · Solana ' + network
    let cancelled = false
    reset()
    show(undefined)
    setSent('')
    window.scrollTo(0, 0)
    let id: number
    const loadRoute = () => {
      if (cancelled) return
      if (running.current) {
        id = window.setTimeout(loadRoute, 80)
        return
      }
      reset()
      show(undefined)
      void run(sig ? 'Reading finalized launch' : 'Checking ' + network, () =>
        sig ? inspect(sig) : check(),
      )
    }
    id = window.setTimeout(loadRoute, 0)
    return () => {
      cancelled = true
      window.clearTimeout(id)
      document.title = oldTitle
    }
  }, [sig])
  useEffect(() => {
    if (plan || (error && owner))
      reviewPane.current?.scrollIntoView({ behavior: 'instant', block: 'nearest' })
  }, [plan, error])
  const connect = (name: string) =>
    run('Connecting ' + name, async () => {
      const w = window as typeof window & { phantom?: { solana?: Wallet }; solflare?: Wallet }
      const p = name === 'Phantom' ? w.phantom?.solana : w.solflare
      if (!p?.connect || !p.signTransaction)
        throw Error(
          'Open this page in ' + name + ' or install its wallet extension. Select ' + network + '.',
        )
      await p.connect()
      const address = String(p.publicKey)
      walletAddress(address)
      reset()
      setProvider(p)
      setOwner(address)
    })
  const start = (action: 'Launch' | 'Buy' | 'Graduate' | 'Claim pre-bond' | 'Claim post-bond' | Order) =>
    run('Simulating on ' + network, async () => {
      if (!owner || String(provider?.publicKey) !== owner) throw Error('Connect the selected wallet first.')
      setAgree(false)
      const next =
        typeof action === 'object'
          ? await prepareTrade(sig, owner, action)
          : action === 'Launch'
            ? await prepare(spec, owner, mode)
            : action === 'Claim pre-bond' || action === 'Claim post-bond'
              ? await prepareClaim(sig, owner, action)
              : await follow(sig, owner, action)
      if (location.hash === route) setPlan(next)
    })
  const send = () =>
    run('Checking wallet and transaction', async () => {
      if (!plan || !provider || !agree || location.hash !== route || status !== 'Verified') return
      const action = plan.action
      try {
        const submitted = await signSend(plan, provider, (s) => {
          setSent(s)
          if (action === 'Launch') {
            const nextIntent = { sig: s, owner, amount: first }
            remember(nextIntent, main)
            queue(nextIntent)
            setLast(s)
            try {
              localStorage.setItem(lastKey, s)
            } catch {
              /* The on-screen signature is still available. */
            }
          }
        })
        setTask('Waiting for finalization')
        const slot = await waitFinal(submitted)
        if (action === 'Launch') {
          if (location.hash === route) location.hash = base + '/' + submitted
        } else {
          if (plan.trade?.creatorBuy) skip()
          await inspect(sig)
          setNotice(action + ' finalized at slot ' + fmt(slot) + '.')
        }
      } finally {
        setPlan(undefined)
        setAgree(false)
      }
    })
  const switchReport = (id: string) => {
    if (blocked) return
    const next = id.trim()
    if (!/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(next)) {
      setError('Enter the full launch signature from Solana ' + network + '.')
      return
    }
    if (sig === next) void run('Refreshing launch', () => inspect(sig))
    else location.hash = base + '/' + next
  }
  const downloadSpec = () => {
    if (invalid) return
    download(
      {
        network: 'solana-' + network,
        guard: chain.program,
        status: 'Draft · no transaction',
        spec,
        profile: withProfile ? normalize(profile) : undefined,
        creatorBuyLamports: creatorInput(first, rules(spec).threshold),
        curve: shape(spec),
        model: modes.map((x) => rehearse(spec, x)),
        build: range ? graduation : build,
      },
      spec.symbol + '-launch-draft',
    )
  }
  const wallet = (
    <div className="ml-wallet">
      {owner ? (
        <>
          <span>
            <WalletIcon size={16} /> {short(owner)}
          </span>
          <button
            aria-label="Disconnect wallet"
            disabled={blocked}
            onClick={() => {
              reset()
              void provider?.disconnect?.().catch(() => {})
              setProvider(undefined)
              setOwner('')
            }}
          >
            <X size={16} />
          </button>
        </>
      ) : (
        <>
          {['Phantom', 'Solflare'].map((b) => (
            <button key={b} disabled={blocked} onClick={() => connect(b)}>
              <WalletIcon size={15} />
              {b}
            </button>
          ))}
        </>
      )}
    </div>
  )
  const t = report?.sig === sig ? report.terms : undefined,
    c = report?.current
  return (
    <div className="ml">
      <div className="ml-wrap">
        <header className="ml-head">
          <a href="#genesis" aria-label="Back to MKI.AnTT" className="ml-brand">
            <ChevronLeft size={17} />
            <span>
              [MKI.<em>Launch</em>]
            </span>
          </a>
          <nav className="ml-net" aria-label="Solana network">
            {['devnet', 'mainnet'].map((n) => (
              <a
                key={n}
                href={blocked ? undefined : n === 'mainnet' ? '#launch/mainnet' : '#launch'}
                aria-current={network === n ? 'page' : undefined}
                aria-disabled={blocked}
              >
                {n === 'mainnet' ? 'Mainnet' : 'Devnet'}
              </a>
            ))}
          </nav>
          {wallet}
        </header>
        <main>
          <section className="ml-hero">
            <img alt="" src={sig ? '/frames/compare.webp' : '/frames/prover.webp'} />
            <div>
              <span className="ml-kicker">Meteora DBC → DAMM v2</span>
              <h1>
                Launch <em>{sig ? 'report' : 'rehearsal'}</em>
              </h1>
              <p>
                {sig
                  ? 'Check finalized accounts against the signed launch.'
                  : 'Set the rules. Try to break them. Launch on ' + network + '.'}
              </p>
            </div>
          </section>
          <div className="ml-strip">
            <span className={'ml-indicator ' + status}>
              {status === 'Verified'
                ? 'Guard verified'
                : status === 'Checking'
                  ? 'Checking ' + network
                  : 'Check unavailable'}
            </span>
            <span>Lean 4</span>
            <span>AnTT</span>
            <span>LiteSVM</span>
            <button
              disabled={blocked}
              aria-label={'Refresh ' + network}
              onClick={() => run('Refreshing ' + network, () => (sig ? inspect(sig) : check()))}
            >
              <RefreshCw size={15} /> Refresh
            </button>
          </div>
          {main && (
            <section className="ml-net-note" aria-live="polite">
              <strong>Mainnet · real SOL</strong>
              <span>
                {status === 'Verified'
                  ? 'Review each wallet request carefully. Network fees can apply even if a transaction fails.'
                  : status === 'Checking'
                    ? 'Checking the launch guard and 2-of-3 custody…'
                    : 'Signing is locked. ' + (error || 'Verify the launch guard to continue.')}
              </span>
              {status !== 'Verified' && !blocked && <a href={deploymentRoute}>Deployment review ↗</a>}
            </section>
          )}
          {sig ? (
            <div className="ml-grid ml-record">
              <section className="ml-card">
                <div className="ml-title">
                  <h2>{t ? t.name : 'Verify launch'}</h2>
                  {t && <span className="ml-tag">{t.symbol}</span>}
                </div>
                {t && c && report ? (
                  <>
                    <TokenProfile key={t.mint} name={t.name} symbol={t.symbol} uri={t.uri} />
                    <div className="ml-result">
                      <b>
                        {c.migrated
                          ? 'Graduated to DAMM v2'
                          : c.quote >= t.threshold
                            ? 'Ready to graduate'
                            : 'Bonding curve active'}
                      </b>
                      Launch terms verified at finalized slot {fmt(report.observedSlot)}.
                    </div>
                    <Row label="Issued supply">{fmt(t.units)}</Row>
                    <Row label="Mint / freeze authorities">Revoked</Row>
                    {t.version === 2 && <RewardRates rates={t} />}
                    <Row label="Creator / partner split">
                      {t.creatorPct}% / {100 - t.creatorPct}%
                    </Row>
                    <Row label="Permanent LP lock">100% configured</Row>
                    {report.liquidity && (
                      <Row label="Pool liquidity locked">
                        {report.liquidity.fullyLocked
                          ? '100% on-chain'
                          : String((report.liquidity.permanent * 10000n) / report.liquidity.total / 100n) +
                            '% of current pool'}
                      </Row>
                    )}
                    <Row label="Graduation reserve">{sol(t.threshold)} SOL</Row>
                    {!c.migrated && (
                      <>
                        <Row label="Current reserve">{sol(c.quote)} SOL</Row>
                        <progress max={Number(t.threshold)} value={Number(c.quote)} />
                      </>
                    )}
                    <Row label={t.version === 2 ? 'Pre-bond creator balance' : 'Unclaimed creator fees'}>
                      {fmt(c.creatorFees)} lamports
                    </Row>
                    <Row label={t.version === 2 ? 'Pre-bond partner balance' : 'Unclaimed partner fees'}>
                      {fmt(c.partnerFees)} lamports
                    </Row>
                    <p>
                      Unclaimed counters can fall after a claim. The split applies separately to each swap
                      on the bonding curve.
                    </p>
                    {t.version === 2 && (
                      <>
                        <p className="ml-caption">
                          Post-bond fees accrue to the locked position in this DAMM v2 pool. Shares can fall
                          as other liquidity enters.
                        </p>
                        {owner === t.creator && !plan && (
                          <>
                            {c.creatorFees > 0n && (
                              <button
                                className="ml-outline"
                                disabled={blocked || status !== 'Verified'}
                                onClick={() => start('Claim pre-bond')}
                              >
                                Review pre-bond claim · {display(c.creatorFees, 9)} SOL
                              </button>
                            )}
                            {c.migrated && (
                              <button
                                className="ml-outline"
                                disabled={blocked || status !== 'Verified'}
                                onClick={() => start('Claim post-bond')}
                              >
                                Review post-bond claim
                              </button>
                            )}
                          </>
                        )}
                      </>
                    )}
                    {!c.migrated && !plan && (
                      <>
                        <p>
                          {owner
                            ? 'Review a separate transaction to advance this ' + network + ' launch.'
                            : 'Connect a ' +
                              network +
                              ' wallet to finish this curve or migrate its liquidity.'}
                        </p>
                        <button
                          className="ml-primary"
                          disabled={blocked || !owner || status !== 'Verified'}
                          onClick={() => start(c.quote >= t.threshold ? 'Graduate' : 'Buy')}
                        >
                          {c.quote >= t.threshold
                            ? 'Review DAMM v2 migration'
                            : 'Review purchase to fill reserve'}
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <p>Waiting for a successful finalized {network} launch and matching guard.</p>
                )}
                <a className="ml-back" href={base}>
                  ← Configure another launch
                </a>
              </section>
              <div className="ml-stack">
                {report && t && (
                  <Trading
                    key={sig + owner}
                    report={report}
                    owner={owner}
                    request={(o) => start(o)}
                    intent={intent}
                    skip={skip}
                    locked={blocked || !!plan || status !== 'Verified'}
                  />
                )}
                <section className="ml-card">
                  <div className="ml-title">
                    <h2>On-chain record</h2>
                  </div>
                  {t && report && (
                    <>
                      <Row label="Launch slot">{fmt(report.launchSlot)}</Row>
                      <Row label="Creator">
                        <Link id={t.creator} />
                      </Row>
                      <Row label="Partner">
                        <Link id={t.partner} />
                      </Row>
                      <Row label="Mint">
                        <Link id={t.mint} />
                      </Row>
                      <Row label="Configuration">
                        <Link id={t.config} />
                      </Row>
                      <Row label="DBC pool">
                        <Link id={t.pool} />
                      </Row>
                      {report.amm && (
                        <Row label="DAMM v2 pool">
                          <Link id={report.amm} />
                        </Row>
                      )}
                      {!main && flight.launch === sig && flight.buy && (
                        <Row label="Reserve purchase">
                          <Link id={flight.buy} tx />
                        </Row>
                      )}
                      {!main && flight.launch === sig && flight.migration && (
                        <Row label="Graduation">
                          <Link id={flight.migration} tx />
                        </Row>
                      )}
                      {!main &&
                        sig === demos.trading.launch.sig &&
                        (
                          [
                            ['Creator buy', demos.trading.creator],
                            ['Curve buy', demos.trading.buy],
                            ['Curve sale', demos.trading.sell],
                            ['Reserve purchase', demos.trading.fill],
                            ['Graduation', demos.trading.graduate],
                            ['Pool buy', demos.trading.poolBuy],
                            ['Pool sale', demos.trading.poolSell],
                          ] as const
                        ).map(([label, tx]) => (
                          <Row label={label} key={tx.sig}>
                            <Link id={tx.sig} tx />
                          </Row>
                        ))}
                      <p>Specification SHA-256</p>
                      <code>{report.hash}</code>
                    </>
                  )}
                  <p>Launch transaction</p>
                  <code>
                    {/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(sig) ? (
                      <Link id={sig} tx full />
                    ) : (
                      'Invalid signature'
                    )}
                  </code>
                  {report && (
                    <div className="ml-links">
                      <button
                        disabled={blocked}
                        onClick={() =>
                          run('Copying', async () => {
                            await navigator.clipboard.writeText(location.href)
                            setNotice('Report link copied.')
                          })
                        }
                      >
                        <Copy size={15} /> Copy report link
                      </button>
                      <button onClick={() => download(report, 'MKI-' + t?.symbol + '-report')}>
                        <Download size={15} /> Report JSON
                      </button>
                    </div>
                  )}
                </section>
              </div>
            </div>
          ) : (
            <div className="ml-grid">
              <section className="ml-card ml-config">
                <div className="ml-title">
                  <h2>Token setup</h2>
                  <SlidersHorizontal size={20} />
                </div>
                <fieldset disabled={blocked || !!plan}>
                  <div className="ml-pair">
                    <label>
                      Token name
                      <input
                        value={spec.name}
                        maxLength={32}
                        onChange={(e) => update({ name: e.target.value })}
                      />
                    </label>
                    <label>
                      Ticker
                      <input
                        value={spec.symbol}
                        maxLength={10}
                        onChange={(e) => update({ symbol: e.target.value.toUpperCase() })}
                      />
                    </label>
                  </div>
                  <div className="ml-pair">
                    <label>
                      Fixed supply
                      <select value={spec.supply} onChange={(e) => update({ supply: +e.target.value })}>
                        {supplies.map((n) => (
                          <option key={n} value={n}>
                            {fmt(n)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Graduate at{range ? ' (SOL)' : ''}
                      {range ? (
                        <input
                          type="number"
                          inputMode="numeric"
                          min={minTarget}
                          max={maxTarget}
                          step={1}
                          aria-describedby="ml-target-hint"
                          aria-invalid={!wholeTarget(spec.reserve)}
                          value={spec.reserve}
                          onChange={(e) => update({ reserve: e.target.value })}
                        />
                      ) : (
                        <select value={spec.reserve} onChange={(e) => update({ reserve: e.target.value })}>
                          {reserves.map((r) => (
                            <option key={r} value={r}>
                              {r} SOL
                            </option>
                          ))}
                        </select>
                      )}
                    </label>
                  </div>
                  {main && (
                    <div id="ml-target-hint" className="ml-caption">
                      {range && <>Enter any whole amount from 100 to 500 SOL. </>}
                      {status === 'Verified' && generation === 1 && (
                        <>
                          {range && (
                            <>
                              Draft only until the <a href={upgradeRoute}>Squads upgrade ↗</a> is
                              verified.{' '}
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setRange(!range)
                              update(range ? legacyDraft : mainnetDraft)
                            }}
                          >
                            {range ? 'Use current targets' : 'Preview 100–500 SOL'}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {range ? (
                    <section aria-label="Creator rewards" className="ml-rewards">
                      <div className="ml-title">
                        <h2>Creator rewards</h2>
                        <span className="ml-tag">Up to 3%</span>
                      </div>
                      <p>Choose each rate after Meteora’s 20% share of the trading fee.</p>
                      <div className="ml-pair">
                        <label>
                          Pre-bond
                          <select
                            aria-label="Pre-bond reward"
                            value={spec.curveFeeBps}
                            onChange={(e) => update({ curveFeeBps: Number(e.target.value) })}
                          >
                            {rewardChoices.map((bps) => (
                              <option value={bps} key={bps}>
                                {percent(rewardBps(bps))}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Post-bond
                          <select
                            aria-label="Post-bond reward"
                            value={spec.poolFeeBps}
                            onChange={(e) => update({ poolFeeBps: Number(e.target.value) })}
                          >
                            {rewardChoices.map((bps) => (
                              <option value={bps} key={bps}>
                                {percent(rewardBps(bps))}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div aria-live="polite">
                        <RewardRates rates={spec} />
                      </div>
                      <p>
                        Pre-bond rewards can be shared with a partner. Post-bond rewards depend on your
                        locked share of this DAMM v2 pool. Rounding applies.
                      </p>
                      <details>
                        <summary>Pre-bond split · {spec.creatorPct}% to creator</summary>
                        <div className="ml-percent">
                          <label htmlFor="ml-split">Creator {spec.creatorPct}%</label>
                          <span>Partner {100 - spec.creatorPct}%</span>
                        </div>
                        <input
                          aria-label="Creator percentage"
                          id="ml-split"
                          type="range"
                          min={0}
                          max={100}
                          value={spec.creatorPct}
                          onChange={(e) =>
                            update({
                              creatorPct: Number(e.target.value),
                              ...(Number(e.target.value) === 100 ? { partner: '' } : {}),
                            })
                          }
                        />
                        {spec.creatorPct < 100 && (
                          <label>
                            Partner wallet
                            <input
                              autoComplete="off"
                              spellCheck="false"
                              placeholder="Enter a separate partner address"
                              value={spec.partner}
                              onChange={(e) => update({ partner: e.target.value.trim() })}
                            />
                          </label>
                        )}
                      </details>
                    </section>
                  ) : (
                    <>
                      <div className="ml-percent">
                        <label htmlFor="ml-split">Creator {spec.creatorPct}%</label>
                        <span>Partner {100 - spec.creatorPct}%</span>
                      </div>
                      <input
                        aria-label="Creator percentage"
                        id="ml-split"
                        type="range"
                        min={0}
                        max={100}
                        value={spec.creatorPct}
                        onChange={(e) => update({ creatorPct: Number(e.target.value) })}
                      />
                      <label>
                        Partner wallet · optional
                        <input
                          autoComplete="off"
                          spellCheck="false"
                          placeholder="Use creator wallet for both shares"
                          value={spec.partner}
                          onChange={(e) => update({ partner: e.target.value.trim() })}
                        />
                      </label>
                    </>
                  )}
                  <Artwork
                    value={details}
                    change={changeProfile}
                    processing={busy}
                    lock={blocked || !!plan}
                    alert={setError}
                    external={!!spec.uri && !withProfile}
                    reset={() => changeProfile({ ...blank })}
                  />
                  <FirstBuy
                    value={first}
                    onChange={(v) => {
                      reset()
                      setFirst(v)
                    }}
                  />
                  <details>
                    <summary>Metadata &amp; curve settings</summary>
                    <label>
                      Custom metadata URL · optional
                      <input
                        type="url"
                        maxLength={70}
                        disabled={withProfile}
                        placeholder="https://…"
                        autoComplete="off"
                        value={spec.uri}
                        onChange={(e) => update({ uri: e.target.value.trim() })}
                      />
                    </label>
                    <p>
                      Use an external HTTPS JSON link instead of the built-in profile. External content can
                      change after launch.
                    </p>
                    <Row label="SPL decimals">6</Row>
                    <Row label="Curve fee / pool fee">
                      {percent(spec.curveFeeBps ?? defaultFeeBps)} /{' '}
                      {percent(spec.poolFeeBps ?? defaultFeeBps)}
                    </Row>
                    <Row label="Supply at migration">≈ 25%</Row>
                    <Row label="Lock beneficiary">Creator</Row>
                    <Row label="Mint / freeze authority">None</Row>
                  </details>
                </fieldset>
                {withProfile && !plan && (
                  <ProfileUpload
                    owner={owner}
                    wallet={provider}
                    profile={invalid ? profile : normalize(profile)}
                    uri={spec.uri}
                    done={(uri) => update({ uri })}
                    invalid={!!invalid || preview || status !== 'Verified' || mode !== modes[0]}
                    locked={blocked}
                    working={busy}
                  />
                )}
                {invalid && (
                  <p role="alert" className="ml-error">
                    {invalid}
                  </p>
                )}
                <p className="ml-caption">
                  {main ? 'Mainnet uses real SOL.' : 'Devnet SOL only.'} The graduation reserve is a target
                  for buyers, separate from the cost to create the token.
                </p>
                {!owner && (
                  <p>
                    Select {network} in Phantom or Solflare, then connect {main ? 'your' : 'a test'} wallet.
                  </p>
                )}
                {!plan && (
                  <button className="ml-primary" onClick={() => start('Launch')} disabled={!canPrepare}>
                    <Play size={16} />
                    {preview && generation === 1
                      ? 'Awaiting guard upgrade'
                      : mode !== modes[0]
                        ? 'Failed scenario · launch blocked'
                        : withProfile && !spec.uri
                          ? 'Upload profile before launch'
                          : 'Simulate ' + network + ' launch'}
                  </button>
                )}
                <button className="ml-save" disabled={!!invalid} onClick={downloadSpec}>
                  <Download size={15} /> Save launch specification
                </button>
              </section>
              <div>
                {invalid ? (
                  <section className="ml-card">
                    <h2>Check token details</h2>
                    <p>{invalid}</p>
                  </section>
                ) : (
                  <Rehearsal
                    s={spec}
                    mode={mode}
                    set={(m) => {
                      reset()
                      setMode(m)
                    }}
                    locked={blocked || !!plan}
                  />
                )}
              </div>
            </div>
          )}
          <div ref={reviewPane} className="ml-live" aria-live="polite">
            {task && <p className="ml-result">{task}…</p>}
            {error && (!main || status === 'Verified') && (
              <p className="ml-result ml-fail" role="alert">
                {error}
              </p>
            )}
            {notice && <p className="ml-result">{notice}</p>}
            {sent && (
              <p>
                Last submission attempt · <Link id={sent} tx /> · Check confirmation before retrying.
              </p>
            )}
            {plan && (
              <section className="ml-card">
                <div className="ml-title">
                  <h2>Review {plan.action.toLowerCase()}</h2>
                  <span className="ml-tag">{label} simulation</span>
                </div>
                <p>
                  {plan.action === 'Launch'
                    ? 'Creates the mint, curve and config in one guarded transaction.'
                    : plan.trade
                      ? (plan.trade.creatorBuy
                          ? 'Your token is already live on ' +
                            network +
                            '. This is a separate purchase and does not guarantee first position. '
                          : plan.trade.fill
                            ? 'Fills the remaining curve reserve. '
                            : '') +
                        'Swap on ' +
                        plan.trade.venue +
                        ' with a 0.5% slippage limit.'
                      : plan.claim
                        ? 'Sends accrued SOL to the original creator wallet. The locked position stays in place.'
                        : 'Moves the completed curve into a DAMM v2 pool. The creator position will be permanently locked.'}
                </p>
                <Row label="Token">
                  {plan.terms.name} · {plan.terms.symbol}
                </Row>
                {plan.terms.version === 2 && <RewardRates rates={plan.terms} />}
                {plan.claim && (
                  <>
                    <Row label="Creator payout">{display(plan.claim.amount, 9)} SOL</Row>
                    <Row label="Recipient">{plan.actor}</Row>
                    {plan.claim.position && <Row label="Locked position">{plan.claim.position}</Row>}
                    {!!plan.deposit && <Row label="New token account deposit">{amounts(plan.deposit)}</Row>}
                  </>
                )}
                {plan.action === 'Launch' && (
                  <>
                    <Row label="Fixed units">{fmt(plan.terms.units)}</Row>
                    <Row label="Target">{sol(plan.terms.threshold)} SOL</Row>
                    <Row label="Pre-bond shares">
                      {plan.terms.creatorPct}% / {100 - plan.terms.creatorPct}%
                    </Row>
                    <Row label="Permanent lock">100%</Row>
                    <Row label="Metadata URL">{plan.terms.uri || 'Empty'}</Row>
                    {first && (
                      <Row label="Optional purchase">
                        {first} {network} SOL · separate approval
                      </Row>
                    )}
                  </>
                )}
                <Row label="Network">Solana {network}</Row>
                <Row label="Launch guard">{chain.program}</Row>
                <Row label="Payer">{plan.actor}</Row>
                <Row label="Partner">{plan.terms.partner}</Row>
                <Row label="Mint">{plan.terms.mint}</Row>
                <Row label="Curve">{plan.terms.pool}</Row>
                {plan.trade && (
                  <>
                    <Row label="Swap pool">{plan.trade.pool}</Row>
                    <Row label={plan.trade.fill ? 'Maximum input' : 'You pay'}>
                      {plan.action === 'Buy'
                        ? display(plan.trade.input, 9) + ' SOL'
                        : display(plan.trade.input, 6) + ' ' + plan.terms.symbol}
                    </Row>
                    <Row label="Simulated output">
                      {plan.action === 'Buy'
                        ? display(plan.received!, 6) + ' ' + plan.terms.symbol
                        : display(plan.received!, 9) + ' SOL'}
                    </Row>
                    <Row label="Minimum output">
                      {plan.action === 'Buy'
                        ? display(plan.trade.minimum, 6) + ' ' + plan.terms.symbol
                        : display(plan.trade.minimum, 9) + ' SOL'}
                    </Row>
                  </>
                )}
                <Row label="Compute">{fmt(plan.compute)} CU</Row>
                <Row label="Network fee">{amounts(plan.fee)}</Row>
                <Row label={plan.debit < 0 ? 'Net SOL received after fee' : 'Simulated debit incl. fee'}>
                  {amounts(Math.abs(plan.debit))}
                </Row>
                <p>Specification SHA-256</p>
                <code>{plan.hash}</code>
                <label className="ml-accept">
                  <input
                    type="checkbox"
                    disabled={blocked}
                    checked={agree}
                    onChange={(e) => setAgree(e.target.checked)}
                  />
                  I reviewed the addresses, amounts and {main ? 'real' : 'test'} SOL balance change. Send to{' '}
                  {network} after I sign.
                </label>
                <div className="ml-actions">
                  <button disabled={blocked} onClick={reset}>
                    Discard
                  </button>
                  <button
                    className="ml-primary"
                    disabled={blocked || !agree || status !== 'Verified'}
                    onClick={send}
                  >
                    Sign &amp; send to {network} <ArrowUpRight size={16} />
                  </button>
                </div>
              </section>
            )}
          </div>
          {!plan && (
            <section className="ml-card ml-find">
              <div className="ml-title">
                <h2>Find a launch</h2>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  switchReport(lookup)
                }}
              >
                <input
                  aria-label={label + ' launch signature'}
                  placeholder={'Paste a ' + network + ' launch signature'}
                  value={lookup}
                  onChange={(e) => setLookup(e.target.value)}
                />
                <button disabled={blocked || !lookup.trim()}>
                  Verify <Check size={16} />
                </button>
              </form>
              <div className="ml-links">
                {!main && (
                  <>
                    {flight.launch && (
                      <button disabled={blocked} onClick={() => switchReport(flight.launch)}>
                        See the test launch ↗
                      </button>
                    )}
                    <button disabled={blocked} onClick={() => switchReport(demos.profile.sig)}>
                      Artwork demo ↗
                    </button>
                    <button disabled={blocked} onClick={() => switchReport(demos.trading.launch.sig)}>
                      Trading demo ↗
                    </button>
                  </>
                )}
                {last && (
                  <button disabled={blocked} onClick={() => switchReport(last)}>
                    Check my last launch ↗
                  </button>
                )}
                {!main && (
                  <a href="https://faucet.solana.com" target="_blank" rel="noreferrer">
                    Free devnet SOL ↗
                  </a>
                )}
              </div>
            </section>
          )}
          <Verification verified={status === 'Verified'} generation={generation} />
        </main>
        <footer>
          <a href="#genesis">[MKI.AnTT]</a>
          <span>{main ? 'Mainnet transactions use real SOL.' : 'Test tokens have no monetary value.'}</span>
          <a href={repo + '/blob/main/docs/launch.md'} target="_blank" rel="noreferrer">
            Developer guide ↗
          </a>
        </footer>
      </div>
    </div>
  )
}
