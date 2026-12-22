const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const base = process.env.ROOT || 'http://127.0.0.1:4173/'
const dir = '.build/browser'
fs.mkdirSync(dir, { recursive: true })
async function ready(url) {
  for (let n = 0; n < 60; n++) {
    if (
      await fetch(url)
        .then((r) => r.status === 200)
        .catch(() => false)
    )
      return
    await new Promise((ok) => setTimeout(ok, 260))
  }
  throw Error('Server failed to start ' + url)
}
;(async () => {
  const tasks = []
  const start = (args) => tasks.push(spawn(process.execPath, args, { stdio: 'inherit' }))
  const remote = !!process.env.TEST_ENDPOINT
  if (!process.env.ROOT)
    start([
      'node_modules/vite/bin/vite.js',
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      '4173',
      '--strictPort',
    ])
  if (!remote) start(['lab/server.mjs'])
  let b, p
  try {
    if (!process.env.ROOT) await ready(base)
    if (!remote) await ready('http://127.0.0.1:41919/health')
    b = await chromium.launch({
      executablePath: process.env.CHROME_BIN || undefined,
      args: process.env.CHROME_BIN ? ['--no-sandbox'] : [],
    })
    p = await b.newPage({ viewport: { width: 1380, height: 960 }, acceptDownloads: true })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('requestfailed', (r) =>
      console.warn('Request failed', new URL(r.url()).hostname, r.failure()?.errorText),
    )
    if (remote && process.env.BRIDGE_TEST_RPC)
      await p.route(process.env.TEST_ENDPOINT + '/**', async (route) => {
        const req = route.request()
        const u = new URL(req.url())
        if (u.origin !== process.env.TEST_ENDPOINT || u.pathname !== '/v1/check') return route.abort()
        const res = await fetch(u, {
          method: req.method(),
          headers: {
            Origin: new URL(base).origin,
            'Content-Type': 'application/json',
            Authorization: req.headers().authorization || '',
          },
          body: req.postData() || undefined,
        })
        await route.fulfill({
          status: res.status,
          headers: {
            'content-type': 'application/json',
            'access-control-allow-origin': res.headers.get('access-control-allow-origin') || '',
          },
          body: await res.text(),
        })
      })
    p.setDefaultTimeout(26000)
    const btn = (name) => p.getByRole('button', { name, exact: true })
    const field = (name) => p.getByLabel(name, { exact: true })
    const getReport = async () => {
      await p.locator('.labReport').waitFor({ timeout: 85000 })
      const down = p.waitForEvent('download')
      await btn('Report JSON ↓').click()
      const file = await down,
        raw = fs.readFileSync(await file.path(), 'utf8')
      assert(!process.env.MKI_ACCESS_CODE || !raw.includes(process.env.MKI_ACCESS_CODE))
      return JSON.parse(raw)
    }
    const worker = async () => {
      if (remote) {
        await field('Worker location').selectOption('cloud')
        await field('Staging access code').fill(process.env.MKI_ACCESS_CODE)
      } else await field('Worker location').selectOption('local')
    }
    const snap = (name) => p.screenshot({ path: dir + '/' + name + '.png', fullPage: true })
    const overflow = async () =>
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    p.on('dialog', (d) => d.accept())
    await p.goto(base + '#compiler')
    await btn('Project files').click()
    await p
      .getByText(/Saved in this browser/)
      .first()
      .waitFor()
    await btn('Build project').click()
    await btn('Simulate').waitFor()
    await worker()
    await btn('Simulate').click()
    let report = await getReport()
    assert(report.pass && report.vm.cases[0].units > 0 && !report.proof)
    assert(report.build.files['examples/src/number.rt'])
    await snap('project-build')
    await btn('src/number.rt').click()
    const old = await field('Project source').inputValue()
    assert.match(old, /fn zero/)
    await field('Project source').fill('pub fn zero() -> u64 { 1 }')
    await p.waitForTimeout(120)
    assert.equal(await btn('Report JSON ↓').count(), 0)
    await btn('Build project').click()
    await btn('Simulate').click()
    const changed = await getReport()
    assert(!changed.pass && changed.build.inputHash !== report.build.inputHash)
    await field('Project source').fill(old)
    await field('New path').fill('src/extra.rt')
    await btn('Add').click()
    await field('Project source').fill('pub fn extra() -> u64 { 2 }')
    await field('New path').fill('src/third.rt')
    await btn('Rename').click()
    await p
      .getByText(/Saved in this browser/)
      .first()
      .waitFor()
    await p.reload()
    await btn('Project files').click()
    await btn('src/third.rt').click()
    assert.match(await field('Project source').inputValue(), /extra/)
    await btn('Remove').click()
    const pending = p.waitForEvent('download')
    await btn('Export ZIP ↓').click()
    const dl = await pending
    await p.locator('.labImport summary').click()
    await field('Repository ZIP').setInputFiles({
      name: 'saved.zip',
      mimeType: 'application/zip',
      buffer: fs.readFileSync(await dl.path()),
    })
    await p.getByText('saved', { exact: true }).first().waitFor()
    await p.setViewportSize({ width: 390, height: 844 })
    await snap('mobile-project')
    await overflow()
    await p.setViewportSize({ width: 1380, height: 960 })
    console.log(
      'Build, VM simulation, stale report invalidation, add/rename/remove, restore and ZIP passed',
    )
    await btn('Examples').click()
    await field('Rattle example').selectOption('rattler_escrow.rt')
    await p.keyboard.press('Control+Enter')
    await btn('Test & prove').click()
    await worker()
    await btn('Run suite').click()
    report = await getReport()
    assert(report.pass && report.trace.pass && report.proof.pass && report.vm.cases.length === 4)
    assert(report.build.compilerHash && report.build.inputHash)
    await snap('paired')
    await field('Model statement').fill('paid = 0\n=> paid = 0')
    assert.equal(await btn('Report JSON ↓').count(), 0)
    await btn('Run suite').click()
    const stale = await getReport()
    assert(!stale.pass && stale.proof.pass && stale.vm.pass && !stale.trace.pass)
    await field('Rattle source').fill('bad source')
    assert.equal(await btn('Report JSON ↓').count(), 0)
    await p.goto(base + '#prover')
    await btn('Custom proof').click()
    await worker()
    await field('Model statement').fill('x <= y\n=> x <= y')
    await p.getByText('Proof scripts & exact source', { exact: true }).click()
    await field('Lean script').fill('by exact h0')
    await field('AnTT proof term').fill('h0')
    await btn('Check both proofs').click()
    const proof = await getReport()
    assert(proof.pass && !proof.vm && proof.proof.lean.source.includes('by exact h0'))
    await p.setViewportSize({ width: 390, height: 844 })
    await overflow()
    await snap('mobile-claim')
    await field('Lean script').fill('by sorry')
    assert(await btn('Check both proofs').isDisabled())
    assert.equal(await btn('Report JSON ↓').count(), 0)
    console.log(
      'Dual proof, successful and false escrow traces, report download, restricted syntax, mobile layout passed',
    )
    // Keep the batch checks local so staging runs do not send additional jobs.
    if (!remote) {
      assert.equal(new URL(p.url()).hash, '#prover?view=lab')
      await p.reload()
      await worker()
      const check = (text) => p.getByText(text, { exact: true }).first().waitFor({ timeout: 85000 })
      const claim = field('Model statement')
      const baseline = await claim.inputValue()
      await btn('Check both proofs').click()
      await check('Both passed')
      await btn('Save version').click()
      await p.getByText(/as the comparison baseline/).waitFor()
      await claim.fill('prior + delta = current\n=> current <= prior')
      await btn('Proof Diff').click()
      await check('Conclusion')
      await check('Recheck needed')
      await btn('Regression Lab').click()
      await btn('Search for counterexamples').click()
      await check('Counterexample found')
      await btn('Proof Diff').click()
      await btn('Restore claim and methods').click()
      assert.equal(await claim.inputValue(), baseline)
      await btn('Invariant Generator').click()
      await btn('Use delta <= current').click()
      assert.match(await claim.inputValue(), /=> delta <= current/)
      await btn('Verification Passport').click()
      const [passport] = await Promise.all([
        p.waitForEvent('download'),
        btn('Export draft passport ↓').click(),
      ])
      const raw = fs.readFileSync(await passport.path(), 'utf8')
      const upload = (text) =>
        field('Import passport').setInputFiles({
          name: 'model.json',
          mimeType: 'application/json',
          buffer: Buffer.from(text),
        })
      await upload(raw)
      await check('Checksum matched · unsigned record')
      await btn('Load for recheck').click()
      assert.equal(await btn('Report JSON ↓').count(), 0)
      await btn('Verification Passport').click()
      await upload(raw.replace('delta', 'amount'))
      await p.getByText(/Import rejected/).waitFor()
      await p.reload()
      await worker()
      await btn('Proof Monitor').click()
      await p.getByText(/1 \/ 12 saved/).waitFor()
      await btn('Regression Lab').click()
      await btn('Run 5 built-ins').click()
      const rows = p.locator('.intReplay')
      await rows.filter({ hasText: 'multisig · Unchanged · Both passed' }).waitFor({ timeout: 160000 })
      assert.equal(await rows.filter({ hasText: 'Unchanged · Both passed' }).count(), 5)
      await btn('Replay saved (1)').click()
      await rows.filter({ hasText: 'Unchanged · Both passed' }).waitFor({ timeout: 85000 })
      await btn('Dual Checker').click()
      await p.getByText('Proof scripts & exact source', { exact: true }).click()
      await field('Lean script').fill('by rfl')
      await btn('Check both proofs').click()
      await check('Disagreement')
      await p.setViewportSize({ width: 375, height: 810 })
      for (const tab of [
        'Proof Monitor',
        'Verification Passport',
        'Regression Lab',
        'Invariant Generator',
        'Proof Diff',
        'Dual Checker',
      ]) {
        await btn(tab).click()
        await overflow()
      }
      console.log('Verification panels, counterexample, passport, replay and checker disagreement passed')
    }
    assert.deepEqual(errors, [])
  } catch (e) {
    if (p) console.error((await p.locator('body').innerText()).slice(-690))
    throw e
  } finally {
    await b?.close()
    for (const proc of tasks) proc.kill()
  }
})().catch((e) => {
  console.error(e.stack?.slice(0, 850))
  process.exitCode = 1
})
