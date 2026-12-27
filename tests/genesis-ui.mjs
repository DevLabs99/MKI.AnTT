import { chromium } from 'playwright'
import { preview } from 'vite'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const origin = process.env.ROOT || 'http://127.0.0.1:4173/'
const portable = origin.startsWith('file:')
let site, browser, child
try {
  if (!process.env.ROOT)
    site = await preview({ preview: { host: '127.0.0.1', port: 4173, strictPort: true } })
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--no-sandbox', '--disable-gpu'],
  })
  const page = await browser.newPage({ viewport: { width: 1380, height: 1024 }, acceptDownloads: true })
  page.setDefaultTimeout(35000)
  const errors = [],
    posts = []
  page.on('pageerror', (e) => {
    console.error(e.message)
    errors.push(e.message)
  })
  page.on('request', (r) => {
    if (r.method() === 'POST') posts.push(r.url())
  })
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const show = (s) => page.getByText(s, { exact: true }).first().waitFor()
  const field = (s) => page.getByLabel(s, { exact: true })
  const nav = async (name) => page.getByRole('link', { name, exact: true }).first().click()
  const fit = async () =>
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      'Overflow at ' + page.url(),
    )
  const run = () => btn('Run checks').click()
  const reports = JSON.parse(readFileSync('src/settlements.json'))
  await page.goto(origin + '#genesis/settlement')
  await show('Settlement guard')
  mkdirSync('.build', { recursive: true })
  await page.evaluate(() => document.fonts.ready)
  await fit()
  await page.screenshot({ path: '.build/genesis.png' })
  await btn('Next photograph').click()
  await run()
  await show('pass')
  await show('Receipt · ' + reports[0].id)
  const downloaded = page.waitForEvent('download')
  await btn('Receipt').click()
  const file = await (await downloaded).path()
  assert.deepEqual(JSON.parse(readFileSync(file)), reports[0])
  await btn('One unit short').click()
  await show('Below floor')
  assert.equal(await page.getByText('pass', { exact: true }).count(), 0)
  await run()
  await show('blocked')
  assert.equal(await page.getByText('Deploy and record on devnet').count(), 0)
  await btn('At minimum').click()
  await field('Check a saved receipt').setInputFiles(file)
  await show('Imported · unsigned, consistency only')
  await field('Quoted output').fill('0')
  assert(await btn('Run checks').isDisabled())
  await btn('At minimum').click()
  await page.goto(
    origin + '#genesis/receipt?' + new URLSearchParams({ ...reports[0].order, id: 'a'.repeat(64) }),
  )
  await show('Check a receipt')
  await run()
  await show('Receipt ID does not match this link.')
  await page.goto(
    origin + '#genesis/receipt?' + new URLSearchParams({ ...reports[0].order, id: reports[0].id }),
  )
  await run()
  await show('pass')
  console.log('Rebuilt both presets, checked rollback, round-trip, invalidation and receipt links.')
  await nav('Studio')
  await show('Program studio')
  await (
    portable
      ? page.locator('textarea[aria-label="Program source"]')
      : page.locator('.monaco-editor').first()
  ).waitFor()
  await btn('Check example build').click()
  await show('Build output')
  await fit()
  await btn('Rust').click()
  await btn('Check example build').click()
  await show('Build output')
  await btn('Rattle').click()
  await btn('Compile Rattle').click()
  await show('Build output')
  await field('New file name').fill('src/foo.rt')
  await btn('Add file').click()
  await btn('src/foo.rt').waitFor()
  assert.equal(await page.getByText('Build output', { exact: true }).count(), 0)
  await show('Saved locally')
  await page.reload()
  await btn('src/foo.rt').waitFor()
  await fit()
  await nav('DeFi lab')
  await show('Meteora reserves')
  await btn('DAMM v2 sample').click()
  await show('DAMM v2')
  await fit()
  await nav('Proof explorer')
  await show('Inspect program')
  await nav('Replay')
  await show('Transaction replay')
  await nav('Agents')
  await show('Run your own checks')
  await nav('Album')
  await page.locator('.mast').waitFor()
  await page.goto(origin + '#genesis/settlement')
  await show('Settlement guard')
  await page.setViewportSize({ width: 375, height: 812 })
  await fit()
  await page.screenshot({ path: '.build/genesis-phone.png' })
  await run()
  await show('pass')
  await fit()
  if (!process.env.ROOT) assert.deepEqual(posts, [])
  console.log('Studio, persistence, local builds, read-only tools, album and mobile layout passed.')
  if (process.env.VERIFIED_LOCAL) {
    child = spawn(process.execPath, ['scripts/verified-local.mjs'], {
      stdio: ['ignore', 'pipe', 'inherit'],
      env: { ...process.env, MKI_PROJECT: 'samples/rust' },
    })
    const token = String((await once(child.stdout, 'data'))[0]).match(/[a-f0-9]{48}/)[0]
    await field('Received').fill('9999')
    await page.locator('select').first().selectOption('local')
    await field('Private code').fill(token)
    await run()
    await page.getByText('Fresh · local runner', { exact: true }).waitFor({ timeout: 180000 })
    await show('pass')
    if (process.env.NATIVE_SBF) {
      await nav('Studio')
      await btn('Rust').click()
      await field('Local pairing code').fill(token)
      await btn('Build locally').click()
      await page.getByText('Local build completed twice.').waitFor({ timeout: 180000 })
    }
    console.log('Fresh local checks passed.')
  }
  for (const [name, title] of [
    ['Studio', 'Program studio'],
    ['DeFi lab', 'Meteora reserves'],
    ['Replay', 'Transaction replay'],
    ['Proof explorer', 'Inspect program'],
    ['Agents', 'Run your own checks'],
  ]) {
    await nav(name)
    await show(title)
    await fit()
  }
  assert.deepEqual(errors, [])
} finally {
  child?.kill()
  await browser?.close()
  site?.httpServer.close()
}
