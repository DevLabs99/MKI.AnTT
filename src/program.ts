export type Files = { lib: Record<string, string>; examples: Record<string, string> }
export type Build = {
  manifest?: { root: string; files: Record<string, string>; compilerHash: string; inputHash: string }
  so: Uint8Array
  asm: string
  ms: number
  hash: string
  count: number
  version: string
  name: string
}
declare const MKI_WORKER: string | undefined
export async function compile(
  name: string,
  source: string,
  lib: Files['lib'],
  version = '0.4.0',
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  if (!source.trim() || source.length > 131072)
    throw Error('Enter 1 to 131,072 characters of Rattle source.')
  const job =
    typeof MKI_WORKER === 'string'
      ? new Worker(MKI_WORKER)
      : new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  return new Promise<Build>((resolve, reject) => {
    const close = () => {
      signal?.removeEventListener('abort', cancel)
      job.terminate()
      clearTimeout(timeout)
    }
    const cancel = () => {
      close()
      reject(signal?.reason ?? Error('Build stopped.'))
    }
    signal?.addEventListener('abort', cancel, { once: true })
    const timeout = setTimeout(() => {
      close()
      reject(Error('Build exceeded 30 s'))
    }, 30000)
    job.onmessage = ({ data: r }) => {
      close()
      if (r.error) reject(Error(r.error))
      else resolve(r.result)
    }
    job.onerror = (e) => {
      close()
      reject(Error(e.message || 'Compiler failed to start'))
    }
    job.postMessage({ version, name, source, lib })
  })
}
export function save(name: string, data: string | Uint8Array) {
  const file = new Blob([typeof data === 'string' ? data : new Uint8Array(data)], {
    type: 'application/octet-stream',
  })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
export function read(id: string, initial = '') {
  try {
    return localStorage.getItem(id) ?? initial
  } catch {
    return initial
  }
}
export function write(id: string, data: string) {
  try {
    localStorage.setItem(id, data)
    return true
  } catch {
    return false
  }
}
export const stash = (file: string) => 'mki.source.' + file
export const pad = (n: number) => n.toString(16).padStart(2, '0')
export function hexdump(so: Uint8Array) {
  let rows = []
  for (let i = 0; i < so.length; i += 16)
    rows.push(i.toString(16).padStart(6, '0') + '  ' + Array.from(so.slice(i, i + 16), pad).join(' '))
  return rows.join('\n')
}
export function delta(a: Uint8Array, b: Uint8Array) {
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return i === a.length && a.length === b.length
    ? 'Exact match · ' + i + ' bytes'
    : 'First difference at byte ' + i + ' · ' + a.length + ' versus ' + b.length + ' bytes'
}
