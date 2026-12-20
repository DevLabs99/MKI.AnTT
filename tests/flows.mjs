import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync, mkdirSync } from 'node:fs'
import { chromium } from 'playwright'
import { PublicKey } from '@solana/web3.js'
import { preview } from 'vite'
import { key, cluster } from './devnet-vm.mjs'
import { ecosystem } from '../lab/ecosystem.mjs'
import { analytics } from '../lab/network.mjs'
const staging = 'http://127.0.0.1:41919'
const a = key(),
  b = key(),
  rpc = cluster(a, b)
const site = await preview({ preview: { host: '127.0.0.1', port: 4185, strictPort: true } })
const origin = 'http://127.0.0.1:4185'
const moderator = randomBytes(32).toString('hex'),
  submitter = randomBytes(32).toString('hex')
function encode(a) {
  return a ? { ...a, owner: a.owner.toBase58(), data: [a.data.toString('base64'), 'base64'] } : null
}
const multiple = async (ids) => {
  const r = await rpc.getMultipleAccountsInfoAndContext(ids.map((x) => new PublicKey(x)))
  return { ...r, value: r.value.map(encode) }
}
const network = analytics(async (_chain, method, params) => {
  if (method === 'getMultipleAccounts') return multiple(params[0])
  if (method === 'getVoteAccounts')
    return {
      current: [
        {
          votePubkey: a.publicKey.toBase58(),
          nodePubkey: b.publicKey.toBase58(),
          commission: 5,
          activatedStake: 10e9,
          lastVote: 90,
        },
      ],
      delinquent: [],
    }
  if (method === 'getEpochInfo') return { epoch: 4, absoluteSlot: 95, slotIndex: 5, slotsInEpoch: 100 }
  if (method === 'getRecentPerformanceSamples')
    return Array.from({ length: 12 }, (_, i) => ({
      slot: 95 - i,
      numTransactions: 5100 + (i % 4) * 1500,
      numNonVoteTransactions: 3000,
      numSlots: 145,
      samplePeriodSecs: 60,
    }))
  throw Error(method)
})
const directory = ecosystem({ folder: ':memory:', network, moderator, submitter, publicReads: true })
const local = createServer((req, res) =>
  directory.route(
    req,
    res,
    (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(data))
    },
    [origin],
  ),
).listen(0, '127.0.0.1')
await once(local, 'listening')
const dir = '.build/browser'
mkdirSync(dir, { recursive: true })
let browser, p
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: process.env.CHROME_BIN ? ['--no-sandbox'] : [],
  })
  p = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(30000)
  await p.addInitScript(
    ({ keys }) => {
      const wallet = (i, batch) => {
        const { payer, secret } = keys[i]
        const sign = async (tx) => {
          if (window.rejectWallet) {
            window.rejectWallet = false
            throw Error('Rejected by test wallet')
          }
          if (tx.feePayer.toBase58() !== payer) throw Error('Wrong fee payer')
          tx.partialSign({ publicKey: tx.feePayer, secretKey: Uint8Array.from(secret) })
          return tx
        }
        return {
          publicKey: { toBase58: () => payer },
          connect: async () => {},
          ...(batch
            ? { signAllTransactions: (txs) => Promise.all(txs.map(sign)) }
            : { signTransaction: sign }),
        }
      }
      window.phantom = { solana: wallet(0, true) }
      window.solflare = wallet(1, false)
    },
    { keys: [a, b].map((k) => ({ payer: k.publicKey.toBase58(), secret: [...k.secretKey] })) },
  )
  await p.route(staging + '/**', async (route) => {
    const r = route.request(),
      u = new URL(r.url())
    const headers = {
      'content-type': 'application/json',
      origin,
      authorization: r.headers().authorization || '',
    }
    const res = await fetch('http://127.0.0.1:' + local.address().port + u.pathname + u.search, {
      headers,
      method: r.method(),
      body: r.postData() ?? undefined,
    })
    await route.fulfill({
      status: res.status,
      headers: { 'access-control-allow-origin': origin, 'content-type': 'application/json' },
      body: await res.text(),
    })
  })
  await p.route('https://api.devnet.solana.com/**', async (route) => {
    const { id, method, params = [] } = route.request().postDataJSON(),
      state = (value) => ({ context: { slot: rpc.slot() }, value })
    async function serve() {
      switch (method) {
        case 'getGenesisHash':
          return rpc.getGenesisHash()
        case 'getBalance':
          return state(await rpc.getBalance(new PublicKey(params[0])))
        case 'getMinimumBalanceForRentExemption':
          return rpc.getMinimumBalanceForRentExemption(params[0])
        case 'getAccountInfo':
          return state(encode(await rpc.getAccountInfo(new PublicKey(params[0]))))
        case 'getMultipleAccounts':
          return multiple(params[0])
        case 'getLatestBlockhash':
          return state(await rpc.getLatestBlockhash())
        case 'getBlockHeight':
          return rpc.getBlockHeight()
        case 'getSignatureStatuses':
          return state((await rpc.getSignatureStatuses(params[0])).value)
        case 'sendTransaction':
          return rpc.sendRawTransaction(Buffer.from(params[0], 'base64'))
        default:
          throw Error('Unexpected method ' + method)
      }
    }
    try {
      await route.fulfill({
        json: { jsonrpc: '2.0', id, result: await serve() },
        headers: { 'access-control-allow-origin': origin },
      })
    } catch (e) {
      errors.push(e.message)
      await route.abort()
    }
  })
  await p.route('https://solana-rpc.publicnode.com/**', async (route) => route.abort())
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const field = (name) => p.getByLabel(name, { exact: true })
  const check = (text) => p.getByText(text, { exact: false }).first().waitFor()
  const shot = async (name) => p.screenshot({ path: dir + '/' + name + '.png' })
  await p.goto(origin + '/#compiler')
  await field('Rattle example').selectOption('hello.rt')
  await p.keyboard.press('Control+Enter')
  await btn('Deploy').click()
  await btn('Connect Phantom').click()
  await btn('Review transaction').click()
  const program = (await p.locator('.quote05 p').first().innerText()).match(/Program · (\w+)/)[1]
  await p.evaluate(() => {
    window.rejectWallet = true
  })
  await btn('Review in wallet').click()
  await check('Rejected by test wallet')
  assert.equal(rpc.statuses.size, 0)
  await btn('Review transaction').click()
  const target = (await p.locator('.quote05 p').first().innerText()).match(/Program · (\w+)/)[1]
  assert.notEqual(target, program)
  await btn('Review in wallet').click()
  await check('Confirmed on devnet.')
  assert.equal(rpc.statuses.size, 3)
  await btn('Review transaction').click()
  await btn('Review in wallet').click()
  await check('Confirmed on devnet.')
  assert(rpc.logs.some((x) => x.includes('hello from Rattle')))
  const [download] = await Promise.all([p.waitForEvent('download'), btn('Export receipt').click()])
  const receipt = JSON.parse(readFileSync(await download.path(), 'utf8'))
  assert(receipt.report.matches && receipt.receipt.mode === 'invoke')
  await btn('Transfer authority').click()
  const recipient = b.publicKey.toBase58()
  await field('New authority wallet').fill(recipient)
  await btn('Review transaction').click()
  assert(await btn('Review in wallet').isDisabled())
  await field('Confirm the new wallet address').fill(recipient)
  await btn('Review in wallet').click()
  await check('Confirmed on devnet.')
  await btn('Switch wallet').click()
  const source = field('Rattle source')
  await source.fill((await source.inputValue()).replace('hello from Rattle', 'MKI after upgrade'))
  await p.keyboard.press('Control+Enter')
  await btn('Deploy').click()
  await btn('Connect Solflare').click()
  await btn('Upgrade').click()
  await field('Program ID').fill(target)
  await btn('Review transaction').click()
  await field('Confirm the program address').fill(target)
  await btn('Review in wallet').click()
  await check('Confirmed on devnet.')
  await btn('Review transaction').click()
  await btn('Review in wallet').click()
  await check('Confirmed on devnet.')
  assert(rpc.logs.some((x) => x.includes('MKI after upgrade')))
  await btn('Export receipt').scrollIntoViewIfNeeded()
  await shot('deploy05')
  console.log(
    'Browser wallet adapters with ephemeral signers and LiteSVM passed rejection, deploy, invocation, receipt, transfer, upgrade and reinvocation.',
  )
  await p.goto(origin + '/#archive')
  await btn('Submit').click()
  await field('Project name').fill('Browser demo')
  await field('Public description').fill('Program deployed by the browser test.')
  await field('Deployed program address').fill(target)
  await field('Submission code').fill(submitter)
  await btn('Submit for review').click()
  await check('Submitted for review.')
  await btn('Review').click()
  await field('Moderator code').fill(moderator)
  await btn('Load review list').click()
  p.once('dialog', (d) => d.accept())
  await btn('Approve').click()
  await check('No projects in this queue.')
  await btn('Explore').click()
  await field('Search directory').fill('Browser demo')
  await btn('Search directory').click()
  await check('1–1 of 1')
  await btn('Inspect on chain').click()
  await check('Matches the recorded deployment.')
  await shot('directory05')
  assert(
    !(await p.evaluate(
      ({ moderator, submitter }) =>
        [moderator, submitter].some((s) => JSON.stringify(localStorage).includes(s)),
      { moderator, submitter },
    )),
  )
  await p.goto(origin + '/#network')
  await btn('Validator pulse').click()
  await check('Total TPS')
  await p.waitForTimeout(350)
  await shot('pulse05')
  await p.setViewportSize({ width: 390, height: 844 })
  await shot('pulse05-mobile')
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await p.goto(origin + '/#agents')
  await check('Hosted MCP')
  const [sdk] = await Promise.all([p.waitForEvent('download'), p.getByText('TypeScript SDK ↓').click()])
  assert.equal(sdk.suggestedFilename(), 'mki-sdk.ts')
  assert.deepEqual(errors, [])
  console.log(
    'Directory submission, moderation, deployment recheck, mobile analytics and SDK download passed.',
  )
} catch (e) {
  if (p) {
    console.error('State:', (await p.locator('body').innerText()).slice(-640))
    await p.screenshot({ path: dir + '/failure05.png' })
  }
  throw e
} finally {
  await browser?.close()
  local.close()
  directory.close()
  site.httpServer.closeAllConnections()
  site.httpServer.close()
}
