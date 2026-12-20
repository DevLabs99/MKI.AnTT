import { Buffer } from 'buffer'
import {
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
  SYSVAR_CLOCK_PUBKEY,
  SYSVAR_RENT_PUBKEY,
  Connection,
  type AccountMeta,
} from '@solana/web3.js'

export const genesis = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
const CHUNK = 900
export type Wallet = {
  publicKey: PublicKey | null
  connect: () => Promise<unknown>
  signTransaction?: (tx: Transaction) => Promise<Transaction>
  signAllTransactions?: (txs: Transaction[]) => Promise<Transaction[]>
}
export type Binary = { hash: string; so: Uint8Array }
export type Mode = 'deploy' | 'upgrade' | 'invoke' | 'transfer' | 'close'
export type Form = {
  mode: Mode
  target: string
  recipient: string
  hex: string
  accounts: string
  extra: number
}
export type RecordTx = {
  step: string
  signature: string
  expires: number
  state: 'pending' | 'confirmed' | 'failed'
  slot?: number
}
export type Journal = {
  mode: Mode
  uploadMode?: Mode
  genesis: string
  hash: string
  payer: string
  target: string
  buffer: string
  recipient: string
  capacity: number
  txs: RecordTx[]
}
export type Plan = {
  journal: Journal
  cost: number
  balance: number
  count: number
  program?: Keypair
  buffer?: Keypair
  invocation?: TransactionInstruction
  previous?: string
  rent: number
  programRent: number
}
const pda = (id: PublicKey) => PublicKey.findProgramAddressSync([id.toBuffer()], loader)[0]
function meta(pubkey: PublicKey, isWritable = false, isSigner = false) {
  return { pubkey, isWritable, isSigner }
}
const u32 = (n: number) => {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n)
  return b
}
const u64 = (n: number) => {
  const b = Buffer.alloc(8)
  b.writeBigUInt64LE(BigInt(n))
  return b
}
const ix = (tag: number, keys: AccountMeta[], ...data: Buffer[]) =>
  new TransactionInstruction({ programId: loader, keys, data: Buffer.concat([u32(tag), ...data]) })
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// Pace all requests on the same connection, including concurrent rent quotes.
// An explicit 429 can only replay the identical RPC payload. A transport
// failure after a send still goes through the journal for reconciliation.
export function pacedFetch(
  send: typeof fetch = globalThis.fetch.bind(globalThis),
  sleep: (ms: number) => Promise<unknown> = wait,
  now: () => number = Date.now,
): typeof fetch {
  let next = 0
  let turn = Promise.resolve()
  return async (url, options) => {
    for (let attempt = 0; ; attempt++) {
      const ready = turn.then(async () => {
        const delay = next - now()
        if (delay > 0) await sleep(delay)
        next = now() + 375
      })
      turn = ready.catch(() => {})
      await ready
      const timeout = AbortSignal.timeout(20000)
      const response = await send(url, {
        ...options,
        redirect: 'error',
        signal: options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      })
      if (response.status !== 429 || attempt >= 4) return response
      const retry = response.headers.get('retry-after')
      const requested =
        retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry || '') - now()
      if (requested > 30000) return response
      next = Math.max(next, now() + Math.max(requested || 0, 2000 * 2 ** attempt))
      await response.body?.cancel()
    }
  }
}
export function devnetConnection() {
  return new Connection('https://api.devnet.solana.com', {
    commitment: 'confirmed',
    fetch: pacedFetch(),
    disableRetryOnRateLimit: true,
  })
}
const digest = async (bytes: Uint8Array) =>
  Buffer.from(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))).toString('hex')
const signer = (wallet: Wallet, payer: string) => {
  if (wallet.publicKey?.toBase58() !== payer) throw Error('Wallet changed. Reconnect and review again.')
  return new PublicKey(payer)
}
async function guard(rpc: Connection) {
  if ((await rpc.getGenesisHash()) !== genesis) throw Error('Stopped. This RPC is not Solana devnet.')
}
function encodeSignature(b: Buffer) {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  let n = BigInt('0x' + b.toString('hex')),
    out = ''
  while (n) {
    out = alphabet[Number(n % 58n)] + out
    n /= 58n
  }
  for (const byte of b) {
    if (byte) break
    out = '1' + out
  }
  return out
}
export async function inspect(rpc: Connection, target: string, build: Binary, minContextSlot = 0) {
  await guard(rpc)
  const id = new PublicKey(target),
    data = pda(id)
  const {
    context,
    value: [program, account],
  } = await rpc.getMultipleAccountsInfoAndContext([id, data], { commitment: 'confirmed', minContextSlot })
  if (
    !program?.executable ||
    !program.owner.equals(loader) ||
    program.data.length !== 36 ||
    program.data.readUInt32LE(0) !== 2 ||
    !data.equals(new PublicKey(program.data.subarray(4))) ||
    !account?.owner.equals(loader) ||
    account.data.length < 45 ||
    account.data.readUInt32LE(0) !== 3 ||
    account.data[12] > 1
  )
    throw Error('No loader-v3 program and matching ProgramData account found.')
  const bytes = account.data.subarray(45)
  const hash = await digest(bytes.subarray(0, build.so.length))
  const matches =
    bytes.length >= build.so.length &&
    hash === build.hash &&
    bytes.subarray(build.so.length).every((b) => b === 0)
  return {
    program: target,
    programData: data.toBase58(),
    observedSlot: context.slot,
    deployedSlot: Number(account.data.readBigUInt64LE(4)),
    authority: account.data[12] === 1 ? new PublicKey(account.data.subarray(13, 45)).toBase58() : null,
    capacity: bytes.length,
    buildBytes: build.so.length,
    buildHash: build.hash,
    accountHash: await digest(bytes),
    matches,
  }
}
async function bufferBytes(rpc: Connection, id: PublicKey, payer: PublicKey, size: number, slot = 0) {
  const a = await rpc.getAccountInfo(id, { commitment: 'confirmed', minContextSlot: slot })
  if (
    !a ||
    !a.owner.equals(loader) ||
    a.data.length !== 37 + size ||
    a.data.readUInt32LE(0) !== 1 ||
    a.data[4] !== 1 ||
    !new PublicKey(a.data.subarray(5, 37)).equals(payer)
  )
    throw Error('No matching funded buffer. Check the last signature and program before starting again.')
  return a.data.subarray(37)
}
function writes(buffer: PublicKey, payer: PublicKey, so: Uint8Array, uploaded?: Buffer) {
  const rows = []
  for (let i = 0; i < so.length; i += CHUNK) {
    const part = Buffer.from(so.subarray(i, i + CHUNK))
    if (uploaded?.subarray(i, i + part.length).equals(part)) continue
    rows.push({
      step: 'Write ' + i,
      tx: new Transaction().add(
        ix(1, [meta(buffer, true), meta(payer, false, true)], u32(i), u64(part.length), part),
      ),
    })
  }
  return rows
}
function invocation(form: Form, id: PublicKey, payer: PublicKey) {
  const value = form.hex.replace(/\s/g, '')
  if (!/^(?:[0-9a-fA-F]{2}){0,900}$/.test(value)) throw Error('Use 0 to 900 complete hex bytes.')
  const rows = form.accounts.trim() ? form.accounts.trim().split(/\r?\n/) : []
  if (rows.length > 24) throw Error('Use at most 24 instruction accounts.')
  const keys = rows.map((row) => {
    const [address, flag = 'r', ...extra] = row.trim().split(/\s+/)
    if (extra.length || !['r', 'w', 's', 'ws'].includes(flag))
      throw Error('Use one account per line with r, w, s or ws.')
    const key = address === 'payer' ? payer : new PublicKey(address)
    if (flag.includes('s') && !key.equals(payer)) throw Error('Only the connected wallet can sign.')
    if (key.equals(payer) && flag !== 'ws')
      throw Error('The fee payer is always a writable signer. Mark it ws explicitly.')
    return meta(key, flag.includes('w'), flag.includes('s'))
  })
  const ins = new TransactionInstruction({ programId: id, data: Buffer.from(value, 'hex'), keys })
  const check = new Transaction({ feePayer: payer, recentBlockhash: genesis }).add(ins)
  if (check.serialize({ requireAllSignatures: false }).length > 1232)
    throw Error('Instruction exceeds the packet limit.')
  return ins
}
export async function reconcile(rpc: Connection, j: Journal) {
  await guard(rpc)
  const pending = j.txs.filter((x) => x.state === 'pending')
  if (!pending.length) return
  if (pending.length > 256) throw Error('Too many pending signatures.')
  const { value } = await rpc.getSignatureStatuses(
    pending.map((x) => x.signature),
    { searchTransactionHistory: true },
  )
  const height = await rpc.getBlockHeight('finalized')
  pending.forEach((x, i) => {
    const status = value[i]
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') {
      x.state = status.err ? 'failed' : 'confirmed'
      x.slot = status.slot
    } else if (!status && height > x.expires) x.state = 'failed'
  })
  if (pending.some((x) => x.state === 'pending'))
    throw Error(
      'A transaction is still pending. Wait for confirmation or blockhash expiry before retrying.',
    )
}
export async function review(
  rpc: Connection,
  payer: PublicKey,
  build: Binary,
  form: Form,
  resume?: Journal,
): Promise<Plan> {
  await guard(rpc)
  if (!build.so.length || build.so.length > 524288 || (await digest(build.so)) !== build.hash)
    throw Error('Invalid build or digest.')
  const { mode } = form,
    address = payer.toBase58()
  const loading = mode === 'deploy' || mode === 'upgrade'
  if (resume) {
    if (
      !['deploy', 'upgrade'].includes(resume.uploadMode ?? '') ||
      (!loading && mode !== 'close') ||
      (loading && resume.uploadMode !== mode) ||
      resume.genesis !== genesis ||
      resume.hash !== build.hash ||
      resume.payer !== address ||
      !resume.buffer
    )
      throw Error('Resume requires the same wallet, operation and build.')
    await reconcile(rpc, resume)
    if (resume.txs.some((x) => x.state === 'confirmed' && ['deploy', 'upgrade', 'close'].includes(x.step)))
      throw Error('Final transaction already confirmed. Inspect the program instead.')
  } else if (mode === 'close') throw Error('Select a funded upload to close.')
  const program = mode === 'deploy' ? Keypair.generate() : undefined
  const id = program?.publicKey ?? new PublicKey(resume?.target || form.target)
  const target = id.toBase58()
  const buffer = loading && !resume ? Keypair.generate() : undefined
  const buf = buffer?.publicKey ?? (resume ? new PublicKey(resume.buffer) : undefined)
  const uploaded = resume ? await bufferBytes(rpc, buf!, payer, build.so.length) : undefined
  const capacity = resume?.capacity ?? build.so.length + form.extra
  if (!Number.isSafeInteger(capacity) || capacity < build.so.length || capacity > 1048576)
    throw Error('Check reserved upgrade space.')
  const current = mode !== 'deploy' && mode !== 'close' ? await inspect(rpc, target, build) : undefined
  if (current && mode !== 'invoke' && current.authority !== address)
    throw Error('This wallet does not hold upgrade authority.')
  if (mode === 'upgrade' && current!.capacity < build.so.length)
    throw Error('ProgramData capacity exceeded. Deploy to a new address or extend capacity first.')
  if (mode === 'invoke' && !current?.matches)
    throw Error('Invocation blocked. Compile the deployed build first.')
  let recipient = ''
  if (mode === 'transfer') {
    const next = new PublicKey(form.recipient)
    if (!PublicKey.isOnCurve(next.toBytes()) || next.equals(payer) || next.equals(SystemProgram.programId))
      throw Error('Enter a different wallet address that can sign.')
    recipient = next.toBase58()
  }
  const journal: Journal = {
    mode,
    uploadMode: resume?.uploadMode ?? (loading ? mode : undefined),
    genesis,
    hash: build.hash,
    payer: address,
    target,
    buffer: buf?.toBase58() || '',
    recipient,
    capacity: mode === 'upgrade' ? current!.capacity : capacity,
    txs: resume?.txs.map((x) => ({ ...x })) || [],
  }
  const sizes = [37 + build.so.length, 36, 45 + capacity]
  const [rent, programRent, dataRent] = loading
    ? await Promise.all(sizes.map((n) => rpc.getMinimumBalanceForRentExemption(n)))
    : [0, 0, 0]
  if (loading && ![rent, programRent, dataRent].every((x) => Number.isSafeInteger(x) && x > 0))
    throw Error('Rent quote unavailable.')
  const count = 1 + (buffer ? 1 : 0) + (loading ? writes(buf!, payer, build.so, uploaded).length : 0)
  const cost =
    (buffer ? rent : 0) +
    (program ? programRent + dataRent : 0) +
    (count + Number(!!buffer) + Number(!!program)) * 5000
  return {
    journal,
    program,
    buffer,
    invocation: mode === 'invoke' ? invocation(form, id, payer) : undefined,
    cost,
    count,
    balance: await rpc.getBalance(payer),
    rent,
    programRent,
    previous: current?.accountHash,
  }
}

export async function execute(
  rpc: Connection,
  wallet: Wallet,
  build: Binary,
  plan: Plan,
  save: (j: Journal) => void,
  progress: (s: string) => void,
) {
  const j = plan.journal
  const payer = signer(wallet, j.payer),
    id = new PublicKey(j.target),
    buf = j.buffer ? new PublicKey(j.buffer) : undefined
  if (j.hash !== (await digest(build.so)) || build.hash !== j.hash || j.genesis !== genesis)
    throw Error('Build changed. Review again.')
  if (plan.balance < plan.cost) throw Error('Insufficient test SOL for the estimated maximum cost.')
  await guard(rpc)
  let slot = 0
  async function batch(items: { step: string; tx: Transaction; key?: Keypair }[]) {
    await guard(rpc)
    signer(wallet, j.payer)
    const { blockhash, lastValidBlockHeight } = await rpc.getLatestBlockhash('confirmed')
    const messages = items.map(({ tx, key }) => {
      tx.feePayer = payer
      tx.recentBlockhash = blockhash
      if (key) tx.partialSign(key)
      return Buffer.from(tx.serializeMessage())
    })
    progress('Review in wallet · ' + items[0].step + (items.length > 1 ? ' × ' + items.length : ''))
    const txs = items.map((x) => x.tx)
    const signed =
      wallet.signAllTransactions && (txs.length > 1 || !wallet.signTransaction)
        ? await wallet.signAllTransactions(txs)
        : [await wallet.signTransaction!(txs[0])]
    if (signed.length !== txs.length) throw Error('Wallet returned an incomplete batch.')
    signer(wallet, j.payer)
    const sends = signed.map((tx, i) => {
      if (!messages[i].equals(tx.serializeMessage()) || !tx.verifySignatures() || !tx.signature)
        throw Error('Wallet changed a message or omitted a signature.')
      return { raw: tx.serialize(), signature: encodeSignature(tx.signature), step: items[i].step }
    })
    await guard(rpc)
    if ((await rpc.getBlockHeight('confirmed')) >= lastValidBlockHeight)
      throw Error('Signing window expired. Review and retry.')
    for (const { step, signature, raw } of sends) {
      signer(wallet, j.payer)
      const entry: RecordTx = { step, signature, expires: lastValidBlockHeight, state: 'pending' }
      j.txs.push(entry)
      save(j)
      progress('Confirming · ' + step)
      const returned = await rpc.sendRawTransaction(raw, {
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: 3,
        ...(slot ? { minContextSlot: slot } : {}),
      })
      if (returned !== signature) throw Error('Unexpected transaction signature from RPC.')
      for (let attempt = 0; ; attempt++) {
        const status = (await rpc.getSignatureStatuses([signature])).value[0]
        if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') {
          entry.state = status.err ? 'failed' : 'confirmed'
          entry.slot = status.slot
          slot = Math.max(slot, status.slot)
          save(j)
          if (status.err) throw Error('Transaction failed · ' + JSON.stringify(status.err))
          break
        }
        if (attempt >= 80) throw Error('Still pending. Check the transaction before retrying.')
        await wait(700)
      }
    }
  }
  const send = async (step: string, tx: Transaction, key?: Keypair) => batch([{ step, tx, key }])
  const data = pda(id)
  if (plan.buffer) {
    const space = 37 + build.so.length
    await send(
      'Create buffer',
      new Transaction().add(
        SystemProgram.createAccount({
          fromPubkey: payer,
          newAccountPubkey: buf!,
          lamports: plan.rent,
          space,
          programId: loader,
        }),
        ix(0, [meta(buf!, true), meta(payer)]),
      ),
      plan.buffer,
    )
  }
  if (buf) {
    const uploaded = await bufferBytes(rpc, buf, payer, build.so.length, slot)
    if (j.mode === 'close') {
      await send(
        'close',
        new Transaction().add(ix(5, [meta(buf, true), meta(payer, true), meta(payer, false, true)])),
      )
      if (await rpc.getAccountInfo(buf, { commitment: 'confirmed', minContextSlot: slot }))
        throw Error('Buffer still present. Check the signature.')
      return { journal: j, closed: true }
    }
    const pending = writes(buf, payer, build.so, uploaded)
    const width = wallet.signAllTransactions ? 6 : 1
    for (let i = 0; i < pending.length; i += width) await batch(pending.slice(i, i + width))
    if ((await digest(await bufferBytes(rpc, buf, payer, build.so.length, slot))) !== build.hash)
      throw Error('Uploaded bytes differ. Resume to repair the buffer.')
  }
  if (plan.previous) {
    const state = await inspect(rpc, j.target, build)
    if (state.accountHash !== plan.previous || (j.mode !== 'invoke' && state.authority !== j.payer))
      throw Error('Program or authority changed. Review again.')
  }
  const auth = meta(payer, false, true),
    rent = meta(SYSVAR_RENT_PUBKEY),
    clock = meta(SYSVAR_CLOCK_PUBKEY)
  const tx = new Transaction()
  if (j.mode === 'deploy') {
    tx.add(
      SystemProgram.createAccount({
        fromPubkey: payer,
        newAccountPubkey: id,
        lamports: plan.programRent,
        space: 36,
        programId: loader,
      }),
      ix(
        2,
        [
          meta(payer, true, true),
          meta(data, true),
          meta(id, true),
          meta(buf!, true),
          rent,
          clock,
          meta(SystemProgram.programId),
          auth,
        ],
        u64(j.capacity),
      ),
    )
  } else if (j.mode === 'upgrade')
    tx.add(
      ix(3, [meta(data, true), meta(id, true), meta(buf!, true), meta(payer, true), rent, clock, auth]),
    )
  else if (j.mode === 'transfer') tx.add(ix(4, [meta(data, true), auth, meta(new PublicKey(j.recipient))]))
  else tx.add(plan.invocation!)
  await send(j.mode, tx, plan.program)
  progress('Comparing on-chain bytes and authority…')
  const verified = await inspect(rpc, j.target, build, slot)
  if (
    j.mode === 'transfer'
      ? verified.authority !== j.recipient || verified.accountHash !== plan.previous
      : !verified.matches || (j.mode !== 'invoke' && verified.authority !== j.payer)
  )
    throw Error('Confirmed, but post-transaction verification failed. Inspect before retrying.')
  return { journal: j, verified }
}
