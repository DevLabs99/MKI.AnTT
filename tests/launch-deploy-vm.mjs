// Unsigned instructions only in an isolated bank. No network access or payer key.
import { LiteSVM, Rent, FailedTransactionMetadata } from '../lab/node_modules/litesvm/dist/index.js'
import { getTransactionDecoder } from '@solana/kit'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { nextStep, checkEffect, estimate, totalSteps } from '../src/launch/deploy.ts'
import { payer, checkBinary, checkAddresses, verifiedGuard } from '../src/launch/mainnet.ts'
import { pk, message } from '../src/launch/venue.ts'
import pins from '../src/launch/mainnet.json' with { type: 'json' }
import build from '../src/launch/build.json' with { type: 'json' }

const bank = new LiteSVM().withSigverify(false).withTransactionHistory(0n)
bank.setRent(new Rent(2575n, 1, 50))
bank.warpToSlot(100n)
const initial = 200_000_000
bank.airdrop(payer, BigInt(initial))
const bytes = readFileSync('public/builds/launch-guard.so')
await checkBinary(bytes)
await checkAddresses()
const [program, buffer, data] = [36, 37 + build.bytes, 45 + build.bytes].map((n) =>
  Number(bank.minimumBalanceForRentExemption(BigInt(n))),
)
const rent = { program, buffer, data }
const read = (id) => {
  const a = bank.getAccount(id)
  return a?.exists
    ? {
        owner: pk(a.programAddress),
        lamports: Number(a.lamports),
        executable: a.executable,
        data: Buffer.from(a.data),
      }
    : null
}
const snapshot = () => [payer, pins.buffer, pins.program, pins.data].map(read)
const dec = getTransactionDecoder()
for (let i = 0; i < totalSteps; i++) {
  const [wallet, current] = snapshot()
  const step = nextStep(bytes, current, rent)
  assert.equal(step.index, i)
  const tx = message(payer, step.ixs, bank.latestBlockhash())
  assert.equal(tx.signatures.length, 1)
  assert.equal(String(tx.message.staticAccountKeys[0]), payer)
  const result = bank.sendTransaction(dec.decode(tx.serialize()))
  if (result instanceof FailedTransactionMetadata)
    throw Error(result.meta().logs().join('\n') + ' ' + result.err())
  console.log(
    i + 1,
    step.title,
    tx.serialize().length + ' bytes',
    String(result.computeUnitsConsumed()) + ' CU',
    wallet.lamports - read(payer).lamports,
  )
  await checkEffect(step, wallet.lamports, snapshot(), 100)
  bank.expireBlockhash()
}
assert.equal(initial - read(payer).lamports, estimate(rent))
assert.equal(await verifiedGuard(read(pins.program), read(pins.data), 100), 100)
assert.equal(read(pins.buffer), null)
console.log(
  'Verified deployed ELF, atomic authority handoff, reclaimed buffer and total debit',
  estimate(rent),
)
