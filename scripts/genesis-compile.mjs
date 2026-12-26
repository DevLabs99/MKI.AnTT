import { readFileSync } from 'node:fs'
import { buildSettlement, reference } from '../src/genesis.ts'
import { compileBytes } from '../src/engine.ts'
export const asset = (k) => readFileSync(new URL('../public/engine/' + k, import.meta.url))
export async function compileSettlement(p = reference) {
  const wasm = Uint8Array.from(asset('rattlec.wasm')).buffer
  return buildSettlement(p, JSON.parse(asset('examples.json')).lib, (q) => compileBytes(q, wasm))
}
