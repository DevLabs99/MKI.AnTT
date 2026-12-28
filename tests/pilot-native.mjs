// Real captured accounts and program images, synthetic payer in an isolated bank.
import { Clock, LiteSVM, FailedTransactionMetadata } from '../lab/node_modules/litesvm/dist/index.js'
import { getTransactionDecoder } from '@solana/kit'
import { Keypair, PublicKey, SystemProgram, SYSVAR_CLOCK_PUBKEY } from '@solana/web3.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { examples } from '../src/chain.ts'
import { rehearsal } from './pilot-rehearsal.mjs'
import { capture, captureDevnet } from '../src/market.mjs'
import { devnetConnection } from '../src/deployment.ts'
import { price, defaultPools, pk, WSOL } from '../src/transactions.ts'
import { digest } from '../src/engine.ts'
import { routeAddress, guardAddress as program } from '../src/execution.ts'
import { SPL } from '../src/settlement-client.ts'
import {
  composePilot,
  policyTx,
  build,
  circuitAddress,
  decodePolicy,
  defaultPolicy,
} from '../src/pilot-policy.ts'
const trader = Keypair.generate(),
  user = String(trader.publicKey)
const bank = process.argv.includes('--mainnet-snapshot') ? rehearsal() : null
const guard = bank?.image ?? fs.readFileSync(process.env.MKI_TEST_ELF || 'public/builds/pilot-guard.so')
if (!bank) assert.equal(await digest(guard), build.binary)
const rpc = devnetConnection()
const dec = getTransactionDecoder()
const set = (vm, address, programAddress, data, lamports) =>
  vm.setAccount({ address, programAddress, lamports, data, space: BigInt(data.length), executable: false })
for (const [i, pool] of (bank ? [examples[0]] : defaultPools).entries()) {
  const key = bank ? 'MAIN' : i ? 'DAMM' : 'DLMM'
  const request = {
    pool,
    side: i || bank ? 'AtoB' : 'BtoA',
    amount: '1000000',
    tolerance: '50',
  }
  const { snapshot, elf } =
    process.env.MKI_CACHE && fs.existsSync('.build/' + key + '.json')
      ? {
          ...JSON.parse(fs.readFileSync('.build/' + key + '.json')),
          elf: fs.readFileSync('.build/' + key + '.so'),
        }
      : bank
        ? await capture(request, true)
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
        side: request.side,
        amount: mode === 'out' ? '10000' : '1000000',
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
      const { tx, daily } = composePilot(
        program,
        user,
        q,
        policy,
        {
          createIn: !existing,
          createOut: true,
          beforeIn: existing ? balance : 0n,
          beforeOut: 0n,
          spent: 0n,
        },
        '1',
        '1',
        400000,
        8000,
      )
      const circuit = Buffer.alloc(48)
      circuit[0] = 1
      circuit[8] = label === 'circuit' ? 0 : 1
      circuit.set(Buffer.from(build.models, 'hex'), 16)
      set(vm, String(circuitAddress(program)), program, circuit, 2000000n)
      // The policy instruction encodes a pool mask. The compiled guard determines its mint pair.
      const cfg = policyTx(
        program,
        user,
        '0',
        'save',
        bank ? { ...policy, mints: defaultPolicy.mints, pools: [defaultPools[0]] } : policy,
      )
      cfg.recentBlockhash = vm.latestBlockhash()
      cfg.sign(trader)
      const init = vm.sendTransaction(dec.decode(cfg.serialize()))
      if (init instanceof FailedTransactionMetadata) throw Error(init.meta().logs().join('\n'))
      const stored = Buffer.from(vm.getAccount(String(daily)).data)
      assert.equal(decodePolicy(stored, clock.readBigInt64LE(32)).revision, '1')
      if (label === 'pause') stored[104] = 1
      if (label === 'wrong ledger') stored[48] = 0
      if (label === 'rollover') {
        stored.writeBigUInt64LE(clock.readBigInt64LE(32) / 86400n - 1n)
        stored.writeBigUInt64LE(cap, 8)
      }
      if (label === 'spent') {
        stored.writeBigUInt64LE(clock.readBigInt64LE(32) / 86400n)
        stored[8] = 1
      }
      set(vm, String(daily), program, stored, 3000000n)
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
      if (actual !== code)
        throw Error(
          [
            key,
            mode,
            label,
            code,
            actual,
            failed ? sent.err().toString() : '',
            failed ? sent.meta().logs().join('\n').slice(-700) : '',
          ].join(' '),
        )
      assert.equal(sim instanceof FailedTransactionMetadata, failed)
      const current = Buffer.from(vm.getAccount(String(daily)).data)
      if (failed) {
        assert.equal(vm.getAccount(String(output)).exists, false)
        assert.deepEqual(Buffer.from(vm.getAccount(pool).data), Buffer.from(r[pool].data, 'base64'))
        assert.deepEqual(current, stored)
      } else {
        const result = Buffer.from(sent.returnData().data())
        assert.equal(result.length, 32)
        assert.equal(result.readBigUInt64LE(0), current.readBigUInt64LE(8))
        assert(result.readBigUInt64LE(8) >= BigInt(q.minimum))
        console.log(key, mode, label, raw.length, 'bytes', String(sent.computeUnitsConsumed()), 'CU')
      }
    }
    await run('ok', 0)
    await run('topup', 0, () => {}, 2)
    await run('substitute cap', 7500, ({ pre }) => pre.data.writeBigUInt64LE(cap + 1n, 56))
    await run('substitute policy', 7500, ({ pre }) => pre.data.writeBigUInt64LE(99n, 168))
    await run('wrong switch epoch', 7501, ({ pre }) => pre.data.writeBigUInt64LE(99n, 176))
    await run('wrong proof', 7403, ({ pre }) => (pre.data[104] ^= 1))
    await run('price cap', 7404, ({ tx }) => tx.instructions[1].data.writeBigUInt64LE(100001n, 1))
    await run(
      'extra transfer',
      7401,
      ({ tx }) =>
        tx.instructions.splice(
          -3,
          0,
          SystemProgram.transfer({ fromPubkey: trader.publicKey, toPubkey: output, lamports: 1 }),
        ),
      true,
    )
    await run('pause', 7501)
    await run('wire swap mismatch', 7407, ({ swap }) => (swap.data[8] ^= 1))
    await run('wrong ledger', 7500)
    await run('future slot', 7405, ({ pre }) => pre.data.writeBigUInt64LE(BigInt(snapshot.slot) + 1n, 80))
    await run('circuit', 7501)
    await run('spent', 7404)
    await run('rollover', 0)
  }
}
