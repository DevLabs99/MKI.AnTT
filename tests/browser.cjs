const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { mkdirSync } = require('node:fs')
const { spawn } = require('node:child_process')
const base = process.env.ROOT || 'http://127.0.0.1:5173/'
const dir = '.build/browser'
mkdirSync(dir, { recursive: true })
;(async () => {
  const b = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: process.env.CHROME_BIN ? ['--no-sandbox'] : [],
  })
  let worker
  try {
    const p = await b.newPage({ viewport: { width: 1440, height: 900 } })
    p.setDefaultTimeout(12000)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (e) => e.type() === 'error' && console.warn(e.text().slice(0, 130)))
    if (process.env.BRIDGE_TEST_RPC) {
      // Use Node's certificate store and proxy in CI. This forwards only read-only calls.
      const allowed = new Set([
        'getEpochInfo',
        'getMultipleAccounts',
        'getSlot',
        'getBlocks',
        'getVoteAccounts',
        'getClusterNodes',
        'getSignaturesForAddress',
      ])
      await p.route(
        /^https:\/\/(?:api\.devnet\.solana\.com|solana-rpc\.publicnode\.com)\//,
        async (route) => {
          const r = route.request()
          if (r.method() === 'OPTIONS')
            return route.fulfill({
              status: 204,
              headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
            })
          if (!allowed.has(r.postDataJSON()?.method)) return route.abort()
          try {
            const resp = await fetch(r.url(), {
              method: 'POST',
              body: r.postData(),
              headers: { 'content-type': 'application/json', Origin: new URL(base).origin },
            })
            await route.fulfill({
              status: resp.status,
              headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' },
              body: await resp.text(),
            })
          } catch {
            await route.abort()
          }
        },
      )
    }
    const snap = async (f) => {
      await p.waitForTimeout(450)
      await p.screenshot({ path: dir + '/' + f + '.png', fullPage: true })
    }
    const btn = (name) => p.getByRole('button', { name, exact: true })
    const goto = async (k) => {
      await p.goto(base + '#' + k)
      await p.waitForSelector('.desk')
      await p.waitForTimeout(250)
    }
    const entry = () => p.locator('.selection h1').innerText()
    const key = (t) => p.keyboard.press(t)
    const check = async (text) => p.getByText(text).first().waitFor()
    const testDownloads = async (label, file) => {
      const done = p.waitForEvent('download')
      await btn(label).click()
      const d = await done
      await d.saveAs(dir + '/' + file)
      assert(!(await d.failure()))
    }
    await p.goto(base + '#album')
    await p.waitForSelector('.selection')
    await p.evaluate(() => document.fonts.ready)
    await snap('album')
    assert.equal(await entry(), 'Compiler')
    assert(await p.locator('img').evaluateAll((els) => els.every((im) => im.naturalWidth > 0)))
    await key('ArrowRight')
    assert.equal(await entry(), 'Prover')
    await key('Enter')
    await p.locator('.p-result').first().waitFor()
    await check('Recorded translation')
    await snap('prover')
    await p.getByLabel('Lean 4 proof source').fill('-- custom')
    await check('Stored checks do not apply.')
    assert.equal(await p.locator('.p-result').count(), 0)
    await btn('Reset').click()
    await check('Recorded translation')
    await btn('AnTT').click()
    await check('AnTT · passed')
    await btn('Lean 4').click()
    if (process.env.TEST_WORKER) {
      worker = spawn('scripts/mki', ['serve'], {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, MKI_ORIGIN: new URL(base).origin },
      })
      const code = await new Promise((resolve, reject) => {
        let s = ''
        const timer = setTimeout(() => reject(Error('Pairing timeout')), 10000)
        worker.stderr.on('data', (chunk) => {
          s += chunk
          const found = s.match(/Pair in this tab only: ([\w-]{32})/)
          if (found) {
            clearTimeout(timer)
            resolve(found[1])
          }
        })
      })
      await p.getByText('Local worker · setup').click()
      await p.getByLabel('Local pairing code').fill(code)
      await btn('Pair worker').click()
      await btn('Run Lean 4').click()
      await check('Local run')
      await btn('Disconnect').click()
    }
    if (await p.locator('option[value=Noop]').count()) {
      await p.getByLabel('Choose a proof').selectOption('Noop')
      await testDownloads('Save .so ↓', 'Noop.so')
      await testDownloads('Save .cert ↓', 'Noop.cert')
    }
    await key('Escape')
    await btn('Grid view').click()
    await p.locator('.tiles button').first().click()
    await p.getByLabel('Rattle example').selectOption('rattler_counter.rt')
    await key('Control+Enter')
    await check('SHA-256 ·')
    await snap('compiler')
    await testDownloads('Save .so ↓', 'counter.so')
    await btn('IDL & client').click()
    await btn('Generate interfaces').click()
    await testDownloads('TypeScript ↓', 'client.ts')
    await btn('Deploy').click()
    await check('Connect Phantom')
    await p.getByLabel('Rattle source', { exact: true }).fill('invalid')
    await key('Control+Enter')
    await p.locator('[role=alert]').waitFor()
    assert.equal(await btn('Save .so ↓').count(), 0)
    p.once('dialog', (d) => d.accept())
    await btn('Reset').click()
    console.log(
      'Album navigation, proof status, worker, compiler, downloads, IDL, validation and wallet panel passed.',
    )
    await goto('verify')
    await key('Control+Enter')
    await p.getByLabel('Choose .so').setInputFiles(dir + '/counter.so')
    await check('Exact match ·')
    if (process.env.TEST_RPC) {
      await btn('Recheck').first().click()
      await p.getByText('Byte match · 0.1.0').waitFor({ timeout: 40000 })
      await snap('devnet')
    }
    await goto('compare')
    await btn('Benchmark').click()
    await check('First difference at byte')
    await check('Output   2266 Y')
    await snap('compare')
    await goto('archive')
    await p.getByLabel('Search files').fill('rattler_multisig')
    assert.equal(await p.locator('.entry').count(), 1)
    await goto('agents')
    await p.getByLabel('Filter MCP tools').fill('compile')
    assert.equal(await p.locator('.entry').count(), 2)
    await goto('network')
    if (process.env.TEST_RPC) await p.getByText('Confirmed slot').waitFor({ timeout: 30000 })
    await snap('network')
    await key('Control+k')
    await p.locator('.switcher[open]').waitFor()
    await key('Escape')
    await btn('MKI.AnTT album').click()
    await p.setViewportSize({ width: 390, height: 844 })
    await btn('Photo 01 Compiler').click()
    await snap('mobile')
    await p.mouse.move(310, 360)
    await p.mouse.down()
    await p.mouse.move(90, 360, { steps: 10 })
    await p.mouse.up()
    assert.equal(await entry(), 'Prover')
    for (const k of ['compiler', 'prover', 'compare', 'verify', 'network', 'archive', 'agents', 'docs']) {
      await goto(k)
      const overflow = await p.evaluate(() =>
        Array.from(document.querySelectorAll('.panel,.proof-room,.crumb,.row,main,header'))
          .filter((el) => el.getBoundingClientRect().right > innerWidth + 2)
          .map((el) => el.className),
      )
      assert.deepEqual(overflow, [], k + ' overflow')
      await snap('mobile-' + k)
    }
    console.log(
      'File matching, benchmark, archive, MCP search, mobile drag and all eight mobile layouts passed.',
    )
    assert.deepEqual(errors, [])
  } finally {
    worker?.kill()
    await b.close()
  }
})().catch((e) => {
  console.error(e.message.slice(0, 1300), e.stack?.split('\n').slice(-3))
  process.exitCode = 1
})
