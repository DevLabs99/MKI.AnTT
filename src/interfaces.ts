// Isolate generated code from execution. Output is plain data or a user download.
export type InterfaceResult = {
  idl: Record<string, unknown>
  typescript: string | null
  anchor: Record<string, unknown> | null
  clientError: string | null
  anchorError: string | null
}
type ClientABI = {
  memory: WebAssembly.Memory
  reserve_input: (n: number) => number
  make_client: () => number
  output_size: () => number
}
export async function makeInterfaces(
  bytes: ArrayBuffer | Uint8Array,
  filename: string,
  source: string,
  lib: Record<string, string>,
  address = '',
): Promise<InterfaceResult> {
  const name = filename.replace(/\.rt$/, '').replace(/[^A-Za-z0-9_]/g, '_')
  const input = new TextEncoder().encode(JSON.stringify({ name, filename, source, lib, address }))
  const { instance } = await WebAssembly.instantiate(new Uint8Array(bytes), {})
  const w = instance.exports as unknown as ClientABI
  const offset = w.reserve_input(input.length)
  if (!offset) throw new Error('Project exceeds the 1 MiB IDL limit')
  new Uint8Array(w.memory.buffer, offset, input.length).set(input)
  const data = w.make_client()
  const result = JSON.parse(
    new TextDecoder().decode(new Uint8Array(w.memory.buffer, data, w.output_size())),
  )
  if (result.error) throw Error(result.error)
  return result
}
