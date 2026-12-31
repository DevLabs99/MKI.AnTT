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
import { devnet, mainnet, LaunchReadUnavailable, type Plan, type Receipt, type Wallet } from './client.ts'
import { LaunchScope, useLaunch } from './context.ts'
import { deploymentRoute, upgradeRoute, routeNetwork } from './networks.ts'
import Deploy from './Deploy.tsx'
import Upgrade from './Upgrade.tsx'
import openingBuild from './opening.json' with { type: 'json' }
import { useMint, MintAddress, DraftAddress } from './MintAddress.tsx'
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
import { exploreRoute, listed } from './directory.ts'
import Explore from './Explore.tsx'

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
  const manifest = generation === 3 ? openingBuild : generation === 2 ? graduation : build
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
        LiteSVM tests {generation >= 2 ? '802 profiles' : 'eight templates'} against captured {chain.name}{' '}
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
        <a
          href={repo + '/tree/main/native/' + (generation === 3 ? 'launch-opening' : 'launch-guard')}
          target="_blank"
          rel="noreferrer"
        >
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
  const exploring = route === exploreRoute
  const sig = !exploring && route.startsWith(base + '/') ? route.slice(base.length + 1) : ''
  const [generation, setGeneration] = useState(0)
  const range = main
  const [spec, change] = useState<LaunchSpec>({ ...defaults, ...(main ? mainnetDraft : {}) }),
    [mode, setMode] = useState<Scenario>(modes[0]),
    [provider, setProvider] = useState<Wallet>(),
    [owner, setOwner] = useState('')
  const mint = useMint(sig || exploring ? '' : owner)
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
  const [readFailures, countReadFailures] = useState(0)
  const [task, setTask] = useState(''),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const [plan, setPlan] = useState<Plan>(),
    [agree, setAgree] = useState(false),
    [report, show] = useState<Receipt>()
  const [lookup, setLookup] = useState(''),
    [last, setLast] = useState(() => {
      const saved = stored(lastKey)
      return main && !listed(saved) ? '' : saved
    }),
    [sent, setSent] = useState('')
  const running = useRef(false),
    reviewPane = useRef<HTMLDivElement>(null)
  const preview = main && generation !== 3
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
      !!mint.key &&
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
      countReadFailures(0)
      setStatus('Verified')
    } catch (e) {
      countReadFailures((n) => (e instanceof LaunchReadUnavailable ? n + 1 : 0))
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
        countReadFailures(0)
        setStatus('Verified')
      }
    } catch (e) {
      countReadFailures((n) => (e instanceof LaunchReadUnavailable ? n + 1 : 0))
      setStatus('Unavailable')
      throw e
    }
  }
  useEffect(() => {
    const oldTitle = document.title
    document.title = exploring ? 'Explore tokens · MKI.Launch' : '[MKI.Launch] · Solana ' + network
    countReadFailures(0)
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
    if (!exploring) id = window.setTimeout(loadRoute, 0)
    return () => {
      cancelled = true
      window.clearTimeout(id)
      document.title = oldTitle
    }
  }, [sig, exploring])
  // Only reconnect the public page. Do not restart uploads, reviews or wallet actions.
  useEffect(() => {
    if (
      exploring ||
      !main ||
      status !== 'Unavailable' ||
      blocked ||
      plan ||
      readFailures < 1 ||
      readFailures > 2
    )
      return
    const timer = window.setTimeout(
      () => {
        if (location.hash === route) void run('Rechecking mainnet', () => (sig ? inspect(sig) : check()))
      },
      readFailures === 1 ? 12000 : 35000,
    )
    return () => window.clearTimeout(timer)
  }, [main, route, sig, status, blocked, plan, readFailures, exploring])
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
            ? await prepare(
                spec,
                owner,
                mode,
                mint.key,
                main ? creatorInput(first, rules(spec).threshold) : 0n,
              )
            : action === 'Claim pre-bond' || action === 'Claim post-bond'
              ? await prepareClaim(sig, owner, action)
              : await follow(sig, owner, action)
      if (location.hash === route) setPlan(next)
    })
  const send = () =>
    run('Checking wallet and transaction', async () => {
      if (!plan || !provider || !agree || location.hash !== route || status !== 'Verified') return
      const action = plan.action
      if (
        (action === 'Launch' || action === 'Configure') &&
        (String(mint.key?.publicKey) !== plan.terms.mint ||
          (main && (plan.first?.input ?? 0n) !== creatorInput(first, rules(spec).threshold)))
      )
        throw Error('The mint or creator order changed. Review again.')
      let nextPlan: Plan | undefined
      try {
        const submitted = await signSend(plan, provider, (s) => {
          setSent(s)
          if (action === 'Launch') {
            const nextIntent = { sig: s, owner, amount: main ? '' : first }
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
        if (action === 'Configure') {
          if (location.hash === route) {
            setTask('Curve ready. Verifying launch and first buy')
            const ready = await prepare(spec, owner, mode, mint.key, plan.first!.input)
            if (
              ready.action !== 'Launch' ||
              ready.hash !== plan.hash ||
              ready.terms.config !== plan.terms.config
            )
              throw Error('Curve ready. Check the original settings before continuing.')
            if (location.hash === route) {
              nextPlan = ready
              setSent('')
            }
          }
        } else if (action === 'Launch') {
          mint.reset()
          setFirst('')
          if (location.hash === route) location.hash = base + '/' + submitted
        } else {
          if (plan.trade?.creatorBuy) skip()
          await inspect(sig)
          setNotice(action + ' finalized at slot ' + fmt(slot) + '.')
        }
      } finally {
        setPlan(nextPlan)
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
        mint: mint.key?.publicKey.toBase58(),
        curve: shape(spec, main),
        model: modes.map((x) => rehearse(spec, x)),
        build: range ? openingBuild : build,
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
              mint.reset()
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
  const header = (
    <header className="ml-head">
      <a href="#genesis" aria-label="Back to MKI.AnTT" className="ml-brand">
        <ChevronLeft size={17} />
        <span>
          [MKI.<em>Launch</em>]
        </span>
      </a>
      <nav className="ml-tabs" aria-label="Launchpad">
        <a
          href={blocked || plan ? undefined : base}
          aria-disabled={blocked || !!plan}
          aria-current={!exploring && !sig ? 'page' : undefined}
        >
          Launch
        </a>
        <a
          href={blocked || plan ? undefined : exploreRoute}
          aria-disabled={blocked || !!plan}
          aria-current={exploring ? 'page' : undefined}
          title="Explore mainnet tokens"
        >
          Explore
        </a>
      </nav>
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
  )
  const footer = (
    <footer>
      <a href="#genesis">[MKI.AnTT]</a>
      <span>{main ? 'Mainnet transactions use real SOL.' : 'Test tokens have no monetary value.'}</span>
      <a href={repo + '/blob/main/docs/launch.md'} target="_blank" rel="noreferrer">
        Developer guide ↗
      </a>
    </footer>
  )
  if (exploring)
    return (
      <div className="ml">
        <div className="ml-wrap">
          {header}
          {error && (
            <p role="alert" className="ml-result ml-fail">
              {error}
            </p>
          )}
          <Explore />
          {footer}
        </div>
      </div>
    )
  return (
    <div className="ml">
      <div className="ml-wrap">
        {header}
        <main>
          {!sig && (
            <section className="ml-hero ml-new">
              <img src="/frames/prover.webp" alt="" />
              <div>
                <span className="ml-kicker">Meteora · Solana {network}</span>
                <h1>
                  Launch a <em>token</em>
                </h1>
              </div>
            </section>
          )}
          <div className="ml-strip">
            <span className={'ml-indicator ' + status}>
              {status === 'Verified'
                ? 'Guard verified'
                : status === 'Checking'
                  ? 'Checking ' + network
                  : 'Check unavailable'}
            </span>
            {main && <span className="ml-real">Mainnet · real SOL</span>}
            {main && mainnet.usingBackup && <span>Helius backup</span>}
            {main && !sig && /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(last) && (
              <a href={blocked ? undefined : base + '/' + last} aria-disabled={blocked}>
                My last launch ↗
              </a>
            )}
            <button
              disabled={blocked}
              aria-label={'Refresh ' + network}
              onClick={() => run('Refreshing ' + network, () => (sig ? inspect(sig) : check()))}
            >
              <RefreshCw size={15} /> Refresh
            </button>
          </div>
          {main && status === 'Unavailable' && (
            <p className="ml-result ml-fail" role="alert">
              {error || 'Launch verification unavailable.'}
            </p>
          )}
          {main && !sig && preview && status === 'Verified' && (
            <div className="ml-net-note">
              <strong>Launch preview</strong>
              <span>
                New launches are paused until the upgrade is verified. Existing tokens are available.
                Profile uploads still cost SOL.
              </span>
            </div>
          )}
          {sig ? (
            <div key={sig} className="ml-grid ml-record">
              <section className="ml-card">
                {t && c && report ? (
                  <>
                    <TokenProfile key={t.mint} name={t.name} symbol={t.symbol} uri={t.uri} />
                    <MintAddress address={t.mint} />
                    <div className="ml-stage">
                      <b>
                        {c.migrated
                          ? 'Graduated to DAMM v2'
                          : c.quote >= t.threshold
                            ? 'Ready to graduate'
                            : 'Bonding curve active'}
                      </b>
                      {!c.migrated && (
                        <>
                          <span>
                            {display(c.quote, 9)} / {display(t.threshold, 9)} SOL
                          </span>
                          <progress
                            aria-label="Graduation"
                            max={Number(t.threshold)}
                            value={Number(c.quote)}
                          />
                        </>
                      )}
                    </div>
                    {report.first && (
                      <Row label="Creator bought first">{display(report.first.input, 9)} SOL</Row>
                    )}
                    {t.version >= 2 && (
                      <div className="ml-claim">
                        <div className="ml-title">
                          <h2>Creator rewards</h2>
                        </div>
                        <Row label={c.migrated ? 'Pre-bond available' : 'Available'}>
                          {display(c.creatorFees, 9)} SOL
                        </Row>
                        {owner !== t.creator ? (
                          <p>Connect the creator wallet to claim.</p>
                        ) : !c.migrated && !c.creatorFees ? (
                          <p>Rewards appear here as trades settle.</p>
                        ) : null}
                        <button
                          className="ml-primary"
                          disabled={
                            !owner ||
                            owner !== t.creator ||
                            !!plan ||
                            blocked ||
                            status !== 'Verified' ||
                            (!c.migrated && c.creatorFees === 0n)
                          }
                          onClick={() => start(c.creatorFees > 0n ? 'Claim pre-bond' : 'Claim post-bond')}
                        >
                          Claim rewards
                        </button>
                        {c.migrated && c.creatorFees > 0n && owner === t.creator && (
                          <button
                            className="ml-outline"
                            disabled={!!plan || blocked || status !== 'Verified'}
                            onClick={() => start('Claim post-bond')}
                          >
                            Claim post-bond rewards
                          </button>
                        )}
                        {c.migrated && (
                          <p>
                            Post-bond earnings are checked against your locked position when you review.
                          </p>
                        )}
                      </div>
                    )}
                    {!c.migrated && c.quote >= t.threshold && !plan && (
                      <button
                        className="ml-primary"
                        disabled={blocked || !owner || status !== 'Verified'}
                        onClick={() => start('Graduate')}
                      >
                        Review DAMM v2 migration
                      </button>
                    )}
                    <details>
                      <summary>Token details</summary>
                      <Row label="Issued supply">{fmt(t.units)}</Row>
                      <Row label="Mint / freeze authorities">Revoked</Row>
                      {t.version === 3 && <Row label="Opening market cap">30 SOL</Row>}
                      {t.version >= 2 && <RewardRates rates={t} />}
                      <Row label="Creator / partner split">
                        {t.creatorPct}% / {100 - t.creatorPct}%
                      </Row>
                      <Row label="Permanent LP lock">
                        {report.liquidity?.fullyLocked ? '100% on-chain' : '100% configured'}
                      </Row>
                      <Row label="Partner balance">{display(c.partnerFees, 9)} SOL</Row>
                      {t.version === 1 && (
                        <Row label="Unclaimed creator fees">{display(c.creatorFees, 9)} SOL</Row>
                      )}
                      {!c.migrated && c.quote < t.threshold && !plan && (
                        <button
                          className="ml-outline"
                          disabled={blocked || !owner || status !== 'Verified'}
                          onClick={() => start('Buy')}
                        >
                          Review purchase to fill reserve
                        </button>
                      )}
                    </details>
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
                <details className="ml-card">
                  <summary>On-chain record</summary>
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
                </details>
              </div>
            </div>
          ) : (
            <div key="builder" className="ml-grid ml-builder">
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
                  <Artwork
                    value={details}
                    change={changeProfile}
                    processing={busy}
                    lock={blocked || !!plan}
                    alert={setError}
                    external={!!spec.uri && !withProfile}
                    reset={() => changeProfile({ ...blank })}
                  />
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
                    <p id="ml-target-hint" className="ml-caption">
                      Choose a whole amount from 100 to 500 SOL. Opening market cap stays at 30 SOL before
                      any buys.
                    </p>
                  )}
                  {range ? (
                    <section aria-label="Creator rewards" className="ml-rewards">
                      <div className="ml-title">
                        <h2>Creator rewards</h2>
                        <span className="ml-tag">Up to 3%</span>
                      </div>
                      <p>After Meteora’s 20% share.</p>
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
                      <p>Post-bond rewards depend on your locked share of the pool.</p>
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
                    {!main && <Row label="Supply at migration">≈ 25%</Row>}
                    <Row label="Lock beneficiary">Creator</Row>
                    <Row label="Mint / freeze authority">None</Row>
                  </details>
                </fieldset>
              </section>
              <div className="ml-stack">
                <section className="ml-card ml-preview">
                  <div className="ml-identity">
                    {details.image ? (
                      <img src={'data:image/webp;base64,' + details.image} alt="Token preview" />
                    ) : (
                      <span className="ml-initial">{spec.symbol.slice(0, 1) || '?'}</span>
                    )}
                    <div>
                      <h2>{spec.name || 'Token preview'}</h2>
                      <span>{spec.symbol || 'Ticker'}</span>
                    </div>
                  </div>
                  {owner ? (
                    <DraftAddress mint={mint} />
                  ) : (
                    <p>
                      Connect your wallet to generate a contract address ending in <strong>MKi</strong>.
                    </p>
                  )}
                  {main && <Row label="Opening market cap">30 SOL</Row>}
                  <Row label="Graduate at">{spec.reserve || '…'} SOL</Row>
                  <Row label={main ? 'Creator first buy' : 'Creator buy after launch'}>
                    {first ? first + ' SOL' : 'None'}
                  </Row>
                  {invalid && (
                    <p role="alert" className="ml-error">
                      {invalid}
                    </p>
                  )}
                  {withProfile && !plan && (
                    <ProfileUpload
                      owner={owner}
                      wallet={provider}
                      profile={invalid ? profile : normalize(profile)}
                      uri={spec.uri}
                      done={(uri) => update({ uri })}
                      invalid={!!invalid || status !== 'Verified' || mode !== modes[0]}
                      locked={blocked}
                      working={busy}
                    />
                  )}
                  {!plan && (
                    <button className="ml-primary" onClick={() => start('Launch')} disabled={!canPrepare}>
                      <Play size={16} />
                      {preview
                        ? 'Awaiting guard upgrade'
                        : mode !== modes[0]
                          ? 'Failed scenario · launch blocked'
                          : withProfile && !spec.uri
                            ? 'Upload profile before launch'
                            : 'Simulate ' + network + ' launch'}
                    </button>
                  )}
                  {owner && (
                    <small className="ml-caption">Review the SOL cost of each step before signing.</small>
                  )}
                </section>
                <details className="ml-card ml-advanced">
                  <summary>Advanced checks</summary>
                  {!invalid && (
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
                  <button className="ml-save" disabled={!!invalid} onClick={downloadSpec}>
                    <Download size={15} />
                    Save launch specification
                  </button>
                </details>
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
                  <h2>
                    {plan.action === 'Configure'
                      ? '1. Set up the curve'
                      : plan.action === 'Launch' && plan.first
                        ? '2. Launch and buy'
                        : 'Review ' + plan.action.toLowerCase()}
                  </h2>
                  <span className="ml-tag">{label} simulation</span>
                </div>
                <p>
                  {plan.action === 'Configure'
                    ? 'This pays for the curve settings only. The setup deposit stays on-chain if you stop. Your token opens for trading only when the next transaction creates it and completes your buy.'
                    : plan.action === 'Launch'
                      ? plan.first
                        ? 'The mint, pool and creator purchase succeed together. If the purchase fails, the launch rolls back. Network fees still apply.'
                        : 'Creates the mint and opens the pool without a creator buy.'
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
                {!plan.claim && plan.terms.version >= 2 && <RewardRates rates={plan.terms} />}
                {plan.claim && (
                  <>
                    <Row label="Creator payout">{display(plan.claim.amount, 9)} SOL</Row>
                    <Row label="Recipient">{plan.actor}</Row>
                    {plan.claim.position && <Row label="Locked position">{plan.claim.position}</Row>}
                    {!!plan.deposit && <Row label="New token account deposit">{amounts(plan.deposit)}</Row>}
                  </>
                )}
                {(plan.action === 'Launch' || plan.action === 'Configure') && (
                  <>
                    <Row label="Fixed units">{fmt(plan.terms.units)}</Row>
                    <Row label="Target">{sol(plan.terms.threshold)} SOL</Row>
                    <Row label="Pre-bond shares">
                      {plan.terms.creatorPct}% / {100 - plan.terms.creatorPct}%
                    </Row>
                    <Row label="Permanent lock">100%</Row>
                    <Row label="Metadata URL">{plan.terms.uri || 'Empty'}</Row>
                    {plan.first && (
                      <>
                        <Row label="Creator first buy">{display(plan.first.input, 9)} SOL</Row>
                        <Row label="Creator receives">
                          {display(plan.first.output, 6)} {plan.terms.symbol}
                        </Row>
                        {plan.action === 'Launch' && (
                          <Row label="Temporary deposit · returned">{amounts(plan.first.rent)}</Row>
                        )}
                      </>
                    )}
                    <MintAddress address={plan.terms.mint} />
                  </>
                )}
                <Row label="Network">Solana {network}</Row>
                <details>
                  <summary>Addresses and verification</summary>
                  <Row label="Launch guard">{chain.program}</Row>
                  <Row label="Payer">{plan.actor}</Row>
                  <Row label="Partner">{plan.terms.partner}</Row>
                  <Row label="Mint">{plan.terms.mint}</Row>
                  <Row label="Curve">{plan.terms.pool}</Row>
                  <Row label="Config">{plan.terms.config}</Row>
                  <Row label="Compute">{fmt(plan.compute)} CU</Row>
                  <p>Specification SHA-256</p>
                  <code>{plan.hash}</code>
                </details>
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
                <Row label="Network fee">{amounts(plan.fee)}</Row>
                <Row label={plan.debit < 0 ? 'Net SOL received after fee' : 'Simulated debit incl. fee'}>
                  {amounts(Math.abs(plan.debit))}
                </Row>
                {main && <p>Network fees can apply even when a transaction fails.</p>}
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
            <details className="ml-card ml-find" open={!main || undefined}>
              <summary>Find a launch</summary>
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
                {last && (!main || (!!sig && sig !== last)) && (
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
            </details>
          )}
          <Verification verified={status === 'Verified'} generation={generation} />
        </main>
        {footer}
      </div>
    </div>
  )
}
