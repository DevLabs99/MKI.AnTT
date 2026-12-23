import { ReleasePanel } from './Release'
import { useState, useEffect, useRef, lazy, Suspense } from 'react'
import { compile, delta, save, hexdump, read, write, stash, type Build, type Files } from './program'
import { readGithub } from './ProgramShelf'
import Lab from './Lab'
import InterfacesPanel from './InterfacesPanel'
const Devnet = lazy(() => import('./Devnet'))
const tabs = ['Assembly', 'Hex', 'IDL & client', 'Deploy', 'Test & prove', 'Check release']
export default function Editor({ data, verify = false }: { data: Files; verify?: boolean }) {
  const files = Object.keys(data.examples)
  const preferred = read('mki.active', 'hello.rt')
  const [name, setName] = useState(
    files.includes(preferred) || read(stash(preferred)) ? preferred : 'hello.rt',
  )
  const [src, edit] = useState(() => read(stash(name), data.examples[name]))
  const [version, choose] = useState('0.4.0'),
    [tab, view] = useState(0)
  const [built, set] = useState<Build>(),
    [err, say] = useState(''),
    [mode, run] = useState(false),
    [url, paste] = useState('')
  const [candidate, upload] = useState<{ name: string; bytes: Uint8Array }>()
  const job = useRef(0)
  const base = name.replace(/\.rt$/, '')
  function update(text: string, file = name) {
    job.current++
    run(false)
    set(undefined)
    view(0)
    say('')
    if (file !== name) {
      setName(file)
      write('mki.active', file)
    }
    edit(text)
    if (!write(stash(file), text)) say('Storage is full. Save the source file before leaving.')
  }
  async function build() {
    if (mode) return
    const n = ++job.current
    say('')
    run(true)
    set(undefined)
    try {
      const result = await compile(name, src, data.lib, version)
      if (job.current === n) set(result)
    } catch (e) {
      if (job.current === n) say(String(e))
    } finally {
      if (job.current === n) run(false)
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        build()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  function load(file: string, text: string) {
    if (!/^[\w-]+\.rt$/.test(file))
      throw Error('Use a .rt filename with letters, digits, dashes or underscores.')
    const copy = 'import_' + file
    if (
      read(stash(copy)) &&
      read(stash(copy)) !== text &&
      !confirm('Replace the imported draft ' + copy + '?')
    )
      return
    update(text, copy)
  }
  async function github() {
    try {
      const f = await readGithub(url)
      load(f.name, f.source)
      paste('')
    } catch (e) {
      say(String(e))
    }
  }
  async function local(f?: File) {
    if (!f) return
    try {
      if (f.size > 131072) throw Error('Limit 128 KiB')
      load(f.name, await f.text())
    } catch (e) {
      say(String(e))
    }
  }
  return (
    <>
      <div className="row bar">
        <select
          aria-label="Rattle example"
          value={name}
          onChange={(e) => {
            const f = e.target.value
            update(read(stash(f), data.examples[f]), f)
          }}
        >
          {(!files.includes(name) ? [name, ...files] : files).map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
        <select
          value={version}
          aria-label="Compiler version"
          onChange={(e) => {
            choose(e.target.value)
            update(src)
            view(0)
          }}
        >
          <option value="0.4.0">rattlec 0.4.0</option>
          <option value="0.1.0">0.1.0 · legacy</option>
        </select>
        <button onClick={() => save(name, src)}>Save .rt ↓</button>
        <button
          disabled={data.examples[name] === undefined || src === data.examples[name]}
          onClick={() => {
            if (confirm('Restore the original example?')) update(data.examples[name])
          }}
        >
          Reset
        </button>
        <button className="action" onClick={build} disabled={mode}>
          {mode ? 'Building…' : 'Compile'} <span>⌘ ↵</span>
        </button>
      </div>
      <div className="halves">
        <section className="panel">
          <div className="label">
            {name} <span>{src.split('\n').length} lines</span>
          </div>
          <textarea
            aria-label="Rattle source"
            className="source"
            spellCheck={false}
            value={src}
            onChange={(e) => update(e.target.value)}
          />
          <details>
            <summary>Import .rt file or GitHub URL</summary>
            <input
              aria-label="Import Rattle file"
              type="file"
              accept=".rt"
              onChange={(e) => local(e.target.files?.[0])}
            />
            <div className="row">
              <input
                aria-label="GitHub .rt URL"
                type="url"
                value={url}
                placeholder="https://github.com/…/blob/…/name.rt"
                onChange={(e) => paste(e.target.value)}
              />
              <button disabled={!url} onClick={github}>
                Load source
              </button>
            </div>
          </details>
        </section>
        <section className="panel">
          <div className="label">
            Build output <span>{mode ? 'Running' : built ? 'sBPF v3' : err ? 'Error' : 'Ready'}</span>
          </div>
          {err && <pre role="alert">{err}</pre>}
          {!built && !err && (
            <p>
              {mode
                ? 'Compiling in a local worker…'
                : 'Choose an example or paste your source. Compile with Ctrl or ⌘ + Enter.'}
            </p>
          )}
          {built && (
            <>
              <div className="row">
                <b>{built.so.length} bytes</b>
                <span>{built.count} instructions</span>
                <span>{built.ms.toFixed(2)} ms</span>
                <button onClick={() => save(base + '.so', built.so)}>Save .so ↓</button>
              </div>
              <code>SHA-256 · {built.hash}</code>
              {verify && candidate && <p role="status">{delta(built.so, candidate.bytes)}</p>}
              <div className="row tabs">
                {tabs.map(
                  (t, i) =>
                    (i !== 2 || version === '0.4.0') && (
                      <button key={t} aria-pressed={i === tab} onClick={() => view(i)}>
                        {t}
                      </button>
                    ),
                )}
              </div>
              <div hidden={tab !== 4}>
                <Lab built={built} />
              </div>
              {tab >= 4 ? null : tab < 2 ? (
                <pre>{tab === 0 ? built.asm : hexdump(built.so)}</pre>
              ) : tab === 2 ? (
                <InterfacesPanel source={src} name={name} lib={data.lib} />
              ) : (
                <Suspense fallback="Loading wallet adapter…">
                  <Devnet key={built.hash} result={built} />
                </Suspense>
              )}
            </>
          )}
          {verify && (
            <div className="upload">
              <b>Compare a local executable</b>
              <input
                aria-label="Choose .so"
                type="file"
                accept=".so,.bin"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  upload(undefined)
                  if (!f) return
                  if (f.size > 8388608) {
                    say('Expected a file under 8 MiB')
                    return
                  }
                  upload({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })
                }}
              />
            </div>
          )}
        </section>
      </div>
      {built && tab === 5 && (
        <section className="panel">
          <ReleasePanel
            key={built.manifest?.inputHash}
            input={{ name, version, source: src, lib: data.lib }}
            built={built}
          />
        </section>
      )}
      <p className="note">
        A successful build confirms compilation only. Model proofs and deployed bytes have separate checks.
      </p>
    </>
  )
}
