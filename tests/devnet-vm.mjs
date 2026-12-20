import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { readFileSync as read } from 'node:fs'
import { Keypair, PublicKey } from '@solana/web3.js'
import { loadCompiler } from '../src/vendor/rattlec.js'
import { genesis } from '../src/deployment.ts'
const require = createRequire(new URL('../lab/package.json', import.meta.url))
const { LiteSVM, FailedTransactionMetadata } = require('litesvm')
const { getTransactionDecoder, getBase58Decoder } = require('@solana/kit')
export async function compileTest(name = 'hello.rt', change = false) {
  const { lib, examples } = JSON.parse(read('public/engine/examples.json'))
  const c = await loadCompiler(read('public/engine/rattlec.wasm'))
  const entry = 'examples/' + name
  const result = c.compileFiles(entry, {
    ...lib,
    [entry]: change ? examples[name].replace('hello from Rattle', 'MKI after upgrade') : examples[name],
  })
  if (!result.ok) throw Error(result.error)
  return { hash: createHash('sha256').update(result.so).digest('hex'), so: result.so }
}
export const key = () => Keypair.generate()
export function wallet(k, batch = true) {
  const sign = async (tx) => {
    tx.partialSign(k)
    return tx
  }
  return {
    publicKey: k.publicKey,
    connect: async () => {},
    ...(batch
      ? { signAllTransactions: async (txs) => Promise.all(txs.map(sign)) }
      : { signTransaction: sign }),
  }
}
export function cluster(...keys) {
  const vm = new LiteSVM(),
    logs = [],
    statuses = new Map()
  for (const k of keys) vm.airdrop(k.publicKey.toBase58(), 5_000_000_000n)
  const slot = () => Number(vm.getClock().slot)
  function account(pk) {
    const a = vm.getAccount(pk.toBase58())
    return a.exists && a.lamports
      ? {
          owner: new PublicKey(a.programAddress),
          executable: a.executable,
          lamports: Number(a.lamports),
          data: Buffer.from(a.data),
          rentEpoch: 0,
        }
      : null
  }
  return {
    vm,
    logs,
    slot,
    statuses,
    getGenesisHash: async () => genesis,
    getBalance: async (pk) => account(pk)?.lamports ?? 0,
    getMinimumBalanceForRentExemption: async (size) =>
      Number(vm.minimumBalanceForRentExemption(BigInt(size))),
    getAccountInfo: async (pk) => account(pk),
    getMultipleAccountsInfoAndContext: async (pks) => ({
      value: pks.map(account),
      context: { slot: slot() },
    }),
    getLatestBlockhash: async () => {
      vm.expireBlockhash()
      return { blockhash: vm.latestBlockhash(), lastValidBlockHeight: slot() + 150 }
    },
    getBlockHeight: async () => slot(),
    getSignatureStatuses: async (ids) => ({ value: ids.map((id) => statuses.get(id) ?? null) }),
    sendRawTransaction: async (raw) => {
      const wire = getTransactionDecoder().decode(raw)
      const r = vm.sendTransaction(wire)
      if (r instanceof FailedTransactionMetadata)
        throw Error('SVM ' + r.err() + ' ' + r.meta().logs().join('\n'))
      logs.push(...r.logs())
      const sig = getBase58Decoder().decode(raw.subarray(1, 65))
      statuses.set(sig, {
        err: null,
        confirmationStatus: 'confirmed',
        slot: slot(),
        confirmations: 1,
        status: { Ok: null },
      })
      vm.warpToSlot(vm.getClock().slot + 1n)
      return sig
    },
  }
}
