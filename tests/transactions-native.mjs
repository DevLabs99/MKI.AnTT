// Real captured devnet accounts and program images, synthetic payer in an isolated bank.
import { Clock, LiteSVM, FailedTransactionMetadata } from '../lab/node_modules/litesvm/dist/index.js'
import { getTransactionDecoder } from '@solana/kit'
import { Keypair, PublicKey, SystemProgram, SYSVAR_CLOCK_PUBKEY } from '@solana/web3.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { getBase58Decoder } from '@solana/kit'
import { decodeSigned } from '../src/transaction-explorer.ts'
import { captureDevnet } from '../src/market.mjs'
import { devnetConnection } from '../src/deployment.ts'
import { price, defaultPools, pk, build, compose, WSOL } from '../src/transactions.ts'
import { digest } from '../src/engine.ts'
import { routeAddress, guardAddress as program } from '../src/execution.ts'
import { SPL } from '../src/settlement-client.ts'
const trader = Keypair.generate(),
  user = String(trader.publicKey)
const guard = fs.readFileSync(process.env.MKI_TEST_ELF || 'public/builds/transaction-guard.so')
assert.equal(await digest(guard), build.binary)
const rpc = devnetConnection()
const dec = getTransactionDecoder()
const set = (vm, address, programAddress, data, lamports) =>
  vm.setAccount({ address, programAddress, lamports, data, space: BigInt(data.length), executable: false })
for (const [i, pool] of defaultPools.entries()) {
  for (const reverse of [false, true]) {
    const key = (i ? 'DAMM' : 'DLMM') + (reverse ? '-reverse' : '')
    const request = {
      pool,
      side: reverse ? (i ? 'BtoA' : 'AtoB') : i ? 'AtoB' : 'BtoA',
      amount: '1000000',
      tolerance: '50',
    }
    const { snapshot, elf } =
      process.env.MKI_CACHE && fs.existsSync('.build/' + key + '.json')
        ? {
            ...JSON.parse(fs.readFileSync('.build/' + key + '.json')),
            elf: fs.readFileSync('.build/' + key + '.so'),
          }
        : await captureDevnet(request, rpc, true)
    if (process.env.MKI_CACHE) {
      fs.writeFileSync('.build/' + key + '.json', JSON.stringify({ snapshot }))
      fs.writeFileSync('.build/' + key + '.so', elf)
    }
    const pid = snapshot.deployment.program
    assert.equal(await digest(elf), snapshot.deployment.hash)
    const r = snapshot.records,
      clock = Buffer.from(r[String(SYSVAR_CLOCK_PUBKEY)].data, 'base64')
    for (const mode of ['in', 'out']) {
      const q = await price(
        {
          ...request,
          mode,
          side: reverse ? (i ? 'BtoA' : 'AtoB') : request.side,
          amount: mode === 'out' ? '10000' : reverse ? '50000' : '1000000',
        },
        snapshot,
        user,
      )
      const fromSOL = q.from === WSOL
      const cap = BigInt(q.maximum)
      const policy = {
        pools: [pool],
        mints: [q.from, q.to],
        perTrade: String(cap),
        daily: String(cap),
        maxSlippageBps: '50',
        reserve: '10000000',
      }
      const input = routeAddress(user, q.from),
        output = routeAddress(user, q.to)
      const run = async (label, code, mutate = () => {}, prewrapped = false) => {
        const vm = new LiteSVM().withLogBytesLimit(9000n)
        vm.addProgram(pid, elf)
        vm.addProgram(program, guard)
        vm.setClock(
          new Clock(
            clock.readBigUInt64LE(0),
            clock.readBigInt64LE(8),
            clock.readBigUInt64LE(16),
            clock.readBigUInt64LE(24),
            clock.readBigInt64LE(32),
          ),
        )
        vm.airdrop(user, 1000000000n)
        for (const [k, a] of Object.entries(r))
          if (a && !a.executable && [pid, String(SPL)].includes(a.owner))
            set(vm, k, a.owner, Buffer.from(a.data, 'base64'), BigInt(a.lamports))
        const existing = !fromSOL || prewrapped
        const balance = prewrapped === 2 ? cap / 2n : cap
        if (existing) {
          const d = Buffer.alloc(165)
          d.set(pk(q.from).toBuffer())
          d.set(trader.publicKey.toBuffer(), 32)
          d.writeBigUInt64LE(balance, 64)
          d[108] = 1
          if (fromSOL) {
            d.writeUInt32LE(1, 109)
            d.writeBigUInt64LE(vm.minimumBalanceForRentExemption(165n), 113)
          }
          set(
            vm,
            String(input),
            String(SPL),
            d,
            vm.minimumBalanceForRentExemption(165n) + (fromSOL ? balance : 0n),
          )
        }
        const { tx, daily } = compose(program, user, q, policy, {
          createIn: !existing,
          createOut: true,
          beforeIn: existing ? balance : 0n,
          beforeOut: 0n,
          spent: 0n,
        })
        const [pre, swap, post] = tx.instructions.slice(-3)
        mutate({ tx, pre, swap, post, vm, daily })
        tx.recentBlockhash = vm.latestBlockhash()
        tx.sign(trader)
        const raw = tx.serialize()
        const wire = dec.decode(raw)
        const sim = vm.simulateTransaction(wire),
          sent = vm.sendTransaction(wire)
        const failed = sent instanceof FailedTransactionMetadata
        const actual = failed ? (sent.err().err?.()?.code ?? -1) : 0
        const log = failed ? sent.meta() : sent
        if (code === 'venue-floor') {
          assert(failed)
          assert(log.logs().includes('Program ' + program + ' success'))
          assert(log.logs().some((l) => l.startsWith('Program ' + pid + ' failed:')))
        } else if (actual !== code)
          throw Error(
            [
              key,
              mode,
              label,
              code,
              actual,
              failed ? sent.err().toString() : '',
              log.logs().join('\n').slice(-1700),
            ].join(' '),
          )
        assert.equal(sim instanceof FailedTransactionMetadata, failed)
        if (failed) {
          assert.equal(vm.getAccount(String(output)).exists, false)
          assert.deepEqual(Buffer.from(vm.getAccount(pool).data), Buffer.from(r[pool].data, 'base64'))
          if (label !== 'spent') assert.equal(vm.getAccount(String(daily)).exists, false)
        } else {
          const result = Buffer.from(log.returnData().data())
          const paid = result.readBigUInt64LE(0),
            got = result.readBigUInt64LE(8)
          assert.equal(String(new PublicKey(log.returnData().programId())), program)
          assert(paid > 0n && paid <= cap && got >= BigInt(q.minimum))
          assert.equal(Buffer.from(vm.getAccount(String(daily)).data).readBigUInt64LE(8), paid)
          if (fromSOL && !prewrapped) assert.equal(vm.getAccount(String(input)).exists, false)
          if (!fromSOL) assert.equal(vm.getAccount(String(output)).exists, false)
          const msg = tx.compileMessage()
          const balanceRow = (address, mint, amount) => ({
            accountIndex: msg.accountKeys.findIndex((k) => k.equals(address)),
            mint,
            owner: user,
            uiTokenAmount: { amount: String(amount) },
          })
          const sig = getBase58Decoder().decode(tx.signature)
          const rec = {
            slot: snapshot.slot,
            transaction: { message: msg, signatures: [sig] },
            meta: {
              err: null,
              fee: 5000,
              logMessages: log.logs(),
              preTokenBalances: existing ? [balanceRow(input, q.from, balance)] : [],
              postTokenBalances: [input, output].flatMap((k, i) => {
                const a = vm.getAccount(String(k))
                return a.exists
                  ? [balanceRow(k, i ? q.to : q.from, Buffer.from(a.data).readBigUInt64LE(64))]
                  : []
              }),
            },
          }
          const decoded = await decodeSigned(sig, rec, snapshot)
          assert.equal(decoded.paid, String(paid))
          assert.equal((await decodeSigned(sig, rec)).received, String(got))
          await assert.rejects(decodeSigned(sig, rec, { ...snapshot, slot: 0 }), /snapshot/)
          const tampered = structuredClone(rec.meta)
          tampered.postTokenBalances[0].uiTokenAmount.amount = '999999999999999'
          await assert.rejects(decodeSigned(sig, { ...rec, meta: tampered }), /balance metadata/)
          await assert.rejects(
            decodeSigned(sig, { ...rec, meta: { ...rec.meta, logMessages: [] } }),
            /guard result/,
          )
          console.log(
            key,
            reverse ? 'reverse' : 'forward',
            mode,
            label,
            String(paid),
            String(got),
            raw.length + ' bytes',
            String(log.computeUnitsConsumed()) + ' CU',
          )
        }
      }
      await run('settled', 0)
      if (fromSOL && mode === 'in') {
        await run('existing WSOL', 0, undefined, true)
        await run('top up WSOL', 0, undefined, 2)
        await run('prefunded counter', 0, ({ daily, vm }) =>
          set(vm, String(daily), String(SystemProgram.programId), Buffer.alloc(0), 1000000n),
        )
        await run('new UTC day', 0, ({ daily, vm }) => {
          const data = Buffer.alloc(16)
          data.writeBigUInt64LE(clock.readBigInt64LE(32) / 86400n - 1n)
          data.writeBigUInt64LE(cap, 8)
          set(vm, String(daily), program, data, 2000000n)
        })
        await run('one unit below floor', 'venue-floor', ({ pre, swap }) => {
          const tight = BigInt(q.out) + 1n
          pre.data.writeUInt16LE(0, 4)
          pre.data.writeBigUInt64LE(tight, 16)
          pre.data.fill(0, 24, 40)
          swap.data.writeBigUInt64LE(tight, 16)
        })
        await run('different daily account', 7402, ({ pre, post }) => {
          const other = Keypair.generate().publicKey
          pre.keys[6].pubkey = other
          post.keys[6].pubkey = other
        })
        await run('altered proof', 7403, ({ pre }) => {
          pre.data[104] ^= 1
        })
        await run('invalid witness', 7403, ({ pre }) => {
          pre.data[32] ^= 1
        })
        await run('no settlement', 7401, ({ tx }) => tx.instructions.pop())
        await run('postfix', 7401, ({ tx }) =>
          tx.add(SystemProgram.transfer({ fromPubkey: trader.publicKey, toPubkey: input, lamports: 1 })),
        )
        await run('different accounts', 7402, ({ post }) => post.keys.reverse())
        await run('stale', 7405, ({ pre }) => pre.data.writeBigUInt64LE(0n, 80))
        await run('substitute venue', 7407, ({ swap }) => {
          swap.programId = SystemProgram.programId
        })
        await run('altered swap', 7407, ({ swap }) => {
          swap.data[16] ^= 1
        })
        await run('reserve', 7404, ({ pre }) => pre.data.writeBigUInt64LE(1000000000n, 72))
        await run('spent', 7404, ({ daily, vm }) => {
          const data = Buffer.alloc(16)
          data.writeBigUInt64LE(clock.readBigInt64LE(32) / 86400n)
          data.writeBigUInt64LE(1n, 8)
          set(vm, String(daily), program, data, 2000000n)
        })
        console.log(key, '12 rejection and rollback checks passed')
      }
    }
  }
}
