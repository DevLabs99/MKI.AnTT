import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, ImagePlus, Link2, Upload, Trash2 } from 'lucide-react'
import { picture, readProfile, isProfile, type Details, type Profile } from './profile.ts'
import { sol } from './policy.ts'
import { uploadPlan, upload, type Upload as UploadPlan } from './upload.ts'
import { useLaunch } from './context.ts'
import type { Wallet } from './client.ts'

export function Artwork({
  value,
  change,
  lock,
  processing,
  alert,
  external,
  reset,
}: {
  value: Details
  change: (v: Partial<Details>) => void
  lock: boolean
  processing: (yes: boolean) => void
  alert: (s: string) => void
  external: boolean
  reset: () => void
}) {
  const input = useRef<HTMLInputElement>(null),
    busy = useRef(false)
  const [over, highlight] = useState(false),
    [issue, setIssue] = useState('')
  const pick = async (files: FileList | null) => {
    if (lock || busy.current || external || !files?.length) return
    setIssue('')
    alert('')
    busy.current = true
    processing(true)
    try {
      if (files.length !== 1) throw Error('Drop one token image at a time.')
      const image = await picture(files[0])
      change({ image })
    } catch (e) {
      setIssue(e instanceof Error ? e.message : 'Image unavailable.')
    } finally {
      if (input.current) input.current.value = ''
      busy.current = false
      processing(false)
    }
  }
  return (
    <div className="ml-profile">
      <div className="ml-profile-title">
        <b>Token profile</b>
        <small>Optional</small>
      </div>
      {external ? (
        <p>Custom metadata URL selected. Clear it to add new artwork and links.</p>
      ) : (
        <>
          <input
            type="file"
            aria-label="Token image file"
            hidden
            accept="image/png,image/jpeg,image/webp"
            ref={input}
            onChange={(e) => void pick(e.target.files)}
          />
          <div
            className={'ml-drop' + (over ? ' over' : '')}
            onDragOver={(e) => {
              e.preventDefault()
              if (!lock) highlight(true)
            }}
            onDragLeave={() => highlight(false)}
            onDrop={(e) => {
              e.preventDefault()
              highlight(false)
              void pick(e.dataTransfer.files)
            }}
          >
            <button
              className="ml-drop-pick"
              disabled={lock}
              type="button"
              onClick={() => input.current?.click()}
            >
              {value.image ? (
                <img src={'data:image/webp;base64,' + value.image} alt="Token preview" />
              ) : (
                <ImagePlus size={29} />
              )}
              <span>
                <b>{value.image ? 'Replace artwork' : 'Drop token image or browse'}</b>
                <small>
                  {value.image
                    ? Math.ceil(atob(value.image).length / 1024) + ' KB · Preview of public artwork'
                    : 'PNG, JPG or WebP · up to 5 MB'}
                </small>
              </span>
            </button>
            {!!value.image && (
              <button
                type="button"
                aria-label="Remove artwork"
                disabled={lock}
                onClick={() => {
                  setIssue('')
                  change({ image: '' })
                }}
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
          {issue && (
            <p className="ml-error" role="alert">
              {issue}
            </p>
          )}
          <label>
            Description
            <textarea
              rows={2}
              value={value.description}
              maxLength={280}
              placeholder="What are you launching?"
              onChange={(e) => change({ description: e.target.value })}
            />
          </label>
          <label>
            Website
            <input
              type="text"
              autoComplete="off"
              value={value.website}
              placeholder="https://yourproject.com"
              onChange={(e) => change({ website: e.target.value })}
              maxLength={240}
            />
          </label>
          <div className="ml-pair">
            <label>
              X / Twitter
              <input
                autoComplete="off"
                value={value.twitter}
                placeholder="@handle or link"
                maxLength={240}
                onChange={(e) => change({ twitter: e.target.value })}
              />
            </label>
            <label>
              Telegram
              <input
                autoComplete="off"
                value={value.telegram}
                placeholder="t.me/channel"
                maxLength={240}
                onChange={(e) => change({ telegram: e.target.value })}
              />
            </label>
          </div>
          {Object.values(value).some(Boolean) && (
            <button
              className="ml-clear"
              type="button"
              disabled={lock}
              onClick={() => {
                setIssue('')
                reset()
              }}
            >
              Clear token profile
            </button>
          )}
        </>
      )}
    </div>
  )
}
export function ProfileUpload({
  profile,
  owner,
  wallet,
  uri,
  done,
  locked,
  invalid,
  working,
}: {
  profile: Profile
  owner: string
  wallet?: Wallet
  uri: string
  done: (uri: string) => void
  locked: boolean
  invalid: boolean
  working: (b: boolean) => void
}) {
  const client = useLaunch(),
    network = client.chain.name
  const [plan, show] = useState<UploadPlan>(),
    [error, alert] = useState(''),
    [task, note] = useState('')
  const inFlight = useRef(false)
  const title = useRef<HTMLDivElement>(null)
  useEffect(() => {
    show(undefined)
    alert('')
  }, [
    profile.name,
    profile.symbol,
    profile.image,
    profile.description,
    profile.website,
    profile.twitter,
    profile.telegram,
    owner,
  ])
  const run = async () => {
    if (!wallet || locked || invalid || inFlight.current) return
    inFlight.current = true
    working(true)
    alert('')
    try {
      note('Checking ' + network + ' record')
      if (!plan) {
        const next = await uploadPlan(owner, profile, client)
        if (!next.steps.length) done(next.uri)
        else show(next)
      } else {
        const url = await upload(plan, profile, wallet, note, client)
        done(url)
        show(undefined)
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Unable to upload. Retry the same details.')
      show(undefined)
    } finally {
      inFlight.current = false
      note('')
      working(false)
      title.current?.scrollIntoView({ block: 'nearest' })
    }
  }
  return (
    <div className="ml-publish" ref={title}>
      {uri ? (
        <>
          <b>
            <Check size={15} /> Token profile verified
          </b>
          <a href={uri} target="_blank" rel="noreferrer">
            View public JSON <ArrowUpRight size={13} />
          </a>
        </>
      ) : (
        <>
          <b>
            <Upload size={15} /> Publish token profile
          </b>
          <p>
            Images and links are public on Solana {network}. A sealed record cannot be edited or refunded.
            Only upload content you can share.
          </p>
          {plan && (
            <div className="ml-public-review">
              <span>
                Record deposit <strong>{sol(BigInt(plan.deposit))} SOL</strong>
              </span>
              <span>
                {plan.steps.length} transaction{plan.steps.length === 1 ? '' : 's'}{' '}
                <strong>{sol(BigInt(plan.fee))} SOL fees</strong>
              </span>
              <span>
                Total {client.main ? 'mainnet' : 'test'} SOL{' '}
                <strong>{sol(BigInt(plan.fee + plan.deposit))}</strong>
              </span>
              <details>
                <summary>Review record and links</summary>
                <code>{plan.record}</code>
                {[profile.website, profile.twitter, profile.telegram].filter(Boolean).map((s, i) => (
                  <p key={i}>{s}</p>
                ))}
              </details>
              <p>
                Approve the upload in your wallet. Creating the token is a separate step. If interrupted,
                retry with the same profile.
              </p>
            </div>
          )}
          {error && (
            <p className="ml-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" disabled={!owner || locked || invalid || !!task} onClick={() => void run()}>
            {task ||
              (!owner
                ? 'Connect wallet to upload'
                : plan
                  ? 'Sign & upload to ' + network
                  : 'Review upload')}
          </button>
          {plan && !task && (
            <button type="button" className="ml-clear" onClick={() => show(undefined)}>
              Cancel upload
            </button>
          )}
        </>
      )}
    </div>
  )
}
export function TokenProfile({ uri, name, symbol }: { uri: string; name: string; symbol: string }) {
  const [details, set] = useState<Awaited<ReturnType<typeof readProfile>>>()
  const [error, alert] = useState(''),
    [readAgain, retry] = useState(0)
  useEffect(() => {
    let active = true
    if (isProfile(uri))
      void readProfile(uri, name, symbol)
        .then((r) => {
          if (active) set(r)
        })
        .catch((e) => {
          if (active) alert(e.message)
        })
    return () => {
      active = false
    }
  }, [uri, name, symbol, readAgain])
  if (!uri) return null
  return (
    <div className="ml-public-profile">
      {details ? (
        <>
          <div className="ml-profile-data">
            {details.image && (
              <img alt={symbol + ' token'} src={details.image} referrerPolicy="no-referrer" />
            )}
            <div>
              {details.description && <p>{details.description}</p>}
              <div className="ml-links">
                {(
                  [
                    ['Website', details.website],
                    ['X', details.twitter],
                    ['Telegram', details.telegram],
                  ] as const
                ).map(
                  ([label, url]) =>
                    url && (
                      <a href={url} key={label} rel="noopener noreferrer nofollow ugc" target="_blank">
                        {label} <ArrowUpRight size={13} />
                      </a>
                    ),
                )}
              </div>
            </div>
          </div>
        </>
      ) : isProfile(uri) ? (
        <p>
          {error || 'Reading token profile…'}{' '}
          {error && (
            <button
              type="button"
              onClick={() => {
                alert('')
                retry((i) => i + 1)
              }}
            >
              Retry
            </button>
          )}
        </p>
      ) : null}
      <a href={uri} target="_blank" rel="noopener noreferrer nofollow ugc">
        <Link2 size={13} /> {isProfile(uri) ? 'Token metadata' : 'External metadata'} ↗
      </a>
    </div>
  )
}
