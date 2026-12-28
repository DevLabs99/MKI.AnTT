import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync as read } from 'node:fs'
import { createHash } from 'node:crypto'
import { loadCompiler } from '../src/vendor/rattlec.js'
const sha = (x) => createHash('sha256').update(x).digest('hex')
const index = JSON.parse(read('public/engine/examples.json'))
const compiler = await loadCompiler(read('public/engine/rattlec.wasm'))
const outcomes = []
for (const [filename, source] of Object.entries(index.examples)) {
  const root = 'examples/' + filename,
    build = () => compiler.compileFiles(root, { [root]: source, ...index.lib })
  const a = build(),
    b = build()
  assert(a.ok, filename + ': ' + a.error)
  assert.deepEqual([...a.so.slice(0, 4)], [127, 69, 76, 70])
  assert(a.instructions > 0)
  assert.equal(sha(a.so), sha(b.so))
  outcomes.push({ file: filename, instructions: a.instructions, bytes: a.so.length, sha256: sha(a.so) })
}
assert(outcomes.length >= 18)
assert(!compiler.compile('bad source').ok)
const {
  instance: { exports: m },
} = await WebAssembly.instantiate(read('public/engine/models.wasm'), {})
assert.equal(m.creator(101n, 5000, 0), 50n)
assert.equal(m.creator(101n, 5000, 1), 51n)
assert.equal(m.budget_ok(650n, 350n, 1000n), 1)
assert.equal(m.budget_ok(650n, 351n, 1000n), 0)
assert.equal(m.release_ok(3n, 2n, 4n), 0)
assert.equal(m.deposit(100n, 100n, 5n, 1n), 1)
assert.equal(m.swap_output(10000n, 25000n, 1000n, 30), 2266n)
const book = JSON.parse(read('public/proofs/index.json'))
for (const r of book.records) {
  for (const [lang, proof] of [
    ['lean', r.lean],
    ['antt', r.antt],
  ]) {
    if (!proof) continue
    assert.equal(sha(proof.source), proof.sourceHash)
    assert.equal(
      sha(read('proofs/' + (proof.task === 'compile' ? 'programs/' : '') + r.key + '.' + lang)),
      proof.sourceHash,
    )
    if (proof.task === 'compile') {
      const cert = Buffer.from(proof.certificate, 'base64')
      assert.equal(sha(cert), proof.certificateHash)
      assert.equal(cert.subarray(0, 7).toString(), 'LSVMART')
      assert(proof.log.includes('CERTIFIED'))
    }
    if (proof.binary) assert.equal(sha(Buffer.from(proof.binary, 'base64')), proof.binaryHash)
  }
  if (r.bridge) {
    assert(r.bridge.ok)
    assert.equal(r.lean.sourceHash, r.bridge.sourceHash)
    assert(r.bridge.log.includes('PASSED:'))
  }
}
const request =
  [
    ['initialize', { protocolVersion: '2025-06-18' }],
    ['tools/list', {}],
    ...[
      ['compile_rattle', { name: 'hello.rt' }],
      ['prove_lean', { key: 'Fee' }],
      ['check_antt', { key: 'Fee' }],
      ['translate_proof', { key: 'Fee' }],
      ['compare_programs', { left: index.examples['hello.rt'], right: index.examples['hello.rt'] }],
      ['compile_rattle', { source: 'invalid' }],
      ['get_example', { name: '../example.rt' }],
      ['generate_client', { name: 'rattler_escrow.rt' }],
      ['about', {}],
      ['read_explore_entry', { name: 'Fee' }],
      ['explain_failure', { source: 'invalid' }],
      [
        'compile_rattle',
        { compiler: '0.1.0', root: 'src/main.rt', files: { 'src/main.rt': index.examples['unlock.rt'] } },
      ],
      ['compile_rattle', { root: '../hello.rt', files: { '../hello.rt': 'invalid' } }],
      ['genesis_policy', { quote: '10000', cap: '10000', tolerance: '50', received: '9950' }],
      ['genesis_verify', { quote: '10000', cap: '0', tolerance: '50', received: '9950' }],
      ['execution_quote', { pool: 'bad', side: 'AtoB', amount: '1', tolerance: '50' }],
      ['execution_rehearse', { pool: 'bad', side: 'AtoB', amount: '1', tolerance: '50' }],
      ['transaction_simulate', { wallet: 'unexpected' }],
      ['transaction_quote', { pool: 'bad', side: 'AtoB', amount: '1', tolerance: '50', mode: 'in' }],
      ['transaction_discover', { from: 'bad', to: 'bad' }],
      ['transaction_inspect', { signature: 'bad' }],
      ['pilot_quote', { cluster: 'testnet' }],
      ['pilot_preview', { secret: 'forbidden' }],
      ['pilot_receipt', { signature: 'bad' }],
    ].map(([name, args]) => ['tools/call', { name, arguments: args }]),
  ]
    .map(([method, params], id) => JSON.stringify({ jsonrpc: '2.0', id, method, params }))
    .join('\n') + '\n'
const child = spawnSync(process.execPath, ['agents/mki.mts'], {
  input: request,
  encoding: 'utf8',
  timeout: 90000,
})
assert.equal(child.status, 0, child.stderr)
const results = child.stdout
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l).result)
assert.equal(results[1].tools.length, 35)
assert.equal(
  JSON.parse(results[2].content[0].text).sha256,
  outcomes.find((o) => o.file === 'hello.rt').sha256,
)
for (let i = 3; i <= 5; i++) assert(JSON.parse(results[i].content[0].text).ok)
assert(JSON.parse(results[6].content[0].text).identical)
assert(results[7].isError && results[8].isError)
assert(JSON.parse(results[9].content[0].text).typescript.includes('TransactionInstruction'))
assert.equal(JSON.parse(results[10].content[0].text).tools.length, 35)
assert.equal(JSON.parse(results[11].content[0].text).key, 'Fee')
assert(JSON.parse(results[12].content[0].text).diagnostic)
assert(JSON.parse(results[13].content[0].text).sha256)
assert(results[14].isError)
assert.equal(JSON.parse(results[15].content[0].text).words[2], '9950')
assert(results[16].isError)
for (const name of ['execution_quote', 'execution_rehearse'])
  assert(results[1].tools.some((t) => t.name === name))
assert(results[17].isError && results[18].isError)
assert.equal(results[0].serverInfo.version, '1.5.0')
for (const name of [
  'transaction_simulate',
  'pilot_quote',
  'pilot_preview',
  'pilot_receipt',
  'transaction_quote',
  'transaction_discover',
  'transaction_inspect',
])
  assert(
    results[1].tools.some(
      (t) => t.name === name && t.annotations.readOnlyHint && !t.annotations.destructiveHint,
    ),
  )
for (let i = 19; i < 26; i++) assert(results[i].isError)
console.log(
  outcomes.length,
  'deterministic Rattle programs,',
  book.records.length,
  'records,',
  results[1].tools.length,
  'MCP tools. Runtime and negative checks passed.',
)
