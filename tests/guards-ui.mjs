import { createHash } from 'node:crypto'
import { PublicKey } from '@solana/web3.js'
import { execute, review } from '../src/deployment.ts'
import { compileGuard } from '../scripts/guard-build.mjs'
import { pilot } from '../scripts/guard-pilot.mjs'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const origin = process.env.ROOT || 'http://127.0.0.1:4173/'
let browser, site, child
try {
  if (!process.env.ROOT)
    site = await preview({ preview: { host: '127.0.0.1', port: 4173, strictPort: true } })
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--no-sandbox', '--disable-gpu'],
  })
  const page = await browser.newPage({ viewport: { width: 1320, height: 940 }, acceptDownloads: true })
  const errors = [],
    posts = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url())
  })
  page.setDefaultTimeout(45000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const visible = (t) => page.getByText(t, { exact: true }).first().waitFor()
  const label = (t) => page.getByLabel(t, { exact: true })
  const save = async (name) => {
    const download = page.waitForEvent('download')
    await button(name).click()
    return JSON.parse(readFileSync(await (await download).path()))
  }
  const fit = async () =>
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'Horizontal overflow',
    )
  await page.goto(origin + '#compiler?view=guards')
  await visible('Accepted')
  assert.deepEqual(await page.locator('.guard-board strong').allTextContents(), ['50', '51', 'Accepted'])
  await button('Change remainder +1').click()
  await visible('Rejected')
  await button('Restore remainder').click()
  await button('Build guard').click()
  await visible('Recorded example matched')
  await fit()
  mkdirSync('.build/browser', { recursive: true })
  await page.screenshot({ path: '.build/browser/guards.png', fullPage: true })
  const e = await save('Export evidence')
  assert.equal(e.cases.length, 21)
  assert.deepEqual(e.plan, await save('Export policy'))
  const file = page.waitForEvent('download')
  await button('Save guard.so').click()
  assert.equal(
    createHash('sha256')
      .update(readFileSync(await (await file).path()))
      .digest('hex'),
    e.commitments.binary,
  )
  await page.getByText('Check a devnet registry record', { exact: true }).click()
  await label('Devnet program ID').fill('invalid')
  await button('Check devnet').click()
  await visible('Enter a valid devnet program ID.')
  assert.deepEqual(posts, [])
  if (!process.env.ROOT) {
    // Read back real loader and registry account bytes from the in-memory validator.
    const { cluster, key, wallet } = await import('./devnet-vm.mjs')
    const k = key(),
      rpc = cluster(k),
      b = await compileGuard()
    const quote = await review(rpc, k.publicKey, b.build, { mode: 'deploy', extra: 0 })
    const { verified } = await execute(
      rpc,
      wallet(k),
      b.build,
      quote,
      () => {},
      () => {},
    )
    await pilot(rpc, k, new PublicKey(verified.program), b)
    await page.route('https://api.devnet.solana.com/**', async (route) => {
      const { id, method, params } = route.request().postDataJSON()
      let result
      if (method === 'getGenesisHash') result = await rpc.getGenesisHash()
      else {
        assert.equal(method, 'getMultipleAccounts')
        result = await rpc.getMultipleAccountsInfoAndContext(params[0].map((s) => new PublicKey(s)))
        result.value = result.value.map(
          (a) => a && { ...a, owner: a.owner.toBase58(), data: [a.data.toString('base64'), 'base64'] },
        )
      }
      await route.fulfill({
        json: { id, jsonrpc: '2.0', result },
        headers: { 'access-control-allow-origin': '*' },
      })
    })
    await label('Devnet program ID').fill(verified.program)
    await button('Check devnet').click()
    await visible('Commitments match')
  }
  await page.setViewportSize({ width: 375, height: 812 })
  await fit()
  await page.screenshot({ path: '.build/browser/guards-phone.png', fullPage: true })
  await label('Creator rate (bps)').fill('10001')
  assert.ok(await button('Build guard').isDisabled())
  assert.equal(await button('Export evidence').count(), 0)
  assert.equal(await page.getByText('Commitments match').count(), 0)
  await label('Creator rate (bps)').fill('3333')
  await button('Build guard').click()
  await visible('Reproducible build')
  await page.getByText(/Native checks pending/).waitFor()
  assert.deepEqual(await page.locator('.guard-board strong').allTextContents(), ['33', '68', 'Accepted'])
  await page.getByText('Release commitments and generated sources').click()
  await page.getByText('guard.rt', { exact: true }).click()
  await fit()
  if (process.env.VERIFIED_LOCAL && !process.env.ROOT) {
    child = spawn(process.execPath, ['scripts/verified-local.mjs'])
    const code = String((await once(child.stdout, 'data'))[0])
      .trim()
      .split(' ')
      .at(-1)
    await page.getByText('Run fresh native checks', { exact: true }).click()
    await label('Pairing code').fill('wrong')
    await button('Run local suite').click()
    await visible('Pairing code rejected.')
    await label('Pairing code').fill(code)
    await button('Run local suite').click()
    await visible('Local checks passed')
    const report = await save('Export evidence')
    assert.deepEqual(report.deltas, ['33', '68'])
    assert.ok(!JSON.stringify(report).includes(code))
    await fit()
  }
  assert.deepEqual(errors, [])
  console.log(
    'Guard build, certificate, export, registry input, policy invalidation, custom split and responsive layout passed.',
    child ? 'Fresh proofs passed.' : '',
  )
} catch (e) {
  const p = browser?.contexts()[0]?.pages()[0]
  if (p)
    console.error(
      (
        await p
          .locator('.guards')
          .textContent({ timeout: 2000 })
          .catch(() => '')
      )?.slice(0, 1600),
    )
  throw e
} finally {
  child?.kill()
  await browser?.close()
  site?.httpServer.close()
}
