import { asset } from './asset'
import { useState, useEffect } from 'react'
import { loadCompiler } from './vendor/rattlec.js'
import './proof-studio.css'

type Card = { name: string; address: string; source?: string; verifiedSlot?: number }
const shared = import.meta.env?.VITE_TEAM_CATALOGUE === '1' && location.protocol !== 'file:'
const defaults: Card[] = [
  { name: 'unlock.rt', address: 'AFTvzSSvefzUSKLEouedr2RBiitVyoeoAx5h16n6JnkC' },
  { name: 'counter.rt', address: '2Nxj6HWnyw6cjD7UMoTQgEgKguBGyoc2o4RMksbqmJPS' },
  { name: 'amm.rt', address: 'BJVFp5v9PL6UNFA9y3cWFicgdS76M1dU7QtN3FMxEPsq' },
  { name: 'bonding_curve.rt', address: '9omF6fdqVGj82BwMiZXsLF4191y3AVqG5ZDFUtsR6QQS' },
]
const key = 'mki.devnet.1'
const load = (): Card[] => {
  try {
    const x = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(x) ? x : []
  } catch {
    return []
  }
}
async function sha(bytes: Uint8Array) {
  const d = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

async function chain(card: Card) {
  const { Connection, PublicKey } = await import('@solana/web3.js')
  const rpc = new Connection('https://api.devnet.solana.com', {
    commitment: 'confirmed',
    disableRetryOnRateLimit: true,
  })
  const program = new PublicKey(card.address)
  const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
  const [pd] = PublicKey.findProgramAddressSync([program.toBuffer()], loader)
  const record = await rpc.getMultipleAccountsInfoAndContext([program, pd])
  const [account, body] = record.value
  if (
    !account?.executable ||
    !body ||
    !account.owner.equals(loader) ||
    !body.owner.equals(loader) ||
    account.data.length !== 36 ||
    account.data.readUInt32LE(0) !== 2 ||
    !pd.equals(new PublicKey(account.data.subarray(4))) ||
    body.data.length < 45 ||
    body.data.readUInt32LE(0) !== 3 ||
    body.data[12] > 1
  )
    throw Error('No upgradeable devnet program at this address')
  const bytes = new Uint8Array(body.data.subarray(45))
  const authority = body.data[12] === 1 ? new PublicKey(body.data.subarray(13, 45)).toBase58() : null
  const latest = body.data.readBigUInt64LE(4).toString()
  const { examples, lib } = await (await fetch(asset('/engine/examples.json'))).json()
  const source = card.source ?? examples[card.name]
  if (typeof source !== 'string') throw Error('Source unavailable')
  const attempts = []
  for (const [version, path] of [
    ['0.4.0', 'rattlec'],
    ['0.1.0', 'rattle_svm-0.1.0'],
  ]) {
    const compiler = await loadCompiler(
      await (await fetch(asset('/engine/' + path + '.wasm'))).arrayBuffer(),
    )
    const name = 'examples/' + card.name
    const build = compiler.compileFiles(name, { ...lib, [name]: source })
    if (!build.ok) {
      attempts.push({ version, error: build.error })
      continue
    }
    const elf = build.so as Uint8Array
    let i = 0
    while (i < elf.length && elf[i] === bytes[i]) i++
    if (i === elf.length) while (i < bytes.length && bytes[i] === 0) i++
    const match = i >= elf.length && i === bytes.length
    attempts.push({
      version,
      match,
      sha256: await sha(elf),
      size: elf.length,
      firstDifference: match ? null : i,
      zeroPadding: match ? bytes.length - elf.length : undefined,
    })
    if (match) break
  }
  const matched = attempts.find((x) => x.match)
  return {
    cluster: 'devnet',
    slot: record.context.slot,
    checkedAt: new Date().toISOString(),
    program: card.address,
    programData: pd.toBase58(),
    authority,
    lastUpgrade: latest,
    sourceHash: await sha(new TextEncoder().encode(source)),
    deployedSize: bytes.length,
    sha256: await sha(bytes),
    compiler: matched?.version,
    attempts,
    card: { ...card, source },
  }
}
type RecordResult = Awaited<ReturnType<typeof chain>>
function save(name: string, record: unknown) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }))
  a.download = name + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1500)
}
export async function readGithub(path: string) {
  const url = new URL(path)
  if (url.username || url.password || url.port || url.protocol !== 'https:')
    throw Error('Use a public HTTPS GitHub file')
  const parts = url.pathname.slice(1).split('/')
  if (url.hostname === 'github.com' && parts[2] === 'blob') parts.splice(2, 1)
  else if (url.hostname !== 'raw.githubusercontent.com') throw Error('Paste a GitHub blob or raw file URL')
  if (parts.length < 4 || parts.some((p) => !/^[-.\w]+$/.test(p)) || !parts.at(-1)?.endsWith('.rt'))
    throw Error('Expected a single .rt file')
  const resp = await fetch('https://raw.githubusercontent.com/' + parts.join('/'), {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(15000),
  })
  if (!resp.ok) throw Error('GitHub returned ' + resp.status)
  const data = await resp.blob()
  if (data.size > 131072) throw Error('Source exceeds 128 KiB')
  return { source: await data.text(), name: parts.at(-1)! }
}
export default function ProgramShelf() {
  const [team, sharedCards] = useState<Card[]>([])
  const [catalogueError, problem] = useState('')
  const [query, search] = useState(''),
    [cards, setCards] = useState<Card[]>([])
  const [busy, setBusy] = useState(''),
    [msg, say] = useState(''),
    [result, show] = useState<RecordResult>()
  const [address, enter] = useState(''),
    [url, paste] = useState(''),
    [source, edit] = useState(''),
    [filename, setName] = useState('program.rt')
  useEffect(() => {
    setCards(load())
    if (!shared) return
    fetch('/api/catalogue', { cache: 'no-store' })
      .then((r) => r.json())
      .then((rows) => {
        if (!Array.isArray(rows)) throw Error('Missing records')
        sharedCards(
          rows.filter(
            (c) =>
              typeof c.name === 'string' &&
              typeof c.source === 'string' &&
              typeof c.address === 'string' &&
              Number.isInteger(c.verifiedSlot),
          ),
        )
      })
      .catch(() => problem('Team catalogue unavailable. Local checks still work.'))
  }, [])
  async function submit() {
    if (
      !result?.compiler ||
      !shared ||
      !confirm(
        'Send this program’s full source and address to the team for review? Approved entries are visible to the whole catalogue.',
      )
    )
      return
    setBusy('submit')
    say('')
    try {
      const response = await fetch('/api/catalogue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(result.card),
      })
      const reply = await response.json()
      if (!response.ok || !reply.pending) throw Error(reply.error || 'Submission failed')
      say('Queued for review · ' + reply.id)
    } catch (e) {
      say(String(e))
    } finally {
      setBusy('')
    }
  }
  function write(items: Card[]) {
    localStorage.setItem(key, JSON.stringify(items))
    setCards(items)
  }
  async function verify(card: Card, add = false) {
    setBusy(card.address)
    say('')
    show(undefined)
    try {
      if (!/^[a-zA-Z0-9_-]+\.rt$/.test(card.name) || card.name.length > 88)
        throw Error('Use a plain .rt filename')
      const r = await chain(card)
      show(r)
      if (add && r.compiler) {
        write([r.card, ...load().filter((x) => x.address !== card.address)].slice(0, 32))
        say('Saved to this browser. Export the receipt to share it.')
      }
    } catch (e) {
      say(String(e) + ' · Check your inputs and retry. Public RPCs can rate-limit requests.')
    } finally {
      setBusy('')
    }
  }
  async function fromGithub() {
    try {
      setBusy('github')
      say('')
      const v = await readGithub(url)
      setName(v.name)
      edit(v.source)
    } catch (e) {
      say(String(e))
    } finally {
      setBusy('')
    }
  }
  return (
    <section className="proof-room">
      <div className="p-strip">
        <b>Explore devnet</b>
        <input
          placeholder="Filter program or address"
          aria-label="Filter devnet records"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      <p>
        Rebuild a program and compare its executable bytes at one confirmed slot. An upgrade can change the
        result.
      </p>
      {catalogueError && <p role="status">{catalogueError}</p>}
      {[...cards, ...team, ...defaults]
        .filter((c) => (c.name + ' ' + c.address).toLowerCase().includes(query.toLowerCase()))
        .map((c, i) => (
          <div className="p-strip" key={c.address + i}>
            <div>
              <b>{c.name}</b> ·{' '}
              {c.verifiedSlot ? 'Team · slot ' + c.verifiedSlot : c.source ? 'Local' : 'Upstream'}
              <br />
              <a
                href={'https://explorer.solana.com/address/' + c.address + '?cluster=devnet'}
                target="_blank"
                rel="noreferrer"
              >
                {c.address} ↗
              </a>
            </div>
            <span>
              <button disabled={!!busy} onClick={() => verify(c)}>
                {busy === c.address ? 'Reading…' : 'Recheck'}
              </button>
              {c.source && !c.verifiedSlot && (
                <button disabled={!!busy} onClick={() => write(cards.filter((x) => x !== c))}>
                  Remove
                </button>
              )}
            </span>
          </div>
        ))}
      <details>
        <summary>Add a program to this browser</summary>
        <p>
          Provide a devnet address and its source. Only byte matches enter your local list. Anyone importing
          an exported record must check it afresh.
        </p>
        <div className="p-row">
          <input
            placeholder="Devnet program ID"
            aria-label="Devnet program to add"
            value={address}
            onChange={(e) => enter(e.target.value.trim())}
          />
          <input
            placeholder="GitHub .rt URL"
            aria-label="GitHub source URL"
            value={url}
            onChange={(e) => paste(e.target.value.trim())}
          />
          <button disabled={!!busy || !url} onClick={fromGithub}>
            Load GitHub file
          </button>
        </div>
        <input aria-label="Source filename" value={filename} onChange={(e) => setName(e.target.value)} />
        <textarea
          style={{ minHeight: 140 }}
          aria-label="Devnet source"
          value={source}
          placeholder="Paste Rattle source or load a .rt file above"
          onChange={(e) => edit(e.target.value)}
          maxLength={131072}
        />
        <div className="p-row">
          <button
            disabled={!!busy || !address || !source}
            onClick={() => verify({ name: filename, address, source }, true)}
          >
            Verify & save
          </button>
          <label>
            Import receipt{' '}
            <input
              type="file"
              accept=".json"
              onChange={async (e) => {
                try {
                  const f = e.target.files?.[0]
                  if (!f) return
                  if (f.size > 500000) throw Error('File too large')
                  const { card } = JSON.parse(await f.text())
                  if (
                    !card ||
                    ![card.name, card.source, card.address].every((v) => typeof v === 'string') ||
                    card.source.length > 131072
                  )
                    throw Error('Invalid record')
                  enter(card.address)
                  edit(card.source)
                  setName(card.name)
                  say('Loaded a draft. Review the source before verification.')
                } catch (e) {
                  say(String(e))
                }
              }}
            />
          </label>
        </div>
      </details>
      {msg && <p role="status">{msg}</p>}
      {result && (
        <div className="p-result">
          <b>
            {result.compiler ? 'Byte match · ' + result.compiler : 'No matching build'} · slot {result.slot}
          </b>
          <code>{result.program}</code>
          <details>
            <summary>Authority, digests & builds</summary>
            <pre>{JSON.stringify({ ...result, card: undefined }, null, 2)}</pre>
          </details>
          <button onClick={() => save('MKI-' + result.card.name, result)}>Export receipt ↓</button>
          {shared && result.compiler && (
            <button disabled={!!busy} onClick={submit}>
              Submit to team
            </button>
          )}
        </div>
      )}
    </section>
  )
}
