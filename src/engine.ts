import { loadCompiler } from './vendor/rattlec.js'
import type { Build } from './program'

export type BuildInput = { name: string; source: string; version: string; lib: Record<string, string> }
export const compilerPath = (version: string) => {
  if (version === '0.4.0') return 'rattlec.wasm'
  if (version === '0.1.0') return 'rattle_svm-0.1.0.wasm'
  throw Error('Unsupported compiler version.')
}
export async function digest(data: string | ArrayBuffer | Uint8Array) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (x) => x.toString(16).padStart(2, '0')).join('')
}
export async function inputDigest(
  root: string,
  version: string,
  compilerHash: string,
  hashes: Record<string, string>,
) {
  const files = Object.fromEntries(
    Object.keys(hashes)
      .sort()
      .map((k) => [k, hashes[k]]),
  )
  return digest(JSON.stringify({ root, version, compilerHash, files }))
}
// Each call creates a fresh WASM instance. The CLI and browser use exactly the
// same input ordering for the manifest and hash the compiler bytes they load.
export async function compileBytes(
  { name, source, lib, version }: BuildInput,
  wasm: ArrayBuffer,
): Promise<Build> {
  compilerPath(version)
  if (!source.trim() || source.length > 131072)
    throw Error('Enter 1 to 131,072 characters of Rattle source.')
  const compilerHash = await digest(wasm)
  const engine = await loadCompiler(wasm)
  const start = performance.now()
  const root = 'examples/' + name
  const inputs = { ...lib, [root]: source }
  const r = engine.compileFiles(root, inputs)
  if (!r.ok || !r.so?.length) throw Error(r.error || 'The compiler returned no program.')
  const ms = performance.now() - start
  const files = Object.fromEntries(
    await Promise.all(
      Object.keys(inputs)
        .sort()
        .map(async (k) => [k, await digest(inputs[k])] as const),
    ),
  )
  const inputHash = await inputDigest(root, version, compilerHash, files)
  return {
    so: r.so,
    asm: r.asm ?? '',
    ms,
    hash: await digest(r.so),
    count: r.instructions ?? 0,
    version,
    name,
    manifest: { root, compilerHash, files, inputHash },
  }
}
