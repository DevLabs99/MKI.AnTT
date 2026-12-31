import { useEffect, useState } from 'react'
import { Check, Copy, RefreshCw } from 'lucide-react'
import { Keypair } from '@solana/web3.js'
import { suffix } from './mint.ts'

export function useMint(owner: string) {
  const [attempt, retry] = useState(0)
  const [draft, update] = useState<{
    owner: string
    attempt: number
    key?: Keypair
    failed?: boolean
    tries?: number
  }>()
  const ready = draft?.owner === owner && draft.attempt === attempt && !!draft.key
  useEffect(() => {
    if (!owner || ready) return
    let done = false
    const workers: Worker[] = []
    const counts: number[] = []
    const stop = () => {
      done = true
      workers.forEach((w) => w.terminate())
    }
    const fail = () => {
      if (done) return
      stop()
      update({ owner, attempt, failed: true })
    }
    const start = () => {
      try {
        const count = Math.min(3, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)))
        for (let i = 0; i < count; i++) {
          const w = new Worker(new URL('./mint.worker.ts', import.meta.url), { type: 'module' })
          workers.push(w)
          w.onmessage = ({ data }) => {
            if (done) {
              data.secret?.fill(0)
              return
            }
            if (data.failed) {
              fail()
              return
            }
            if (data.tried) {
              counts[i] = data.tried
              update({ owner, attempt, tries: counts.reduce((s, n) => s + n, 0) })
              return
            }
            try {
              const key = Keypair.fromSecretKey(new Uint8Array(data.secret))
              if (!String(key.publicKey).endsWith(suffix)) throw Error()
              stop()
              update({ owner, attempt, key })
            } catch {
              fail()
            } finally {
              data.secret?.fill(0)
            }
          }
          w.onerror = fail
          w.onmessageerror = fail
          w.postMessage('start')
        }
      } catch {
        fail()
      }
    }
    const timer = window.setTimeout(start, 50)
    return () => {
      window.clearTimeout(timer)
      stop()
    }
  }, [owner, attempt, ready])
  const current = draft?.owner === owner && draft.attempt === attempt ? draft : undefined
  return {
    key: current?.key,
    failed: current?.failed,
    tries: current?.tries,
    reset: () => {
      update(undefined)
      retry((n) => n + 1)
    },
  }
}
export function MintAddress({ address, preview = false }: { address: string; preview?: boolean }) {
  const [copied, set] = useState('')
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => set(''), 2400)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address)
      set('Copied')
    } catch {
      set('Select address to copy')
    }
  }
  return (
    <section className="ml-mint" aria-label="Token contract address">
      <div>
        <b>Contract address</b>
        <button type="button" onClick={copy} aria-label="Copy contract address">
          {copied === 'Copied' ? <Check size={14} /> : <Copy size={14} />}
          {copied || 'Copy'}
        </button>
      </div>
      <code dir="ltr">
        {address.endsWith(suffix) ? (
          <>
            {address.slice(0, -suffix.length)}
            <strong>{suffix}</strong>
          </>
        ) : (
          address
        )}
      </code>
      {preview && <small>Generated in this tab. Refreshing before launch changes the address.</small>}
    </section>
  )
}
export function DraftAddress({ mint }: { mint: ReturnType<typeof useMint> }) {
  if (mint.key) return <MintAddress preview address={String(mint.key.publicKey)} />
  return (
    <section className="ml-mint" role="status">
      <div>
        <b>Contract address</b>
        {mint.failed ? (
          <button onClick={mint.reset} type="button">
            <RefreshCw size={14} />
            Retry
          </button>
        ) : (
          <strong>…{suffix}</strong>
        )}
      </div>
      <small>
        {mint.failed
          ? 'Address generation stopped. Retry to continue.'
          : 'Generating locally ' +
            (mint.tries ? '· ' + mint.tries.toLocaleString('en-US') + ' checked' : '…')}
      </small>
    </section>
  )
}
