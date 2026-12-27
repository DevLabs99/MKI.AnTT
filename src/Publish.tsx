import { useState } from 'react'
import { PublicKey, Transaction } from '@solana/web3.js'
import { devnetConnection, inspect, type Wallet } from './deployment'
import { publishRecord, recordAddress, checkRegistry } from './guard-client'
import type { Settlement } from './genesis.ts'
import type { ExecutionCommitments } from './guard-client.ts'
import Devnet from './Devnet'

export default function Publish({
  b,
}: {
  b: Pick<Settlement, 'build'> & { commitments: Settlement['commitments'] | ExecutionCommitments }
}) {
  const [id, enter] = useState(''),
    [msg, say] = useState(''),
    [pending, busy] = useState(false),
    [sig, submitted] = useState('')
  async function run(provider?: 'Phantom' | 'Solflare') {
    busy(true)
    say('Checking the current deployment…')
    submitted('')
    try {
      const program = new PublicKey(id),
        rpc = devnetConnection()
      if (provider) {
        const h = window as typeof window & { phantom?: { solana?: Wallet }; solflare?: Wallet }
        const wallet = provider === 'Phantom' ? h.phantom?.solana : h.solflare
        if (!wallet?.signTransaction) throw Error('Enable this wallet and select devnet.')
        await wallet.connect()
        const user = wallet.publicKey
        const a = await inspect(rpc, id, b.build)
        if (!user || !a.matches || a.authority !== user.toBase58())
          throw Error('Requires matching program bytes and upgrade authority.')
        const slot = BigInt(a.deployedSlot),
          pda = recordAddress(program, program, slot)
        if (!(await rpc.getAccountInfo(pda, 'confirmed'))) {
          const block = await rpc.getLatestBlockhash('confirmed')
          const tx = new Transaction({ feePayer: user, recentBlockhash: block.blockhash }).add(
            publishRecord(program, program, user, slot, BigInt(b.build.so.length), b.commitments),
          )
          const bytes = tx.serializeMessage()
          say('Review registration in your wallet. The publisher covers devnet rent and fees.')
          const signed = await wallet.signTransaction(tx)
          if (
            !signed.serializeMessage().equals(bytes) ||
            !signed.verifySignatures() ||
            !wallet.publicKey?.equals(user)
          )
            throw Error('Signature or transaction changed.')
          const latest = await inspect(rpc, id, b.build)
          if (!latest.matches || latest.deployedSlot !== a.deployedSlot || a.authority !== latest.authority)
            throw Error('Deployment changed.')
          const signature = await rpc.sendRawTransaction(signed.serialize(), {
            skipPreflight: false,
            preflightCommitment: 'confirmed',
          })
          submitted(signature)
          if ((await rpc.confirmTransaction({ ...block, signature }, 'confirmed')).value.err)
            throw Error('Record failed.')
        }
      }
      const r = await checkRegistry(rpc, program, b)
      say(
        'Current authority, program bytes and commitments match at slot ' +
          r.observed +
          '. Record ' +
          r.record,
      )
    } catch (e) {
      say(e instanceof Error ? e.message : String(e))
    } finally {
      busy(false)
    }
  }
  return (
    <>
      <Devnet result={b.build} />
      <h2>Register this build</h2>
      <p>
        Use the upgrade authority to publish {'source' in b.commitments ? 'six execution' : 'four build'}{' '}
        commitments. The record is an authority statement. Registration spends test SOL.
      </p>
      <fieldset className="gline grow" disabled={pending}>
        <label>
          Deployed program
          <input
            value={id}
            onChange={(e) => {
              enter(e.target.value.trim())
              say('')
              submitted('')
            }}
          />
        </label>
        <button onClick={() => run()}>Check record</button>
        {(['Phantom', 'Solflare'] as const).map((k) => (
          <button key={k} onClick={() => run(k)}>
            Register · {k}
          </button>
        ))}
      </fieldset>
      <p role="status">{msg}</p>
      {sig && (
        <a href={'https://explorer.solana.com/tx/' + sig + '?cluster=devnet'}>
          View registration transaction
        </a>
      )}
    </>
  )
}
