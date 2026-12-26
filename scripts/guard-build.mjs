import { readFileSync as read } from 'node:fs'
import { buildGuard, preset } from '../src/guards.ts'
import { compileBytes } from '../src/engine.ts'
export async function compileGuard(plan = preset) {
  const asset = (name) => read(new URL('../public/engine/' + name, import.meta.url))
  const wasm = new Uint8Array(asset('rattlec.wasm')).buffer
  return buildGuard(plan, JSON.parse(asset('examples.json')).lib, (q) => compileBytes(q, wasm))
}
