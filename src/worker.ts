import { asset } from './asset'
import { loadCompiler } from './vendor/rattlec.js'
const engines = new Map<string, ReturnType<typeof loadCompiler>>()
async function build(version: string, name: string, source: string, lib: Record<string, string>) {
  if (!engines.has(version)) {
    const bytes = await fetch(
      asset('/engine/' + (version === '0.1.0' ? 'rattle_svm-0.1.0' : 'rattlec') + '.wasm'),
    )
    if (!bytes.ok) throw Error('Cannot read compiler')
    engines.set(version, loadCompiler(await bytes.arrayBuffer()))
  }
  const engine = await engines.get(version)!
  const start = performance.now()
  const file = 'examples/' + name
  const r = engine.compileFiles(file, { ...lib, [file]: source })
  if (!r.ok || !r.so) throw Error(r.error)
  const ms = performance.now() - start
  const sum = await crypto.subtle.digest('SHA-256', r.so)
  const hash = Array.from(new Uint8Array(sum), (n) => n.toString(16).padStart(2, '0')).join('')
  return { so: r.so, asm: r.asm, ms, hash, count: r.instructions, version, name }
}
self.onmessage = async ({ data: q }) => {
  try {
    const result = await build(q.version, q.name, q.source, q.lib)
    self.postMessage({ result })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
