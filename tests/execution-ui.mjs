import { chromium } from 'playwright'
import { preview } from 'vite'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import records from '../src/execution-records.json' with { type: 'json' }
const origin = process.env.ROOT || 'http://127.0.0.1:4173/'
let site, browser, child, page
try {
  mkdirSync('.build', { recursive: true })
  if (!process.env.ROOT)
    site = await preview({ preview: { host: '127.0.0.1', port: 4173, strictPort: true } })
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--no-sandbox', '--disable-gpu'],
  })
  page = await browser.newPage({ viewport: { width: 1370, height: 1024 }, acceptDownloads: true })
  page.setDefaultTimeout(40000)
  const errors = [],
    posts = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message.slice(0, 250))
  })
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const show = (text) => page.getByText(text, { exact: true }).first().waitFor()
  const fit = async () =>
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'Horizontal overflow',
    )
  const status = page.locator('.xe [role=status]')
  const verify = async () => {
    await page.waitForFunction(() => !document.querySelector('.xe fieldset')?.disabled)
    assert.equal(await status.innerText(), 'Quote, guard and receipt match.')
  }
  await page.goto(origin + '#genesis/execution')
  await show('Meteora swap')
  for (const [i, r] of records.entries()) {
    if (i) await page.setViewportSize({ width: 375, height: 812 })
    await button(r.q.venue).click()
    await show(r.id)
    await fit()
    await page.screenshot({ path: '.build/execution' + i + '.png', fullPage: true })
    if (process.env.MKI_PUBLIC_QUOTES) {
      await button('Get live quote').click()
      await page.waitForFunction(() => !document.querySelector('.xe fieldset')?.disabled, null, {
        timeout: 185000,
      })
      assert.match(await status.innerText(), /^Read-only quote/)
      await show('Fresh quote · ' + r.q.venue)
      await fit()
      await button(r.q.venue).click()
    }
    await button('Rebuild example').click()
    await verify()
    await page.getByText('At the minimum', { exact: true }).click()
    await show('Credit ' + BigInt(r.q.minimum).toLocaleString('en-US'))
    await page.getByText('One unit short', { exact: true }).click()
    await show('Credit 0')
    await fit()
    console.log(r.q.venue, 'rebuilt, floor and rollback match.')
  }
  const saved = page.waitForEvent('download')
  await button('Save receipt').click()
  const file = await (await saved).path()
  assert.deepEqual(JSON.parse(readFileSync(file)), records[1])
  await show('Check a saved swap')
  await page.getByText('Check a saved swap', { exact: true }).click()
  await page.getByLabel('Import receipt').setInputFiles(file)
  await verify()
  assert.equal(await page.getByText('Deploy and record on devnet').count(), 0)
  const bad = structuredClone(records[1])
  bad.cases[2].output = '1'
  await page.getByLabel('Import receipt').setInputFiles({
    name: 'changed.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(bad)),
  })
  await page.getByText(/Unexpected execution trace/).waitFor()
  await page.getByLabel('Input · raw units').fill('0')
  assert(await button('Get live quote').isDisabled())
  await button('DLMM').click()
  await page.getByText('Run a fresh simulation', { exact: true }).click()
  assert(await button('Run rehearsal').isDisabled())
  await fit()
  if (!process.env.ROOT && !process.env.MKI_PUBLIC_QUOTES) assert.deepEqual(posts, [])
  if (process.env.MKI_LIVE_TEST && !process.env.ROOT) {
    child = spawn(process.execPath, ['scripts/verified-local.mjs'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const code = String((await once(child.stdout, 'data'))[0])
      .trim()
      .split(' ')
      .at(-1)
    await page.getByRole('combobox', { name: 'Runner', exact: true }).selectOption('local')
    await page.getByLabel('Runner code').fill(code)
    await button('Run rehearsal').click()
    await page.waitForFunction(() => !document.querySelector('.xe fieldset')?.disabled, null, {
      timeout: 185000,
    })
    await verify()
    await show('Local · DLMM')
    await show('Deploy and record on devnet')
    console.log('Paired loopback runner verified a new DLMM rehearsal.')
  }
  assert.deepEqual(errors, [])
  console.log('Receipt export, import, altered trace rejection and mobile layout passed.')
} catch (e) {
  if (page)
    console.error(
      (
        await page
          .locator('body')
          .innerText({ timeout: 2000 })
          .catch(() => '')
      ).slice(0, 590),
    )
  throw e
} finally {
  child?.kill()
  await browser?.close()
  await site?.close()
}
