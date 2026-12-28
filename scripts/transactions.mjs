// Devnet reads only. Even the executable client requires wallet approval.
import { readFileSync, statSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { devnetConnection } from '../src/deployment.ts'
import { deployment, defaultPools, USDC, WSOL } from '../src/transactions.ts'
import { discover, devnetQuote, inspectSwap } from '../src/transaction-sdk.ts'
const str = { type: 'string' }
const { values: v } = parseArgs({
  options: {
    pool: str,
    side: str,
    amount: str,
    tolerance: str,
    mode: str,
    verify: str,
    receipt: str,
    program: str,
    discover: { type: 'boolean' },
    from: str,
    to: str,
  },
})
if ([v.verify, v.receipt, v.program, v.discover].filter(Boolean).length > 1)
  throw Error('Choose one command.')
const display = (data) => console.log(JSON.stringify(data, null, 2))
if (v.verify) display(await inspectSwap(v.verify))
else if (v.receipt) {
  const stat = statSync(v.receipt)
  if (!stat.isFile() || stat.size > 600000) throw Error('Expected a transaction receipt under 600 KB.')
  display(await inspectSwap(JSON.parse(readFileSync(v.receipt, 'utf8'))))
} else if (v.program) display(await deployment(devnetConnection(), v.program))
else if (v.discover) display(await discover(v.from ?? WSOL, v.to ?? USDC))
else {
  const pool = v.pool ?? defaultPools[1]
  const order = {
    pool,
    side: v.side ?? (pool === defaultPools[0] ? 'BtoA' : 'AtoB'),
    mode: v.mode ?? 'in',
    amount: v.amount ?? '1000000',
    tolerance: v.tolerance ?? '50',
  }
  display((await devnetQuote(order)).route)
}
