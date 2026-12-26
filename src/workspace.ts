import { zipSync, unzipSync } from 'fflate'
export type Project = { title: string; revision?: string; entry: string; files: Record<string, Uint8Array> }
const enc = new TextEncoder()
const fileMax = 8 * 1024 * 1024,
  totalMax = 24 * 1024 * 1024,
  countMax = 1200
export function validatePath(path: string) {
  if (
    !path ||
    path.length > 350 ||
    /[\\:\x00-\x1f]/.test(path) ||
    path
      .split('/')
      .some((v) =>
        ['', '.', '..', '__proto__', 'constructor', 'prototype', '.git'].includes(v.toLowerCase()),
      )
  )
    throw Error('Invalid file path · ' + path.slice(0, 80))
  return path
}
export function makeProject(
  title: string,
  files: Project['files'],
  revision?: string,
  native = false,
): Project {
  const keys = Object.keys(files)
  if (keys.length > countMax) throw Error('Use a project of at most 1,200 files.')
  let size = 0
  for (const path of keys) {
    validatePath(path)
    size += files[path].length
    if (files[path].length > fileMax || size > totalMax)
      throw Error('Project exceeds 8 MiB per file or 24 MiB total.')
  }
  const paths = keys.filter((k) => k.endsWith('.rt')).sort((a, b) => a.length - b.length)
  const entry =
    paths.find((x) => /(^|\/)src\/lib\.rt$/.test(x)) ??
    paths.find((x) => /(^|\/)(lib|main|hello)\.rt$/.test(x)) ??
    paths[0] ??
    (native
      ? (keys.find((k) => k.endsWith('src/lib.rs')) ?? keys.find((k) => k.endsWith('.rs')))
      : undefined)
  if (!entry)
    throw Error(
      native
        ? 'Choose a repository or ZIP with .rs or .rt files.'
        : 'Choose a repository or ZIP containing .rt files.',
    )
  return { title, files, entry, revision }
}
export function starter() {
  return makeProject('two-files', {
    'src/lib.rt': enc.encode(
      '#![dialect(Rust)]\nuse sol::log;\nmod number;\n\n#[entrypoint]\nfn entrypoint(input: u64) -> u64 {\n    log("two modules linked");\n    number::zero()\n}\n',
    ),
    'src/number.rt': enc.encode('pub fn zero() -> u64 {\n    0\n}\n'),
    'README.md': enc.encode('Edit src/number.rt and compile the src/lib.rt entry point.\n'),
  })
}
export function openArchive(title: string, bytes: Uint8Array, native = false) {
  if (bytes.length > totalMax) throw Error('ZIP exceeds 24 MiB.')
  let total = 0
  const seen = new Set<string>()
  const entries = unzipSync(bytes, {
    filter(entry) {
      const k = entry.name
      if (k.endsWith('/')) return false
      validatePath(k)
      if (seen.has(k)) throw Error('Duplicate ZIP entry')
      seen.add(k)
      total += entry.originalSize
      if (seen.size > countMax || total > totalMax || entry.originalSize > fileMax)
        throw Error('ZIP too large. No files were imported.')
      return true
    },
  })
  return makeProject(title.replace(/\.zip$/i, ''), entries, undefined, native)
}
export const archive = (p: Project) => zipSync(p.files, { level: 3 })
export function textOf(bytes: Uint8Array) {
  if (bytes.length > 524288 || bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}
export function sources(p: Project, base: Record<string, string>) {
  const lib = { ...base }
  const root = 'examples/' + p.entry.slice(0, p.entry.lastIndexOf('/') + 1)
  for (const [k, v] of Object.entries(base)) if (k.startsWith('examples/')) lib[root + k.slice(9)] = v
  let size = 0
  for (const [k, v] of Object.entries(p.files)) {
    if (!k.endsWith('.rt')) continue
    size += v.length
    if (size > 4 * 1024 * 1024) throw Error('More than 4 MiB of Rattle files.')
    const text = textOf(v)
    if (text === null) throw Error('Rattle files must be UTF-8 and at most 512 KiB · ' + k)
    lib['examples/' + k] = text
  }
  return lib
}
export async function githubProject(
  link: string,
  ref: string,
  onProgress: (n: number, total: number) => void,
  signal: AbortSignal,
  native = false,
) {
  const url = new URL(link.trim())
  const id = url.pathname
    .replace(/^\//, '')
    .replace(/\/$/, '')
    .replace(/\.git$/, '')
  if (
    url.origin !== 'https://github.com' ||
    url.username ||
    url.password ||
    !/^[-\w.]+\/[-\w.]+$/.test(id) ||
    url.search ||
    url.hash
  )
    throw Error('Enter a repository root like https://github.com/owner/project')
  const branch = ref.trim() || 'HEAD'
  if (!/^[\w./-]{1,100}$/.test(branch) || branch.includes('..'))
    throw Error('Invalid branch, tag or commit.')
  async function get(url: string) {
    const r = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    })
    if (!r.ok) throw Error('GitHub ' + r.status + ' · Check public access or load your repository ZIP.')
    return r
  }
  const repo = 'https://api.github.com/repos/' + id
  const commit = await (await get(repo + '/commits/' + encodeURIComponent(branch))).json()
  const sha = String(commit.sha)
  if (!/^[0-9a-f]{40}$/.test(sha)) throw Error('Could not pin the revision.')
  const tree = await (await get(repo + '/git/trees/' + sha + '?recursive=1')).json()
  if (tree.truncated || !Array.isArray(tree.tree))
    throw Error('GitHub returned an incomplete listing. Try a ZIP.')
  type Row = { type: string; mode: string; path: string; size: number; sha: string }
  const rows: Row[] = tree.tree.filter((k: Row) => k.type !== 'tree')
  if (rows.some((r) => r.type !== 'blob' || r.mode === '120000'))
    throw Error('This snapshot includes submodules or symbolic links. Use a ZIP of the resolved files.')
  if (!rows.some((r) => r.path.endsWith('.rt') || (native && r.path.endsWith('.rs'))))
    throw Error(
      native ? 'No Rust or Rattle source in this revision.' : 'No Rattle source in this revision.',
    )
  if (
    rows.length > countMax ||
    rows.some((r) => !Number.isInteger(r.size) || r.size < 0 || r.size > fileMax) ||
    rows.reduce((n, r) => n + r.size, 0) > totalMax
  )
    throw Error('Repository exceeds 1,200 files, 8 MiB per file or 24 MiB total.')
  const files: Project['files'] = Object.create(null)
  for (const row of rows) validatePath(row.path)
  let i = 0,
    done = 0
  onProgress(0, rows.length)
  await Promise.all(
    Array.from({ length: Math.min(6, rows.length) }, async () => {
      while (i < rows.length) {
        const row = rows[i++]
        const file = row.path.split('/').map(encodeURIComponent).join('/')
        const rr = await get('https://raw.githubusercontent.com/' + id + '/' + sha + '/' + file)
        const bytes = new Uint8Array(await rr.arrayBuffer())
        if (bytes.length !== row.size) throw Error('File size mismatch · ' + row.path)
        const header = enc.encode('blob ' + bytes.length + '\0')
        const record = new Uint8Array(header.length + bytes.length)
        record.set(header)
        record.set(bytes, header.length)
        const blobId = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', record)), (x) =>
          x.toString(16).padStart(2, '0'),
        ).join('')
        if (blobId !== row.sha) throw Error('Git blob mismatch · ' + row.path)
        files[row.path] = bytes
        onProgress(++done, rows.length)
      }
    }),
  )
  return makeProject(id, files, sha, native)
}
export async function projectStore(project?: Project, key = 'workspace'): Promise<Project | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('mki-files', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('drafts')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction('drafts', project ? 'readwrite' : 'readonly'),
        s = t.objectStore('drafts')
      const op = project ? s.put(project, key) : s.get(key)
      t.oncomplete = () => resolve(project ?? op.result)
      t.onabort = () => reject(t.error)
    })
  } finally {
    db.close()
  }
}
