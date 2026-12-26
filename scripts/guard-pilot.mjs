// The only addresses paid by this rehearsal are freshly created test accounts.
// The same atomic transaction refunds both balances and closes the test vault.
import { Keypair, PublicKey, Transaction, SystemProgram } from '@solana/web3.js'
import { randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { genesis, inspect } from '../src/deployment.ts'
import { guardClient, recordAddress, checkRegistry, publishRecord } from '../src/guard-client.ts'

export function testPayment(id, payer, words) {
  const c = Keypair.generate(),
    t = Keypair.generate()
  const g = guardClient(id, payer, c.publicKey, t.publicKey, randomBytes(8).readBigUInt64LE())
  const transfer = (fromPubkey, toPubkey, lamports) =>
    SystemProgram.transfer({ fromPubkey, toPubkey, lamports })
  return {
    signers: [c, t],
    vault: g.vault,
    ix: [
      g.open(),
      transfer(payer, g.vault, words[0]),
      g.pay(words),
      g.close(),
      transfer(c.publicKey, payer, words[1]),
      transfer(t.publicKey, payer, words[2]),
    ],
  }
}
export async function pilot(rpc, signer, id, b, progress = () => {}) {
  const payer = signer.publicKey,
    receipts = []
  const live = async () => {
    const current = await inspect(rpc, id.toBase58(), b.build)
    if (!current.matches || current.authority !== payer.toBase58())
      throw Error('Guard bytes or upgrade authority do not match.')
    return BigInt(current.deployedSlot)
  }
  const slot = await live()
  async function send(label, ix, signers = []) {
    if ((await live()) !== slot || (await rpc.getGenesisHash()) !== genesis)
      throw Error('Deployment changed or unexpected cluster.')
    const tx = new Transaction({
      feePayer: payer,
      recentBlockhash: (await rpc.getLatestBlockhash('confirmed')).blockhash,
    }).add(...ix)
    tx.sign(signer, ...signers)
    const wire = tx.serialize()
    const signature = await rpc.sendRawTransaction(wire, {
      preflightCommitment: 'confirmed',
      skipPreflight: false,
      maxRetries: 3,
    })
    progress(label + ' submitted ' + signature)
    for (let i = 0; i < 80; i++) {
      const s = (await rpc.getSignatureStatuses([signature])).value[0]
      if (s?.err) throw Error(label + ' failed ' + JSON.stringify(s.err))
      if (['confirmed', 'finalized'].includes(s?.confirmationStatus)) {
        receipts.push({ label, signature, slot: s.slot, bytes: wire.length })
        return
      }
      await sleep(850)
    }
    throw Error('Confirmation pending. Check the signature before retrying.')
  }
  if (!(await rpc.getAccountInfo(recordAddress(id, id, slot), 'confirmed'))) {
    await send('Register', [publishRecord(id, id, payer, slot, BigInt(b.build.so.length), b.commitments)])
  }
  const registry = await checkRegistry(rpc, id, b)
  const trial = testPayment(id, payer, b.words.map(BigInt))
  await send('Payout and refund', trial.ix, trial.signers)
  if (await rpc.getAccountInfo(trial.vault, 'confirmed'))
    throw Error('Expected the rehearsal vault to close.')
  return { program: id.toBase58(), registry, receipts }
}
