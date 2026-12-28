/**
 * MKI.AnTT MCP server. Node 22.18+ with native TypeScript support.
 * Stdio only. No wallet, arbitrary remote fetches, or user-supplied native execution.
 */
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { makeInterfaces } from '../src/interfaces.ts'
import { loadCompiler } from '../src/vendor/rattlec.js'
const root = new URL('../', import.meta.url)
const file = (name: string) => readFile(new URL(name, root))
const index = JSON.parse(String(await file('public/engine/examples.json')))
const registry = JSON.parse(String(await file('public/proofs/index.json')))
const compiler = await loadCompiler(await file('public/engine/rattlec.wasm'))
const sha = (s: Uint8Array | string) => createHash('sha256').update(s).digest('hex')
const rules = registry.records
const topics: Record<string, string> = {
  start:
    'Use get_example, compile_rattle, inspect_proofs, compare_programs and verify_program. The latter reads Solana accounts without signing.',
  proof:
    'A model theorem covers the statement under its premises. A successful byte comparison only identifies the deployed build. The translation checker uses the translated definitions in AnTT.',
  build:
    'Write an entrypoint in Rattle. Use a matching filename for library imports. Rattler creates projects and TypeScript clients. A new source revision needs new checks.',
  native:
    'Use the bundled worker for native proof jobs. Lean runs through the Lean toolchain. AnTT runs without a cache. Edits require review and a local CLI invocation.',
  network:
    'Choose devnet or mainnet. Read-only public RPCs can throttle requests. A node version is not a proof of the identity of its operator.',
  limitations:
    'Research tools, devnet only for deployment. No agent holds a wallet. Do not rely on an earlier check after an upgrade.',
}
type Args = Record<string, unknown>
type Method = {
  name: string
  description: string
  inputSchema: { type: string; properties: Args; required: string[]; additionalProperties: false }
  annotations: { readOnlyHint: boolean; destructiveHint: boolean }
}
const specifications: Method[] = []
const handlers = new Map<string, (a: Args) => unknown>()
const str = { type: 'string', maxLength: 131072 }
const cluster = { type: 'string', enum: ['mainnet', 'devnet'], default: 'devnet' }
const address = { type: 'string', pattern: '^[1-9A-HJ-NP-Za-km-z]{32,44}$' }
const bool = { type: 'boolean' }
const program = {
  name: str,
  source: str,
  root: str,
  files: { type: 'object', additionalProperties: str, maxProperties: 48 },
}
const compilerChoice = { type: 'string', enum: ['0.4.0', '0.1.0'] }
const legacyCompiler = await loadCompiler(await file('public/engine/rattle_svm-0.1.0.wasm'))
function virtualPath(name: string) {
  if (!name || name.length > 140 || !/^([a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.rt$/.test(name))
    throw Error('Use relative .rt paths without dot segments')
  return name
}
function customFiles(a: Args) {
  const accepted: Record<string, string> = {}
  if (a.files === undefined) return accepted
  if (!a.files || Array.isArray(a.files) || typeof a.files !== 'object' || Object.keys(a.files).length > 48)
    throw Error('Expected up to 48 virtual files')
  let len = 0
  for (const [path, text] of Object.entries(a.files)) {
    if (typeof text !== 'string' || (len += Buffer.byteLength(text)) > 512 * 1024)
      throw Error('Limit 512 KiB of virtual source')
    accepted[virtualPath(path)] = text
  }
  return accepted
}
function tool(
  name: string,
  description: string,
  properties: Args,
  required: string[],
  run: (a: Args) => unknown,
) {
  specifications.push({
    name,
    description,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false },
  })
  handlers.set(name, run)
}
function findProof(a: Args) {
  const record = rules.find((r: Args) => r.key === a.key)
  if (!record) throw Error('Choose a listed proof key')
  return record
}
function snippet(a: Args) {
  const path = virtualPath(typeof a.root === 'string' ? a.root : 'examples/' + String(a.name || 'hello.rt'))
  const name = path.split('/').at(-1)!
  const extra = customFiles(a)
  const source = a.source ?? extra[path] ?? (a.root ? undefined : index.examples[name])
  if (typeof source !== 'string' || !source.trim() || Buffer.byteLength(source) > 131072)
    throw Error('Provide up to 128 KiB of source or a bundled example')
  return { name, source, path, extra }
}
function compile(a: Args) {
  const { name, source, path, extra } = snippet(a)
  const toolchain = a.compiler === '0.1.0' ? legacyCompiler : compiler
  const r = toolchain.compileFiles(path, { ...index.lib, ...extra, [path]: source })
  if (!r.ok) throw Error(r.error || 'Compile failed')
  return { name, source, so: r.so as Uint8Array, asm: r.asm, instructions: r.instructions }
}
function info(bytes: Uint8Array) {
  return { bytes: bytes.length, sha256: sha(bytes) }
}
function compare(a: Uint8Array, b: Uint8Array) {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (i === a.length && b.subarray(i).every((v) => v === 0)) return { match: true, padding: b.length - i }
  if (i === a.length) while (i < b.length && b[i] === 0) i++
  return { match: false, firstDifference: i }
}
tool('about', 'Capabilities, checks and trusted boundaries of the local server.', {}, [], () => ({
  name: '[MKI.AnTT]',
  versions: registry.versions,
  programs: Object.keys(index.examples).length,
  compiler: ['0.4.0', '0.1.0'],
  tools: specifications.map((t) => t.name),
  wallet: false,
  limits: topics.limitations,
}))
tool(
  'read_explore_entry',
  'Read a built-in program with a freshly compiled digest or a specific checked model.',
  { name: str },
  ['name'],
  (a) => {
    const name = String(a.name)
    const record = rules.find(
      (r: Args) => r.key === name || r.title === name || r.key + ' · ' + r.title === name,
    )
    if (record) return record
    const p = compile({ name })
    return { name, source: p.source, ...info(p.so), instructions: p.instructions }
  },
)
tool(
  'explain_failure',
  'Locate a Rattle compiler diagnostic or examine a supplied log locally.',
  { ...program, log: str, compiler: compilerChoice },
  [],
  (a) => {
    let text = String(a.log ?? '')
    if (!text) {
      try {
        const p = compile(a)
        return {
          compiled: true,
          ...info(p.so),
          message: 'No compile failure. Provide a runtime log for a transaction error.',
        }
      } catch (e) {
        text = e instanceof Error ? e.message : String(e)
      }
    }
    const pos = /(?:^|\s)(?:([^\s:]+\.rt):)?(\d+):(\d+):/.exec(text)
    let line
    if (pos && (a.source || a.name || a.files)) {
      const source = (pos[1] && customFiles(a)[pos[1]]) || snippet(a).source
      line = source.split('\n')[Number(pos[2]) - 1]
    }
    const hint = /module|find file/i.test(text)
      ? 'Check the virtual module path and include the referenced .rt files.'
      : /overflow|underflow/i.test(text)
        ? 'Inspect the operand bounds and rounding policy before narrowing a value.'
        : /signer|signature/i.test(text)
          ? 'Check the declared accounts and the signer flags on the instruction.'
          : /custom program error/i.test(text)
            ? 'Match the program error number with the build’s IDL and logs.'
            : 'Start with the first diagnostic. Check delimiters, argument types and the surrounding declaration.'
    return {
      diagnostic: text.slice(0, 4096),
      line: pos ? Number(pos[2]) : undefined,
      column: pos ? Number(pos[3]) : undefined,
      sourceLine: line,
      hint,
    }
  },
)
tool(
  'get_rattle_node_report',
  'Read the upstream public discovery report. Sends no local code or user parameters.',
  {},
  [],
  async () => {
    const r = await fetch('https://www.rattlesolana.xyz/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        id: 1,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { name: 'get_rattle_node_report', arguments: {} },
      }),
      signal: AbortSignal.timeout(15000),
    })
    if (!r.ok) throw Error('Report unavailable: HTTP ' + r.status)
    const res = await r.json()
    if (res.error || !res.result) throw Error('No upstream report available')
    return { source: 'Rattle Solana MCP', available: !res.result.isError, report: res.result.content }
  },
)
tool('search_docs', 'Look up local documentation.', { query: str }, [], (a) =>
  Object.entries(topics).filter((v) =>
    v
      .join(' ')
      .toLowerCase()
      .includes(String(a.query || '').toLowerCase()),
  ),
)
tool('read_doc', 'Read a topic or list available topics.', { key: str }, [], (a) =>
  a.key ? (topics[String(a.key)] ?? 'No such topic') : Object.keys(topics),
)
tool('search_explore', 'Find compiled examples and checked models.', { query: str }, [], (a) =>
  [...Object.keys(index.examples), ...rules.map((r: Args) => r.key + ' · ' + r.title)].filter((s) =>
    s.toLowerCase().includes(String(a.query || '').toLowerCase()),
  ),
)
tool('get_example', 'Return a bundled source, or list example names.', { name: str }, [], (a) =>
  a.name ? snippet(a) : Object.keys(index.examples),
)
tool(
  'compile_rattle',
  'Compile a Rattle file with the bundled Wasm compiler.',
  {
    ...program,
    compiler: compilerChoice,
    assembly: bool,
    binary: bool,
    include_binary: bool,
    include_assembly: bool,
  },
  [],
  (a) => {
    const p = compile(a)
    return {
      file: p.name,
      sourceHash: sha(p.source),
      ...info(p.so),
      instructions: p.instructions,
      ...(a.binary || a.include_binary ? { elf: Buffer.from(p.so).toString('base64') } : {}),
      ...(a.assembly || a.include_assembly ? { assembly: p.asm } : {}),
      proof: 'No formal proof follows from compilation.',
    }
  },
)
tool(
  'generate_client',
  'Generate a Rattler TypeScript client and interface from Rattle source.',
  { name: str, source: str, address },
  [],
  async (a) => {
    const p = snippet(a)
    const bytes = await file('public/engine/interfaces.wasm')
    return makeInterfaces(bytes, p.name, p.source, index.lib, String(a.address ?? ''))
  },
)
tool(
  'compare_programs',
  'Find the first byte difference between two Rattle builds. Exact comparison, not equivalence.',
  { left: str, right: str },
  ['left', 'right'],
  (a) => {
    const l = compile({ source: a.left }).so,
      r = compile({ source: a.right }).so
    return {
      left: info(l),
      right: info(r),
      identical: Buffer.from(l).equals(r),
      firstDifference:
        l.length === r.length && sha(l) === sha(r)
          ? null
          : l.findIndex((v, i) => r[i] !== v) === -1
            ? l.length
            : l.findIndex((v, i) => r[i] !== v),
    }
  },
)
tool(
  'inspect_proofs',
  'Read a stored source, its evidence, or the list of claims.',
  { key: str },
  [],
  (a) => (a.key ? findProof(a) : rules.map((r: Args) => ({ key: r.key, claim: r.statement }))),
)
for (const [name, task] of Object.entries({
  prove_lean: 'lean',
  check_antt: 'antt',
  translate_proof: 'translate',
  compile_lean: 'compile',
})) {
  tool(
    name,
    'Use a bundled proof key. Without rerun, return the original recorded result. Native reruns require configured local tools.',
    { key: str, rerun: bool },
    ['key'],
    async (a) => {
      const claim = findProof(a)
      const r = task === 'translate' ? claim.bridge : task === 'antt' ? claim.antt : claim.lean
      if (!r || r.task !== task) throw Error('This job is unavailable for that file')
      const ext = task === 'antt' ? 'antt' : 'lean'
      const source = 'proofs/' + (task === 'compile' ? 'programs/' : '') + claim.key + '.' + ext
      const bytes = await file(source)
      if (sha(bytes) !== r.sourceHash)
        throw Error('Source changed since the recorded result. Rebuild the registry.')
      if (a.rerun !== true) return { recorded: true, ...r }
      const { stdout } = await promisify(execFile)(
        fileURLToPath(new URL('scripts/mki', root)),
        [task, source, claim.symbol],
        { cwd: fileURLToPath(root), encoding: 'utf8', timeout: 330000, maxBuffer: 4 * 1024 * 1024 },
      )
      return { recorded: false, ...JSON.parse(stdout) }
    },
  )
}
const rpc = async (a: Args, method: string, params: unknown[] = []): Promise<any> => {
  const host =
    a.cluster === 'mainnet' ? 'https://api.mainnet-beta.solana.com' : 'https://api.devnet.solana.com'
  const res = await fetch(host, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ method, params, jsonrpc: '2.0', id: 1 }),
  })
  if (!res.ok) throw Error('Public RPC returned ' + res.status)
  const data = await res.json()
  if (data.error) throw Error(data.error.message || 'RPC error')
  return data.result
}
tool(
  'get_cluster_status',
  'Read slot, epoch, version and sample throughput.',
  { cluster },
  [],
  async (a) => {
    const [epochInfo, version, samples] = await Promise.all([
      rpc(a, 'getEpochInfo'),
      rpc(a, 'getVersion'),
      rpc(a, 'getRecentPerformanceSamples', [1]),
    ])
    return { epochInfo, version, samples }
  },
)
tool(
  'get_validator',
  'Find vote or identity address, stake and commission.',
  { cluster, address },
  ['address'],
  async (a) => {
    const nodes = await rpc(a, 'getVoteAccounts')
    return (
      [...nodes.current, ...nodes.delinquent].find(
        (n) => n.votePubkey === a.address || n.nodePubkey === a.address,
      ) ?? 'No result'
    )
  },
)
tool('get_client_mix', 'Count public peer versions.', { cluster }, [], async (a) => {
  const peers = await rpc(a, 'getClusterNodes')
  const counts: Record<string, number> = Object.create(null)
  for (const p of peers) {
    const v = p.version || 'unknown'
    counts[v] = (counts[v] ?? 0) + 1
  }
  return counts
})
tool('get_recent_blocks', 'Read recent confirmed slot numbers.', { cluster }, [], async (a) => {
  const slot = await rpc(a, 'getSlot', [{ commitment: 'confirmed' }])
  return rpc(a, 'getBlocks', [Math.max(0, slot - 16), slot, { commitment: 'confirmed' }])
})
tool(
  'get_program_activity',
  'Read up to 12 recent transaction signatures.',
  { cluster, address },
  ['address'],
  (a) => rpc(a, 'getSignaturesForAddress', [a.address, { limit: 12 }]),
)
async function deployed(a: Args) {
  const { PublicKey } = await import('@solana/web3.js')
  const id = new PublicKey(String(a.address))
  const loader = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111')
  const [pd] = PublicKey.findProgramAddressSync([id.toBuffer()], loader)
  const read = await rpc(a, 'getMultipleAccounts', [
    [id.toBase58(), pd.toBase58()],
    { encoding: 'base64', commitment: 'confirmed' },
  ])
  const [acc, data] = read.value
  if (!acc?.executable || acc.owner !== loader.toBase58() || data?.owner !== acc.owner)
    throw Error('Expected upgradeable Solana program')
  const header = Buffer.from(acc.data[0], 'base64'),
    body = Buffer.from(data.data[0], 'base64')
  if (
    header.length !== 36 ||
    header.readUInt32LE(0) !== 2 ||
    !header.subarray(4).equals(pd.toBuffer()) ||
    body.length < 45 ||
    body.readUInt32LE(0) !== 3 ||
    body[12] > 1
  )
    throw Error('Invalid ProgramData')
  const raw = body.subarray(45)
  return {
    slot: read.context.slot,
    programData: pd.toBase58(),
    authority: body[12] === 1 ? new PublicKey(body.subarray(13, 45)).toBase58() : null,
    upgradeSlot: body.readBigUInt64LE(4).toString(),
    raw,
  }
}
tool(
  'inspect_program',
  'Read loader, upgrade authority and deployed digest.',
  { cluster, address },
  ['address'],
  async (a) => {
    const { raw, ...facts } = await deployed(a)
    return { ...facts, ...info(raw) }
  },
)
tool(
  'verify_program',
  'Compare source build to the deployed executable and report padding.',
  { cluster, address, ...program, compiler: compilerChoice },
  ['address'],
  async (a) => {
    if (!a.source && !a.name && !a.root) throw Error('Specify the source, a name or a virtual root')
    const p = compile(a),
      { raw, ...facts } = await deployed(a)
    const comparison = compare(p.so, raw)
    let legacy
    if (!comparison.match && a.compiler === undefined) {
      try {
        const r = compile({ ...a, compiler: '0.1.0' })
        legacy = { version: '0.1.0', ...info(r.so), ...compare(r.so, raw) }
      } catch {
        /* Older compiler may not support the newer dialect. */
      }
    }
    return {
      ...facts,
      compiled: info(p.so),
      deployedWithPadding: info(raw),
      ...comparison,
      legacy,
      matchedCompiler: comparison.match ? (a.compiler ?? '0.4.0') : legacy?.match ? '0.1.0' : null,
    }
  },
)
type Rpc = {
  id?: number | string | null
  method: string
  params?: { name?: string; arguments?: Args; protocolVersion?: string }
}
const unit = { type: 'string', pattern: '^(0|[1-9][0-9]{0,19})$' }
const swapSchema = {
  pool: address,
  side: { type: 'string', enum: ['AtoB', 'BtoA'] },
  amount: unit,
  tolerance: unit,
}
const transactionSchema = { ...swapSchema, mode: { type: 'string', enum: ['in', 'out'] } }
tool(
  'transaction_discover',
  'Find Meteora devnet pools in either orientation for a pair of mint addresses.',
  { from: address, to: address },
  ['from', 'to'],
  async (a) => (await import('../src/transactions.ts')).discover(String(a.from), String(a.to)),
)
tool(
  'transaction_quote',
  'Read devnet exact-input or exact-output pricing in base units, without signing.',
  transactionSchema,
  Object.keys(transactionSchema),
  async (a) => {
    const { devnetQuote } = await import('../src/transactions.ts')
    const { route } = await devnetQuote(a as import('../src/transactions.ts').Order14)
    const { instruction, ...economics } = route
    return economics
  },
)
const previewSchema = {
  ...transactionSchema,
  program: address,
  trader: address,
  policy: {
    type: 'object',
    properties: {
      pools: { type: 'array', items: address, minItems: 1, maxItems: 4 },
      mints: { type: 'array', items: address, minItems: 2, maxItems: 32 },
      perTrade: unit,
      daily: unit,
      maxSlippageBps: unit,
      reserve: unit,
    },
    required: ['pools', 'mints', 'perTrade', 'daily', 'maxSlippageBps', 'reserve'],
    additionalProperties: false,
  },
}
const pilotSchema = {
  cluster: { type: 'string', enum: ['mainnet', 'devnet'] },
  pool: address,
  amount: unit,
  tolerance: unit,
  mode: { type: 'string', enum: ['in', 'out'] },
}
tool(
  'pilot_quote',
  'Read a pinned SOL/USDC pilot quote. Mainnet is read-only.',
  pilotSchema,
  Object.keys(pilotSchema),
  async (a) => {
    const { pilotQuote } = await import('../src/pilot-sdk.ts')
    const { instruction, ...route } = (await pilotQuote(a as import('../src/pilot-sdk.ts').Order)).route
    return route
  },
)
tool(
  'pilot_preview',
  'Simulate only. Read an existing devnet wallet policy and check the exact debit before human review.',
  { ...pilotSchema, trader: address },
  [...Object.keys(pilotSchema), 'trader'],
  async (a) => {
    const { trader, ...order } = a
    const { previewPilot } = await import('../src/pilot-sdk.ts')
    return previewPilot(order as import('../src/pilot-sdk.ts').Order, String(trader))
  },
)
tool(
  'pilot_receipt',
  'Verify a confirmed pilot receipt, signature and token balance deltas.',
  { signature: { type: 'string', pattern: '^[1-9A-HJ-NP-Za-km-z]{64,88}$' } },
  ['signature'],
  async (a) => (await import('../src/pilot-records.ts')).inspectPilot(String(a.signature)),
)
tool(
  'transaction_simulate',
  'Check a reviewed devnet guard and the UTC budget. Simulate using public keys and the exported policy. Cannot sign or submit.',
  previewSchema,
  Object.keys(previewSchema),
  async (a) => {
    const { trader, program, policy, ...order } = a
    const p = policy as import('../src/transactions.ts').Policy
    const keys = previewSchema.policy.required
    if (
      !p ||
      !Array.isArray(p.pools) ||
      !Array.isArray(p.mints) ||
      p.pools.length < 1 ||
      p.pools.length > 4 ||
      p.mints.length < 2 ||
      p.mints.length > 32 ||
      Object.keys(p).some((k) => !keys.includes(k)) ||
      [...p.pools, ...p.mints].some((k) => typeof k !== 'string' || !new RegExp(address.pattern).test(k)) ||
      [p.perTrade, p.daily, p.maxSlippageBps, p.reserve].some(
        (n) => typeof n !== 'string' || !new RegExp(unit.pattern).test(n),
      )
    )
      throw Error('Use the exported transaction policy.')
    const { simulateSwap } = await import('../src/transaction-sdk.ts')
    return simulateSwap(
      { program: String(program), policy: p, order: order as import('../src/transactions.ts').Order14 },
      String(trader),
    )
  },
)
tool(
  'transaction_inspect',
  'Check a signed devnet transaction, deployed guard, status and token deltas.',
  { signature: { type: 'string', pattern: '^[1-9A-HJ-NP-Za-km-z]{64,88}$' } },
  ['signature'],
  async (a) => (await import('../src/transaction-sdk.ts')).inspectSwap(String(a.signature)),
)
tool(
  'execution_quote',
  'Read a confirmed Meteora exact-input quote. Raw input units and integer bps. No wallet.',
  swapSchema,
  Object.keys(swapSchema),
  async (a) => {
    const { capture, quote } = await import('../src/market.mjs')
    const request = a as import('../src/execution.ts').Request13
    return quote(request, (await capture(request)).snapshot)
  },
)
tool(
  'execution_rehearse',
  'Check a Meteora swap and five boundary cases in local LiteSVM. Returns unsigned evidence. Never broadcasts.',
  swapSchema,
  Object.keys(swapSchema),
  async (a) => {
    const { execute } = await import('../lab/execution.mjs')
    return (await execute(a)).report
  },
)
const orderSchema = { quote: unit, cap: unit, tolerance: unit, received: unit }
tool(
  'genesis_policy',
  'Generate the settlement instruction source, arithmetic model and witness.',
  orderSchema,
  Object.keys(orderSchema),
  async (a) => {
    const { generateSettlement } = await import('../src/genesis.ts')
    return generateSettlement(a as import('../src/genesis.ts').Order)
  },
)
tool(
  'genesis_verify',
  'Check a generated policy with native Lean, AnTT and LiteSVM. No signing.',
  orderSchema,
  Object.keys(orderSchema),
  async (a) => {
    const { genesis } = await import('../lab/genesis.mjs')
    return (await genesis(a)).report
  },
)
tool(
  'genesis_inspect',
  'Inspect current Solana program bytes and registry commitments.',
  { address, cluster },
  ['address'],
  async (a) => {
    const { inspectProgram } = await import('../src/chain.ts')
    return inspectProgram(String(a.address), (a.cluster ?? 'devnet') as 'devnet' | 'mainnet')
  },
)
function validate(name: string, args: Args) {
  const schema = specifications.find((s) => s.name === name)!.inputSchema
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('Expected an object')
  for (const k of schema.required) if (!(k in args)) throw Error('Missing ' + k)
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(schema.properties, key)) throw Error('Unknown parameter ' + key)
    const rule = schema.properties[key] as {
      type: string
      pattern?: string
      maxLength?: number
      enum?: string[]
    }
    if (typeof value !== rule.type) throw Error('Wrong type for ' + key)
    if (
      typeof value === 'string' &&
      ((rule.pattern && !new RegExp(rule.pattern).test(value)) ||
        (rule.enum && !rule.enum.includes(value)) ||
        value.length > (rule.maxLength ?? 131072))
    )
      throw Error('Invalid ' + key)
  }
}
async function dispatch(q: Rpc) {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: q.id, result })
  const error = (code: number, message: string) => ({
    jsonrpc: '2.0',
    id: q.id ?? null,
    error: { code, message },
  })
  if (!q || typeof q.method !== 'string')
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }
  if (q.id === undefined) return null
  if (q.method === 'initialize') {
    const asked = q.params?.protocolVersion || ''
    return reply({
      protocolVersion: ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(asked)
        ? asked
        : '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'mki-antt', version: '1.5.0' },
    })
  }
  if (q.method === 'ping') return reply({})
  if (q.method === 'tools/list') return reply({ tools: specifications })
  if (q.method !== 'tools/call') return error(-32601, 'Method not found')
  const name = String(q.params?.name || ''),
    run = handlers.get(name)
  if (!run) return error(-32602, 'Unknown tool')
  try {
    const args = q.params?.arguments ?? {}
    validate(name, args)
    const result = await run(args)
    return reply({ content: [{ type: 'text', text: JSON.stringify(result) }] })
  } catch (e) {
    return reply({
      isError: true,
      content: [{ type: 'text', text: e instanceof Error ? e.message : 'Tool failed' }],
    })
  }
}
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  try {
    if (line.length > 1600000) throw Error('Maximum line size')
    const res = await dispatch(JSON.parse(line))
    if (res) process.stdout.write(JSON.stringify(res) + '\n')
  } catch {
    process.stdout.write(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Malformed request' } }) +
        '\n',
    )
  }
}
