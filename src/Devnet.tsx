import { useState } from 'react'
import { Connection, type PublicKey, type Transaction } from '@solana/web3.js'
import { deploy } from './vendor/deploy.js'
import type { Build } from './program'

type Wallet = {
  publicKey: PublicKey
  connect: () => Promise<unknown>
  signAllTransactions: (items: Transaction[]) => Promise<Transaction[]>
}
type Review = { wallet: Wallet; address: string; cost: number; txs: number }
const rpc = new Connection('https://api.devnet.solana.com', 'confirmed')
export default function Devnet({ result }: { result: Build }) {
  const [msg, set] = useState(''),
    [pending, start] = useState(false),
    [receipt, finish] = useState(''),
    [review, check] = useState<Review>()
  async function connect(id: 'Phantom' | 'Solflare') {
    start(true)
    set('')
    check(undefined)
    try {
      const h = window as typeof window & { phantom?: { solana?: Wallet }; solflare?: Wallet }
      const wallet = id === 'Phantom' ? h.phantom?.solana : h.solflare
      if (!wallet?.signAllTransactions)
        throw Error('Open in a browser with ' + id + ' installed and enabled for this site.')
      await wallet.connect()
      const address = wallet.publicKey.toBase58()
      const [genesis, a, b, c] = await Promise.all([
        rpc.getGenesisHash(),
        ...[36, 45 + result.so.length, 37 + result.so.length].map((n) =>
          rpc.getMinimumBalanceForRentExemption(n),
        ),
      ])
      if (genesis !== 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG') throw Error('Cluster check failed')
      check({ wallet, address, cost: (a + b + c) / 1e9, txs: 2 + Math.ceil(result.so.length / 900) })
    } catch (e) {
      set(String(e))
    } finally {
      start(false)
    }
  }
  async function submit() {
    if (!review) return
    start(true)
    set('Checking devnet…')
    try {
      if (
        (await rpc.getGenesisHash()) !== 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' ||
        review.wallet.publicKey.toBase58() !== review.address
      )
        throw Error('Check the wallet and network again')
      const signed = await deploy(
        rpc,
        review.wallet.publicKey,
        result.so,
        (txs: Transaction[]) => review.wallet.signAllTransactions(txs),
        ((line: string) => set(line)) as () => void,
      )
      finish(signed.programId.toBase58())
      set('Confirmed on devnet. Save this address.')
    } catch (e) {
      set(String(e) + ' · Review wallet activity before retrying. Some setup transactions may have landed.')
    } finally {
      start(false)
      check(undefined)
    }
  }
  return (
    <section>
      <h2>Devnet deployment</h2>
      <p>
        Set your wallet to devnet. A new upgradeable program will be created. Your wallet pays test SOL and
        holds upgrade authority. A failed deployment may leave a funded buffer.
      </p>
      {!review && !receipt && (
        <div className="row">
          <button disabled={pending} onClick={() => connect('Phantom')}>
            Connect Phantom
          </button>
          <button disabled={pending} onClick={() => connect('Solflare')}>
            Connect Solflare
          </button>
        </div>
      )}
      {review && (
        <>
          <code>Authority · {review.address}</code>
          <p>
            {review.txs} transactions · up to {review.cost.toFixed(6)} devnet SOL for rent plus network
            fees. Review the program digest above before signing.
          </p>
          <div className="row">
            <button disabled={pending} onClick={submit}>
              Review in wallet
            </button>
            <button disabled={pending} onClick={() => check(undefined)}>
              Cancel
            </button>
          </div>
        </>
      )}
      <p role="status">{msg}</p>
      {receipt && (
        <a
          href={'https://explorer.solana.com/address/' + receipt + '?cluster=devnet'}
          target="_blank"
          rel="noreferrer"
        >
          {receipt}
        </a>
      )}
    </section>
  )
}
