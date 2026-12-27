import { Connection } from '@solana/web3.js'

// PublicNode accepts ten accounts per call. Never price with mixed slots.
// When the bank advances between responses, discard the entire read.
export async function atOneSlot<K, V>(
  keys: K[],
  read: (keys: K[]) => Promise<{ context: { slot: number }; value: V[] }>,
) {
  if (!keys.length || keys.length > 20) throw Error('Unsupported quote account count.')
  const pages = [keys.slice(0, 10)]
  if (keys.length > 10) pages.push(keys.slice(10))
  for (let attempt = 0; attempt < 3; attempt++) {
    const replies = await Promise.all(pages.map((page) => read(page)))
    if (
      replies.some(
        (r, i) =>
          r.value.length !== pages[i].length || !Number.isSafeInteger(r.context.slot) || r.context.slot < 1,
      )
    )
      throw Error('Incomplete bank response.')
    const { context } = replies[0]
    if (replies.every((r) => r.context.slot === context.slot))
      return { context, value: replies.flatMap((r) => r.value) }
  }
  throw Error('The bank changed during the quote. Please refresh.')
}

export class BrowserQuoteRpc extends Connection {
  constructor(signal: AbortSignal) {
    super('https://solana-rpc.publicnode.com', {
      commitment: 'confirmed',
      disableRetryOnRateLimit: true,
      fetch: (url, options) =>
        fetch(url, {
          ...options,
          credentials: 'omit',
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
        }),
    })
  }
  override getMultipleAccountsInfoAndContext(
    ...[keys, config]: Parameters<Connection['getMultipleAccountsInfoAndContext']>
  ) {
    return atOneSlot(keys, (page) => super.getMultipleAccountsInfoAndContext(page, config))
  }
}
