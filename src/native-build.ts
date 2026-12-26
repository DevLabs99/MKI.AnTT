import { digest } from './engine.ts'
import { Buffer } from 'buffer'
import type { Build } from './program'
export const sourcePath = (path: string) =>
  /(?:^|\/)(?:Cargo\.toml|Cargo\.lock|Anchor\.toml|rust-toolchain(?:\.toml)?|[^/]+\.rs)$/.test(path)
export async function manifest(files: Record<string, Uint8Array>) {
  const paths = Object.keys(files).filter(sourcePath).sort()
  if (!paths.some((k) => k.endsWith('Cargo.toml')) || !paths.some((k) => k.endsWith('.rs')))
    throw Error('Include Cargo.toml and Rust source files.')
  const hashes: Record<string, string> = Object.create(null)
  for (const k of paths) hashes[k] = await digest(files[k])
  return { hashes, source: await digest(JSON.stringify(hashes)) }
}
export type NativeArtifact = {
  format: 'mki.sbf/1'
  source: string
  version: string
  hash: string
  elf: string
  name: string
  log: string
}
export async function nativeResult(files: Record<string, Uint8Array>, v: NativeArtifact): Promise<Build> {
  const m = await manifest(files)
  if (
    v?.format !== 'mki.sbf/1' ||
    m.source !== v.source ||
    typeof v.elf !== 'string' ||
    v.elf.length > 12000000 ||
    typeof v.version !== 'string' ||
    typeof v.name !== 'string'
  )
    throw Error('This build belongs to a different project revision.')
  const so = Buffer.from(v.elf, 'base64')
  if (
    so.length < 64 ||
    so.readUInt32BE(0) !== 0x7f454c46 ||
    so.readUInt16LE(18) !== 247 ||
    (await digest(so)) !== v.hash
  )
    throw Error('Invalid sBPF build or digest.')
  return {
    so: new Uint8Array(so),
    hash: v.hash,
    name: v.name,
    asm: '',
    version: v.version,
    count: 0,
    ms: 0,
  }
}
