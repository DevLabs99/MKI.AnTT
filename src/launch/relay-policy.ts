// Server only. This module has no RPC URL, signer or transaction sender.
import { Buffer } from 'buffer'
import { ed25519 } from '@noble/curves/ed25519'
import { address, createNoopSigner, getBase58Decoder } from '@solana/kit'
import * as dbc from '@meteora-ag/dynamic-bonding-curve-sdk'
import {
  ComputeBudgetProgram,
  MessageV0,
  PublicKey,
  SystemProgram,
  VersionedTransaction,
} from '@solana/web3.js'
import {
  DBC,
  DAMM,
  DAMM_CONFIG,
  CUSTOM_CONFIG,
  WSOL,
  TOKEN,
  instructions,
  message,
  pk,
  shape,
  toWeb3,
} from './venue.ts'
import { defaults, decodeProfile } from './policy.ts'
import { openingOrder } from './creator.ts'
import { tokenAccount } from './trades.ts'
import { recordProgram } from './record.ts'
import { suffix } from './mint.ts'
import pins from './mainnet.json' with { type: 'json' }

const system = String(SystemProgram.programId)
const budget = String(ComputeBudgetProgram.programId)
const ata = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const lighthouse = 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95'
function requirePlan(ok: unknown): asserts ok {
  if (!ok) throw Error('Not an MKI transaction')
}
function parse(m: MessageV0) {
  requirePlan(
    m.version === 0 &&
      !m.addressTableLookups.length &&
      m.header.numRequiredSignatures >= 1 &&
      m.header.numRequiredSignatures <= 3 &&
      m.compiledInstructions.length <= 8,
  )
  const keys = m.staticAccountKeys.map(String)
  requirePlan(new Set(keys).size === keys.length)
  return m.compiledInstructions.map((ix) => {
    const program = keys[ix.programIdIndex]
    const accounts = ix.accountKeyIndexes.map((i) => keys[i])
    requirePlan(program && accounts.every(Boolean))
    const data = Buffer.from(ix.data)
    return { program, accounts, data, tag: data.subarray(0, 8).toString('hex') }
  })
}
type Calls = ReturnType<typeof parse>

// Reconstruct the exact configuration, including 30 SOL opening value, creator
// split, fee ceilings and graduation range. A generic DBC setup is not enough.
async function setup(actor: string, call: Calls[number]) {
  requirePlan(call.data.length === 228 && call.tag === '09ca18cb8fd4fc51')
  const c = dbc.getCreateConfig2InstructionDataDecoder().decode(call.data).configParameters
  requirePlan(c.tokenSupply.__option === 'Some')
  const [config, partner] = call.accounts
  const payer = createNoopSigner(address(actor))
  const curve = shape(
    {
      ...defaults,
      partner,
      supply: Number(c.tokenSupply.value.preMigrationTokenSupply) / 1e6,
      reserve: String(Number(c.migrationQuoteThreshold) / 1e9),
      creatorPct: c.creatorTradingFeePercentage,
      curveFeeBps: Number(c.poolFees.baseFee.cliffFeeNumerator) / 100000,
      poolFeeBps: c.migratedPoolFee.poolFeeBps,
    },
    true,
  )
  const create = dbc.getCreateConfig2Instruction({
    payer,
    config: createNoopSigner(address(config)),
    quoteMint: WSOL,
    program: DBC,
    feeClaimer: address(partner),
    leftoverReceiver: payer.address,
    eventAuthority: await dbc.deriveDbcEventAuthority(),
    systemProgram: address(system),
    configParameters: curve,
    transferFeeParameters: null,
  })
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 400000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0 }),
    toWeb3(create),
  ]
}
async function launch(calls: Calls) {
  const guard = calls.at(-1)!
  const [creator, config, , mint, partner] = guard.accounts
  const args = guard.data
  const bought = args.length === 8
  requirePlan(
    guard.program === pins.program &&
      mint.endsWith(suffix) &&
      (bought || args.length === 7) &&
      args[0] >= 0x30 &&
      args[0] <= 0x33 &&
      calls.length === (bought ? 8 : 4),
  )
  const { name, symbol, uri } = dbc
    .getInitializeVirtualPoolWithSplTokenInstructionDataDecoder()
    .decode(calls[bought ? 1 : 2].data).params
  const spec = {
    name,
    symbol,
    uri,
    partner,
    ...decodeProfile(args[0] - 0x10, args[1]),
    creatorPct: args[2],
    curveFeeBps: args.readUInt16LE(3),
    poolFeeBps: args.readUInt16LE(5),
  }
  if (!bought) return (await instructions(spec, creator, config, mint, 'mainnet', true)).ixs
  const input = calls[5].data.readBigUInt64LE(8)
  const rent = Number(calls[3].data.readBigUInt64LE(60) - input)
  return (await openingOrder(spec, creator, config, mint, input, rent)).launch
}
function consumeBudget(calls: Calls) {
  let units = 0,
    price = 0n,
    count = 0
  while (calls[0]?.program === budget) {
    const ix = calls.shift()!
    requirePlan(!ix.accounts.length && ++count <= 2)
    if (ix.data[0] === 2 && ix.data.length === 5) units = ix.data.readUInt32LE(1)
    else if (ix.data[0] === 3 && ix.data.length === 9) price = ix.data.readBigUInt64LE(1)
    else throw Error('Unexpected budget')
  }
  requirePlan(units >= 10000 && units <= 1400000 && BigInt(units) * price <= 60000n * 1000000n)
}
// Record writes must target the payer's deterministic MKI profile account. The
// optional protection instruction can only assert the same payer's balance.
async function profile(actor: string, calls: Calls, seed: string | null) {
  requirePlan(seed && /^[a-f0-9]{32}$/.test(seed))
  const id = String(await PublicKey.createWithSeed(pk(actor), seed, pk(recordProgram)))
  if (calls.at(-1)?.program === lighthouse) {
    const ix = calls.pop()!
    requirePlan(
      ix.accounts.join() === actor &&
        /^06050300[0-9a-f]{16}0403000001000000000000000000$/.test(ix.data.toString('hex')),
    )
  }
  const create = calls[0].program === system
  if (create) {
    const { accounts, data } = calls.shift()!
    requirePlan(
      accounts.join() === [actor, id].join() &&
        data.length === 124 &&
        data.readUInt32LE(0) === 3 &&
        data.subarray(4, 36).equals(pk(actor).toBuffer()) &&
        data.readBigUInt64LE(36) === 32n &&
        data.subarray(44, 76).toString() === seed &&
        data.readBigUInt64LE(76) <= 80000000n &&
        data.readBigUInt64LE(84) <= 10240n &&
        data.subarray(92).equals(pk(recordProgram).toBuffer()),
    )
    const init = calls.shift()!
    requirePlan(
      init.program === recordProgram && init.tag === '00' && init.accounts.join() === [id, actor].join(),
    )
  }
  const write = calls.shift()!
  const data = write.data
  requirePlan(
    write.program === recordProgram &&
      write.accounts.join() === [id, actor].join() &&
      data[0] === 1 &&
      data.length > 13 &&
      data.length <= 909 &&
      data.readUInt32LE(9) === data.length - 13,
  )
  const pos = data.readBigUInt64LE(1)
  requirePlan(pos + BigInt(data.length - 13) <= 10207n && (!create || pos === 0n))
  if (!pos) requirePlan(data.subarray(13, 18).toString('hex') === '4d4b494c01')
  if (calls.length) {
    const seal = calls.shift()!
    requirePlan(
      seal.program === recordProgram &&
        seal.tag === '02' &&
        seal.accounts.join() === [id, actor, system].join(),
    )
  }
  requirePlan(calls.length === 0)
}

// Bind swaps, graduation and fee claims to an actual successful, finalized
// launch. In particular, an arbitrary Meteora pool or MKi-like suffix is insufficient.
async function market(actor: string, calls: Calls, proof: string, wire: string, signers: string[]) {
  const tx = VersionedTransaction.deserialize(Buffer.from(wire, 'base64'))
  requirePlan(getBase58Decoder().decode(tx.signatures[0]) === proof && tx.message.version === 0)
  const guard = parse(tx.message).at(-1)!
  requirePlan(guard.program === pins.program && [3, 7, 8].includes(guard.data.length))
  const [creator, config, pool, mint] = guard.accounts
  const amm = await dbc.deriveDammV2PoolAddress(
    guard.data[0] === 1 ? DAMM_CONFIG : CUSTOM_CONFIG,
    address(mint),
    WSOL,
  )
  const ix = calls.find((x) => x.program === DBC || x.program === DAMM)!
  const a = ix.accounts
  const base = tokenAccount(actor, mint)
  let wrap = tokenAccount(actor, WSOL),
    owner = actor
  const pre = ix.tag === '52dcfabd03556b2d'
  const post = ix.tag === 'b4269a118521a2d3'
  if (ix.tag === '9ca9e66735e45040') {
    return requirePlan(
      calls.length === 1 &&
        ix.program === DBC &&
        ix.data.length === 8 &&
        a[0] === pool &&
        a[2] === config &&
        a[4] === amm &&
        a[13] === mint &&
        a[19] === actor,
    )
  }
  if (pre || post) {
    requirePlan(actor === creator)
    if (pre) {
      requirePlan(
        ix.program === DBC &&
          a[1] === pool &&
          a[2] === base &&
          a[6] === mint &&
          a[8] === actor &&
          ix.data.length === 24 &&
          ix.data.readBigUInt64LE(8) === 0n,
      )
      wrap = a[3]
    } else {
      requirePlan(
        ix.program === DAMM &&
          a[1] === amm &&
          a[3] === base &&
          a[7] === mint &&
          a[10] === actor &&
          ix.data.length === 8 &&
          signers.length === 2,
      )
      owner = signers[1]
      wrap = tokenAccount(owner, WSOL)
      requirePlan(a[4] === wrap)
    }
  } else {
    const curve = ix.program === DBC
    const start = curve ? 3 : 2
    requirePlan(
      curve
        ? ix.tag === '414b3f4ceb5b5b88' && ix.data.length === 25 && a[1] === config && a[2] === pool
        : ix.tag === 'f8c69e91e17587c8' && ix.data.length === 24 && a[1] === amm,
    )
    requirePlan(
      a[start + 4] === mint &&
        a[start + 5] === WSOL &&
        a[start + 6] === actor &&
        ((a[start] === base && a[start + 1] === wrap) || (a[start] === wrap && a[start + 1] === base)),
    )
  }
  while (calls[0]?.program === ata) {
    const { accounts, data } = calls.shift()!
    const isBase = accounts[3] === mint
    requirePlan(
      data.length === 1 &&
        data[0] === 1 &&
        accounts.join() ===
          [actor, isBase ? base : wrap, isBase ? actor : owner, isBase ? mint : WSOL, system, TOKEN].join(),
    )
  }
  if (calls[0]?.program === system) {
    const fund = calls.shift()!
    requirePlan(
      fund.data.length === 12 &&
        fund.data.readUInt32LE() === 2 &&
        fund.accounts.join() === [actor, wrap].join(),
    )
    if (pre) {
      const alloc = calls.shift()!,
        init = calls.shift()!,
        d = alloc.data
      requirePlan(
        fund.data.readBigUInt64LE(4) <= 2500000n &&
          alloc.program === system &&
          alloc.accounts.join() === [wrap, actor].join() &&
          d.readUInt32LE(0) === 9 &&
          d.subarray(4, 36).equals(pk(actor).toBuffer()) &&
          d.readBigUInt64LE(36) === BigInt(d.length - 84) &&
          d.readBigUInt64LE(d.length - 40) === 165n &&
          d.subarray(-32).equals(pk(TOKEN).toBuffer()) &&
          String(await PublicKey.createWithSeed(pk(actor), d.subarray(44, -40).toString(), pk(TOKEN))) ===
            wrap,
      )
      requirePlan(
        init.program === TOKEN &&
          init.data[0] === 18 &&
          init.data.subarray(1).equals(pk(actor).toBuffer()) &&
          init.accounts.join() === [wrap, WSOL].join(),
      )
    } else {
      const sync = calls.shift()!
      requirePlan(
        !post &&
          sync.program === TOKEN &&
          sync.tag === '11' &&
          sync.accounts.join() === wrap &&
          fund.data.readBigUInt64LE(4) === ix.data.readBigUInt64LE(8),
      )
    }
  } else requirePlan(!pre)
  const close = calls[1]
  requirePlan(
    calls.length === 2 &&
      calls[0] === ix &&
      close.program === TOKEN &&
      close.tag === '09' &&
      close.accounts.join() === [wrap, actor, owner].join(),
  )
}

export async function checkTransaction(
  method: string,
  params: unknown[],
  headers: Headers,
  receipt: () => Promise<string>,
) {
  const encoded = params[0] as string,
    bytes = Buffer.from(encoded, 'base64')
  requirePlan(bytes.length <= 1232 && bytes.toString('base64') === encoded)
  const tx = method === 'getFeeForMessage' ? null : VersionedTransaction.deserialize(bytes)
  const m = tx ? tx.message : MessageV0.deserialize(bytes)
  requirePlan(m.version === 0 && bytes.equals(Buffer.from(tx ? tx.serialize() : m.serialize())))
  const calls = parse(m)
  const signers = m.staticAccountKeys.slice(0, m.header.numRequiredSignatures).map(String)
  const actor = signers[0]
  if (tx) {
    const signed = method === 'sendTransaction' || (params[1] as { sigVerify: boolean }).sigVerify
    const payload = m.serialize()
    requirePlan(
      tx.signatures.length === signers.length &&
        tx.signatures.every((sig, i) =>
          signed
            ? ed25519.verify(sig, payload, m.staticAccountKeys[i].toBytes(), { zip215: false })
            : !sig.some(Boolean),
        ),
    )
  }
  const last = calls.at(-1)!
  if (
    last.program === pins.program ||
    (calls.length === 3 && last.program === DBC && last.tag === '09ca18cb8fd4fc51')
  ) {
    requirePlan(signers.length === (last.program === pins.program && last.data.length === 7 ? 3 : 2))
    const exact = last.program === pins.program ? await launch(calls) : await setup(actor, last)
    requirePlan(
      Buffer.from(m.serialize()).equals(
        Buffer.from(message(actor, exact, m.recentBlockhash).message.serialize()),
      ),
    )
    return
  }
  consumeBudget(calls)
  if (calls.some((ix) => ix.program === recordProgram)) {
    requirePlan(signers.length === 1)
    return profile(actor, calls, headers.get('x-mki-record'))
  }
  const proof = headers.get('x-mki-launch')
  requirePlan(proof && calls.filter((ix) => ix.program === DBC || ix.program === DAMM).length === 1)
  await market(actor, calls, proof, await receipt(), signers)
}
