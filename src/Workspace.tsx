import { ReleasePanel } from './Release'
import { useEffect, useRef, useState, lazy, Suspense } from 'react'
import {
  archive,
  githubProject,
  makeProject,
  openArchive,
  projectStore,
  sources,
  starter,
  textOf,
  validatePath,
  type Project,
} from './workspace.ts'
import { compile, save, hexdump, type Build, type Files } from './program'
import Lab from './Lab'
import InterfacesPanel from './InterfacesPanel'
const Devnet = lazy(() => import('./Devnet'))
const modes = ['Test & prove', 'Assembly', 'Hex', 'IDL & client', 'Deploy', 'Check release']
export default function Workspace({ data }: { data: Files }) {
  const [p, commit] = useState<Project>(starter)
  const [active, focus] = useState(p.entry)
  const [query, search] = useState(''),
    [path, enter] = useState('')
  const [url, paste] = useState(''),
    [ref, revision] = useState('')
  const [status, tell] = useState('Restoring draft…'),
    [error, warn] = useState(''),
    [busy, wait] = useState(false)
  const [result, show] = useState<Build>(),
    [saved, flag] = useState(''),
    [tab, view] = useState(0)
  const [loaded, ready] = useState(false)
  const task = useRef(0),
    fetching = useRef<AbortController | undefined>(undefined)
  const current = textOf(p.files[active]),
    keys = Object.keys(p.files).sort()
  const choices = keys.filter((k) => k.endsWith('.rt'))
  function set(next: Project) {
    flag('Saving…')
    commit(next)
  }
  function clear() {
    task.current++
    show(undefined)
    wait(false)
    warn('')
  }
  function reset(next: Project) {
    clear()
    search('')
    set(next)
    focus(next.entry)
    tell('')
    view(0)
  }
  useEffect(() => {
    let closed = false
    projectStore()
      .then((q) => {
        if (!closed && q) {
          set(q)
          focus(q.entry)
        }
      })
      .catch(() => {
        if (!closed) flag('Draft unavailable · export a ZIP')
      })
      .finally(() => {
        if (!closed) {
          ready(true)
          tell('')
        }
      })
    return () => {
      closed = true
      task.current++
      fetching.current?.abort()
    }
  }, [])
  useEffect(() => {
    if (!loaded) return
    let live = true
    projectStore(p)
      .then(() => {
        if (live) flag('Saved in this browser')
      })
      .catch(() => {
        if (live) flag('Storage full · export a ZIP')
      })
    return () => {
      live = false
    }
  }, [p, loaded])
  function update(text: string) {
    clear()
    set({ ...p, files: { ...p.files, [active]: new TextEncoder().encode(text) } })
  }
  function change(which: 'new' | 'rename' | 'remove') {
    try {
      const next = { ...p.files }
      let name = path.trim(),
        entry = p.entry
      if (which === 'remove') {
        if (active === entry) throw Error('Pick another entry point first.')
        if (!confirm('Remove ' + active + ' from this project?')) return
        delete next[active]
        name = entry
      } else {
        validatePath(name)
        if (Object.hasOwn(next, name)) throw Error('File already exists.')
        if (which === 'new') next[name] = new Uint8Array()
        else {
          if (active === entry && !name.endsWith('.rt')) throw Error('The entry point must be a .rt file.')
          if (active === entry) entry = name
          next[name] = next[active]
          delete next[active]
        }
      }
      makeProject(p.title, next)
      clear()
      set({ ...p, entry, files: next })
      search('')
      focus(name)
      enter('')
    } catch (e) {
      warn(String(e))
    }
  }
  async function build() {
    if (busy || status) return
    clear()
    wait(true)
    const id = task.current
    try {
      const lib = sources(p, data.lib)
      const r = await compile(p.entry, lib['examples/' + p.entry], lib)
      if (id === task.current) {
        show(r)
        view(0)
      }
    } catch (e) {
      if (id === task.current) warn(String(e))
    } finally {
      if (id === task.current) wait(false)
    }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        build()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  async function load(kind: 'zip' | 'git' | 'new', file?: File) {
    if ((kind === 'zip' && !file) || status) return
    if (!confirm('Replace the active workspace? Export a ZIP first to keep your edits.')) return
    const job = new AbortController()
    fetching.current = job
    warn('')
    tell('Reading files…')
    try {
      if (file && file.size > 25165824) throw Error('Maximum compressed size is 24 MiB.')
      const next =
        kind === 'zip'
          ? openArchive(file!.name, new Uint8Array(await file!.arrayBuffer()))
          : kind === 'new'
            ? starter()
            : await githubProject(
                url,
                ref,
                (i, n) => {
                  if (!job.signal.aborted) tell('Checking files · ' + i + ' / ' + n)
                },
                job.signal,
              )
      if (!job.signal.aborted) reset(next)
    } catch (e) {
      if (!job.signal.aborted) warn(String(e))
    } finally {
      if (fetching.current === job) {
        job.abort()
        fetching.current = undefined
        tell('')
      }
    }
  }
  return (
    <div className="workspace">
      <div className="row bar">
        <b>{p.title}</b>
        <small>
          {keys.length} files · {saved}
        </small>
        <button disabled={!!status} onClick={() => load('new')}>
          New starter
        </button>
        <button
          disabled={!!status}
          onClick={() => save(p.title.replace(/[^\w.-]/g, '-') + '.zip', archive(p))}
        >
          Export ZIP ↓
        </button>
        <button className="action" disabled={!!status || busy} onClick={build}>
          {busy ? 'Building…' : 'Build project'}
        </button>
      </div>
      <details className="labImport">
        <summary>Import repository or ZIP</summary>
        <p>
          Fetch an entire public GitHub snapshot at a pinned commit. For a private project, open a ZIP here.
          Imports stay in this browser. Limit 1,200 files, 8 MiB each, 24 MiB total. No submodules or
          symlinks.
        </p>
        <div className="row">
          <input
            type="url"
            aria-label="Repository URL"
            value={url}
            placeholder="https://github.com/owner/repository"
            onChange={(e) => paste(e.target.value)}
          />
          <input
            aria-label="Revision"
            value={ref}
            placeholder="Branch, tag or SHA (HEAD)"
            onChange={(e) => revision(e.target.value)}
          />
          <button disabled={!url.trim() || !!status} onClick={() => load('git')}>
            Import repository
          </button>
        </div>
        <input
          aria-label="Repository ZIP"
          type="file"
          accept=".zip"
          disabled={!!status}
          onChange={(e) => {
            load('zip', e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </details>
      {p.revision && <code>Base commit · {p.revision}</code>}
      {status && (
        <div role="status">
          {status} {fetching.current && <button onClick={() => fetching.current?.abort()}>Cancel</button>}
        </div>
      )}
      {error && <pre role="alert">{error}</pre>}
      <div className="workGrid">
        <section className="panel tree">
          <div className="label">
            Files <span>{choices.length} .rt</span>
          </div>
          <input
            aria-label="Find file"
            value={query}
            placeholder="Filter files"
            onChange={(e) => search(e.target.value)}
          />
          <div className="paths">
            {keys
              .filter((k) => k.toLowerCase().includes(query.toLowerCase()))
              .map((k) => (
                <button key={k} aria-pressed={active === k} title={k} onClick={() => focus(k)}>
                  {k === p.entry ? '◆ ' : ''}
                  {k}
                </button>
              ))}
          </div>
          <input
            aria-label="New path"
            value={path}
            placeholder="src/file.rt"
            onChange={(e) => enter(e.target.value)}
          />
          <div className="row">
            <button disabled={!path || !!status} onClick={() => change('new')}>
              Add
            </button>
            <button disabled={!path || !!status} onClick={() => change('rename')}>
              Rename
            </button>
            <button disabled={!!status || active === p.entry} onClick={() => change('remove')}>
              Remove
            </button>
          </div>
        </section>
        <section className="panel workCode">
          <div className="label">
            {active}
            <span>{p.files[active].length} bytes</span>
          </div>
          <label>
            Entry point
            <select
              aria-label="Project entry point"
              value={p.entry}
              disabled={!!status}
              onChange={(e) => {
                clear()
                set({ ...p, entry: e.target.value })
                focus(e.target.value)
              }}
            >
              {choices.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          {current === null ? (
            <p>Binary or large file. Export preserves its original bytes.</p>
          ) : (
            <textarea
              spellCheck={false}
              className="source"
              key={active}
              disabled={!!status}
              aria-label="Project source"
              value={current}
              onChange={(e) => update(e.target.value)}
            />
          )}
        </section>
      </div>
      {result && (
        <section className="panel">
          <div className="row">
            <b>
              {result.so.length} bytes · {result.count} instructions
            </b>
            <button onClick={() => save(p.entry.split('/').pop()!.slice(0, -3) + '.so', result.so)}>
              Save .so ↓
            </button>
          </div>
          <code>SHA-256 · {result.hash}</code>
          <div className="row tabs">
            {modes.map((t, i) => (
              <button key={t} aria-pressed={i === tab} onClick={() => view(i)}>
                {t}
              </button>
            ))}
          </div>
          <div hidden={tab !== 0}>
            <Lab built={result} revision={p.revision} />
          </div>
          {tab === 5 ? (
            <ReleasePanel
              key={result.manifest?.inputHash}
              input={{
                name: p.entry,
                source: textOf(p.files[p.entry])!,
                lib: sources(p, data.lib),
                version: result.version,
              }}
              built={result}
            />
          ) : tab === 1 ? (
            <pre>{result.asm}</pre>
          ) : tab === 2 ? (
            <pre>{hexdump(result.so)}</pre>
          ) : tab === 3 ? (
            <InterfacesPanel source={textOf(p.files[p.entry])!} name={p.entry} lib={sources(p, data.lib)} />
          ) : tab === 4 ? (
            <Suspense fallback="Loading adapter…">
              <Devnet result={result} />
            </Suspense>
          ) : null}
        </section>
      )}
    </div>
  )
}
