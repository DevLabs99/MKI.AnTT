import { LiteSVM, FailedTransactionMetadata } from 'litesvm'
import { address, getTransactionDecoder, lamports } from '@solana/kit'
import { Keypair, PublicKey, Transaction, TransactionInstruction, SystemProgram } from '@solana/web3.js'
import * as counter from './clients/counter.ts'
import * as vault from './clients/vault.ts'
import * as escrow from './clients/escrow.ts'
import * as amm from './clients/amm.ts'
import * as multisig from './clients/multisig.ts'
import { createHash } from 'node:crypto'
const profiles = { counter, vault, escrow, amm, multisig }
const token = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const ataProgram = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const ata = (owner, mint) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), token.toBuffer(), mint.toBuffer()], ataProgram)[0]
const addr = (k) => address(k.toBase58())
const hash = (data) => createHash('sha256').update(data).digest('hex')
const show = (x) => (typeof x === 'bigint' ? x.toString() : x)
// No RPCs or user keys. All transactions are signed with new in-memory fixture keys.
export function runSuite({ profile, binary, fixture }, observer) {
  const cases = [],
    checks = [],
    values = {}
  const bytes = Buffer.from(binary, 'base64')
  if (bytes.length < 64 || bytes.length > 524288 || bytes.readUInt32BE(0) !== 0x7f454c46)
    throw Error('Expected a Solana ELF under 512 KiB.')
  if (!Object.hasOwn(profiles, profile) && profile !== 'custom') throw Error('Unknown suite')
  const client = profiles[profile],
    vm = new LiteSVM().withLogBytesLimit(4096n)
  const key = observer?.key ?? (() => Keypair.generate()),
    pk = () => key().publicKey,
    pid = pk()
  const result = {
    engine: 'LiteSVM 1.6.4',
    profile,
    programId: pid.toBase58(),
    binaryHash: hash(bytes),
    cases,
    checks,
    values,
  }
  function funded() {
    const k = key()
    vm.airdrop(addr(k.publicKey), lamports(10_000_000_000n))
    return k
  }
  function read(k) {
    const a = vm.getAccount(addr(k))
    return a.exists ? a : null
  }
  function data(k) {
    const a = read(k)
    if (!a) throw Error('Expected account is missing')
    return Buffer.from(a.data)
  }
  function set(k, owner, d, balance = 1_000_000_000n) {
    vm.setAccount({
      address: addr(k),
      lamports: lamports(balance),
      programAddress: addr(owner),
      data: d,
      executable: false,
      space: BigInt(d.length),
    })
  }
  function mint() {
    const k = pk(),
      d = Buffer.alloc(82)
    d[0] = 1
    d.set(pk().toBytes(), 4)
    d[44] = 6
    d[45] = 1
    set(k, token, d)
    return k
  }
  function holding(m, o, n) {
    const k = pk(),
      d = Buffer.alloc(165)
    d.set(m.toBytes())
    d.set(o.toBytes(), 32)
    d.writeBigUInt64LE(n, 64)
    d[108] = 1
    set(k, token, d)
    return k
  }
  const amount = (k) => data(k).readBigUInt64LE(64)
  function check(label, actual, expected) {
    checks.push({ label, actual: show(actual), expected: show(expected), pass: actual === expected })
  }
  function witness(row) {
    for (const [k, v] of Object.entries(row)) values[k] = String(v)
  }
  function send(label, ix, signers, expect = 'success') {
    observer?.before(vm, addr(pid), label, ix, signers[0].publicKey)
    vm.expireBlockhash()
    const tx = new Transaction({
      feePayer: signers[0].publicKey,
      recentBlockhash: vm.latestBlockhash(),
    }).add(ix)
    tx.sign(...signers)
    const wire = getTransactionDecoder().decode(tx.serialize())
    const sim = vm.simulateTransaction(wire)
    const r = vm.sendTransaction(wire)
    const fail = r instanceof FailedTransactionMetadata
    const meta = fail ? r.meta() : r
    const logs = meta.logs(),
      code = fail ? r.err().err?.()?.code : undefined
    const info = code !== undefined ? client?.errorFor(code) : undefined
    const reason = info?.name ?? (code === undefined ? undefined : 'error ' + code)
    const pass = expect === 'success' ? !fail : fail && (expect === 'reject' || expect === reason)
    const agree =
      sim instanceof FailedTransactionMetadata === fail &&
      sim.meta().computeUnitsConsumed() === meta.computeUnitsConsumed()
    const explanation = fail
      ? info?.msg || logs.find((l) => /failed:|panicked/.test(l)) || String(r.err())
      : ''
    cases.push({
      label,
      expect,
      pass: pass && agree,
      observed: fail ? (reason ?? 'rejected') : 'success',
      code,
      explanation,
      units: Number(meta.computeUnitsConsumed()),
      simulationUnits: Number(sim.meta().computeUnitsConsumed()),
      simulationAgrees: agree,
      logs,
    })
    if (observer) observer.after(vm, cases.at(-1), tx.serialize().length)
    if (!agree) throw Error('Simulation and execution diverged at ' + label)
    if (!pass)
      throw Error(
        label + ' expected ' + expect + ', observed ' + cases.at(-1).observed + '. ' + explanation,
      )
  }
  try {
    vm.addProgram(addr(pid), bytes)
    const a = funded(),
      b = funded(),
      owner = a.publicKey
    if (profile === 'counter') {
      const k = key(),
        id = k.publicKey
      send('Create counter', counter.initialize(pid, { counter: id, payer: owner }, {}), [a, k])
      const count = () => counter.decodeCounter(data(id)).count
      check('Initialized at zero', count(), 0n)
      const inc = (who, n, expect) =>
        send(
          'Increment by ' + n,
          counter.increment(pid, { counter: id, authority: who.publicKey }, { amount: n }),
          [who],
          expect,
        )
      inc(a, 5n)
      const prior = count()
      inc(a, 7n)
      witness({ prior, delta: 7n, current: count() })
      check('Exact sum', count(), 12n)
      inc(b, 1n, 'NotTheAuthority')
      inc(a, 18446744073709551615n, 'reject')
      check('Rejected additions preserve state', count(), 12n)
    } else if (profile === 'vault') {
      const unlockAt = vm.getClock().unixTimestamp + 3600n
      const [id] = vault.findVaultAddress(pid, { owner })
      const balance = () => read(id).lamports
      send('Open time lock', vault.open(pid, { owner }, { unlockAt }), [a])
      const rent = balance()
      check('Stored unlock time', vault.decodeVault(data(id)).unlockAt, unlockAt)
      send('Deposit two SOL', vault.deposit(pid, { payer: owner, vault: id }, { lamports: 2000000000n }), [
        a,
      ])
      const clock = vm.getClock()
      const withdraw = (who, n, expect, label) => {
        const ix = vault.withdraw(pid, { owner: who.publicKey }, { lamports: n })
        if (who !== a) ix.keys[1].pubkey = id
        send(label, ix, [who], expect)
      }
      clock.unixTimestamp = unlockAt - 1n
      vm.setClock(clock)
      withdraw(a, 1000000000n, 'StillLocked', 'One second early')
      clock.unixTimestamp = unlockAt
      vm.setClock(clock)
      withdraw(b, 1n, 'WrongSeeds', 'Wrong vault owner')
      const initial = balance()
      withdraw(a, 1000000000n, 'success', 'At exact unlock time')
      witness({ initial, rent, paid: 1000000000n, remaining: balance() })
      check('Exact payout from vault', balance(), rent + 1000000000n)
      withdraw(a, 1000000001n, 'WouldEmptyVault', 'Preserve rent')
      check('Rent reserve intact', balance(), rent + 1000000000n)
    } else if (profile === 'escrow') {
      const maker = owner,
        taker = b.publicKey,
        mintA = mint(),
        mintB = mint(),
        id = 7n
      const makerA = holding(mintA, maker, 500n),
        makerB = holding(mintB, maker, 0n)
      const takerA = holding(mintA, taker, 0n),
        takerB = holding(mintB, taker, 1000n)
      const [e] = escrow.findEscrowAddress(pid, { maker, id })
      const vault = ata(e, mintA)
      send(
        'Lock 500 A for 300 B',
        escrow.make(pid, { maker, mintA, mintB, makerA, vault }, { id, offer: 500n, want: 300n }),
        [a],
      )
      check('Locked amount', amount(vault), 500n)
      const take = (label, dest, expect) =>
        send(
          label,
          escrow.take(pid, { taker, escrow: e, maker, takerA, takerB, makerB: dest, vault }, {}),
          [b],
          expect,
        )
      take('Reject redirected payment', holding(mintB, taker, 0n), 'WrongAuthority')
      check('Maker protected on rejection', amount(vault), 500n)
      const initial = amount(takerB)
      take('Settle both legs', makerB, 'success')
      witness({ initial, paid: amount(makerB), remaining: amount(takerB), wanted: 300n })
      check('Maker receives B', amount(makerB), 300n)
      check('Taker receives A', amount(takerA), 500n)
      check('Taker debited B', amount(takerB), 700n)
      check('Escrow and token vault closed', !read(e) && !read(vault), true)
      take('Reject second settlement', makerB, 'WrongOwner')
      check('No second payout', amount(makerB), 300n)
    } else if (profile === 'amm') {
      const admin = owner,
        mintA = mint(),
        mintB = mint(),
        [pool] = amm.findPoolAddress(pid, { admin, mintA, mintB })
      const [authority] = amm.findAuthorityAddress(pid, { pool })
      const vaultA = ata(authority, mintA),
        vaultB = ata(authority, mintB)
      send('Create pool', amm.create(pid, { admin, mintA, mintB, vaultA, vaultB }, {}), [a])
      const adminA = holding(mintA, admin, 1000000n),
        adminB = holding(mintB, admin, 1000000n)
      send(
        'Seed reserves',
        amm.deposit(
          pid,
          { admin, pool, adminA, adminB, vaultA, vaultB },
          { amountA: 100000n, amountB: 200000n },
        ),
        [a],
      )
      const user = b.publicKey,
        userIn = holding(mintA, user, 10000n),
        userOut = holding(mintB, user, 0n)
      const inQty = 1000n,
        x = amount(vaultA),
        y = amount(vaultB)
      const net = inQty - (inQty * 30n + 9999n) / 10000n,
        want = (net * y) / (x + net)
      const swap = (label, minOut, expect) =>
        send(
          label,
          amm.swap(
            pid,
            { user, pool, userIn, userOut, vaultIn: vaultA, vaultOut: vaultB },
            { amountIn: inQty, minOut, aToB: true },
          ),
          [b],
          expect,
        )
      swap('One unit above quote', want + 1n, 'Slippage')
      check('Rejected swap leaves reserves intact', amount(vaultA) * amount(vaultB), x * y)
      const prior = amount(userOut)
      swap('At minimum output', want, 'success')
      witness({ prior, minimum: want, received: y - amount(vaultB), current: amount(userOut) })
      check('Exact fee and integer quote', amount(userOut), want)
      check('Input reaches reserve', amount(vaultA), x + inQty)
      check('Reserve product does not fall', amount(vaultA) * amount(vaultB) >= x * y, true)
    } else if (profile === 'multisig') {
      const owners = [a, b, funded()],
        id = 1n,
        index = 0n
      function extra(ix, items) {
        ix.keys.push(...items.map(({ pubkey, isWritable }) => ({ pubkey, isWritable, isSigner: false })))
        return ix
      }
      send(
        'Create two-of-three',
        extra(
          multisig.create(pid, { creator: owner }, { id, threshold: 2 }),
          owners.map((k) => ({ pubkey: k.publicKey, isWritable: false })),
        ),
        [a],
      )
      const [m] = multisig.findMultisigAddress(pid, { creator: owner, id }),
        [v] = multisig.findVaultAddress(pid, { multisig: m })
      const [proposal] = multisig.findProposalAddress(pid, { multisig: m, index })
      send(
        'Fund signing vault',
        SystemProgram.transfer({ fromPubkey: owner, toPubkey: v, lamports: 5000000000 }),
        [a],
      )
      const dest = pk(),
        call = SystemProgram.transfer({ fromPubkey: v, toPubkey: dest, lamports: 1000000000 }),
        keys = [{ pubkey: call.programId, isWritable: false }, ...call.keys]
      send(
        'Propose transfer',
        extra(multisig.propose(pid, { proposer: owner, multisig: m }, { index, data: call.data }), keys),
        [a],
      )
      const exec = (label, expect) =>
        send(
          label,
          extra(multisig.execute(pid, { executor: owners[2].publicKey, multisig: m, proposal }, {}), keys),
          [owners[2]],
          expect,
        )
      exec('Below quorum', 'NotEnoughApprovals')
      const votes = () =>
        BigInt(multisig.decodeProposal(data(proposal)).approvals.toString(2).split('1').length - 1)
      const prior = votes()
      send(
        'Second owner approves',
        multisig.approve(pid, { owner: b.publicKey, multisig: m, proposal }, {}),
        [b],
      )
      witness({ prior, threshold: multisig.decodeMultisig(data(m)).threshold, current: votes() })
      exec('Execute at threshold', 'success')
      exec('Reject repeated execution', 'AlreadyExecuted')
      check('Recipient paid exactly once', read(dest)?.lamports ?? 0n, 1000000000n)
    } else {
      const hex = (s) => {
        if (typeof s !== 'string' || !/^(?:[a-fA-F0-9]{2}){0,1024}$/.test(s))
          throw Error('Use even hexadecimal bytes')
        return Buffer.from(s, 'hex')
      }
      const { accounts = [], instructions = [] } = fixture ?? {}
      if (
        !Array.isArray(accounts) ||
        accounts.length > 12 ||
        !Array.isArray(instructions) ||
        instructions.length < 1 ||
        instructions.length > 12
      )
        throw Error('Use 0–12 accounts and 1–12 instructions')
      const actors = [
        a,
        ...accounts.map((row) => {
          const who = key()
          set(who.publicKey, row.owner === 'system' ? SystemProgram.programId : pid, hex(row.data ?? ''))
          return who
        }),
      ]
      for (const [i, step] of instructions.entries()) {
        if (
          !Array.isArray(step.keys) ||
          step.keys.length > 16 ||
          !['reject', 'success'].includes(step.expect)
        )
          throw Error('Each step needs keys and an expected outcome')
        const signers = new Set([a])
        const keys = step.keys.map(({ index, signer, writable }) => {
          if (!Number.isInteger(index) || !actors[index]) throw Error('Account index is out of range')
          if (signer) signers.add(actors[index])
          return { pubkey: actors[index].publicKey, isSigner: !!signer, isWritable: !!writable }
        })
        send(
          'Instruction ' + (i + 1),
          new TransactionInstruction({ keys, programId: pid, data: hex(step.data) }),
          [...signers],
          step.expect,
        )
        for (const [idx, expected] of Object.entries(step.after ?? {}))
          check(
            'Account ' + idx + ' bytes',
            data(actors[idx].publicKey).toString('hex'),
            hex(expected).toString('hex'),
          )
      }
    }
  } catch (e) {
    result.error = String(e.message).slice(0, 700)
  }
  return {
    ...result,
    pass: !result.error && cases.length > 0 && checks.every((x) => x.pass) && cases.every((x) => x.pass),
  }
}
