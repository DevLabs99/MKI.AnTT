import { useRef, useEffect, useState } from 'react'
import { asset } from './asset'
import { compile, save, type Build } from './program'
import {
  archive,
  openArchive,
  githubProject,
  makeProject,
  projectStore,
  starter,
  sources,
  textOf,
  validatePath,
  type Project,
} from './workspace.ts'
import templates from './templates.json'
import { manifest, nativeResult } from './native-build'
import Devnet from './Devnet'
import type { editor } from 'monaco-editor'
const bytes = (s: string) => new TextEncoder().encode(s)
const template = (id: keyof typeof templates) =>
  makeProject(
    id,
    Object.fromEntries(Object.entries(templates[id]).map(([k, v]) => [k, bytes(v)])),
    undefined,
    true,
  )
function Code({ value, path, onEdit }: { value: string; path: string; onEdit: (s: string) => void }) {
  const ref = useRef<HTMLDivElement>(null),
    edit = useRef(onEdit),
    [fallback, useText] = useState(location.protocol === 'file:')
  edit.current = onEdit
  useEffect(() => {
    if (fallback) return
    let active = true,
      instance: editor.IStandaloneCodeEditor | undefined
    async function init() {
      const [monaco, { default: WorkerConstructor }] = await Promise.all([
        import('monaco-editor/esm/vs/editor/editor.api.js'),
        import('monaco-editor/esm/vs/editor/editor.worker?worker'),
        import('monaco-editor/esm/vs/basic-languages/rust/rust.contribution.js'),
      ])
      if (!ref.current || !active) return
      Object.assign(globalThis, { MonacoEnvironment: { getWorker: () => new WorkerConstructor() } })
      instance = monaco.editor.create(ref.current, {
        value,
        language: /\.(rt|rs)$/.test(path) ? 'rust' : 'plaintext',
        theme: 'vs-dark',
        automaticLayout: true,
        wordWrap: 'on',
        minimap: { enabled: false },
        fontSize: 14,
        lineNumbersMinChars: 3,
        scrollBeyondLastLine: false,
        ariaLabel: 'Program source',
        tabSize: 4,
      })
      instance.onDidChangeModelContent(() => edit.current(instance!.getValue()))
    }
    init().catch(() => {
      if (active) useText(true)
    })
    return () => {
      active = false
      instance?.dispose()
    }
  }, [fallback, path])
  return fallback ? (
    <textarea
      aria-label="Program source"
      spellCheck={false}
      value={value}
      onChange={(e) => edit.current(e.target.value)}
    />
  ) : (
    <div ref={ref} style={{ height: 435, minWidth: 0 }} />
  )
}

export default function Studio() {
  const [p, set] = useState(() => template('anchor')),
    [file, open] = useState('src/lib.rs'),
    [revision, reload] = useState(0)
  const [task, busy] = useState(''),
    [msg, say] = useState(''),
    [built, show] = useState<Build>(),
    [url, link] = useState(''),
    [ref, branch] = useState(''),
    [ready, enable] = useState(false),
    [dirty, change] = useState(false),
    [path, type] = useState(''),
    [persist, storage] = useState('')
  const [token, setToken] = useState('')
  const gen = useRef(0)
  function load(project: Project) {
    set(project)
    open(project.entry)
    show(undefined)
    say('')
    change(false)
    reload((x) => x + 1)
    gen.current++
  }
  useEffect(() => {
    let active = true
    projectStore(undefined, 'genesis')
      .then((v) => {
        if (v && active) load(v)
      })
      .catch(() => storage('Session only'))
      .finally(() => {
        if (active) enable(true)
      })
    return () => {
      active = false
    }
  }, [])
  useEffect(() => {
    if (!ready) return
    storage('Saving…')
    const id = setTimeout(
      () =>
        projectStore(p, 'genesis')
          .then(() => storage('Saved locally'))
          .catch(() => storage('Session only · export a ZIP')),
      200,
    )
    return () => clearTimeout(id)
  }, [p, ready])
  const native = p.entry.endsWith('.rs')
  const content = textOf(p.files[file])
  function update(files: Project['files'], entry = p.entry) {
    set({ ...p, files, entry })
    show(undefined)
    say('')
    change(true)
    gen.current++
  }
  async function run(label: string, fn: () => Promise<void>) {
    busy(label)
    say('')
    show(undefined)
    try {
      await fn()
    } catch (e) {
      say(e instanceof Error ? e.message : String(e))
    } finally {
      busy('')
    }
  }
  const replace = () =>
    !dirty || confirm('Replace the current draft? Export a ZIP first to keep your edits.')
  const start = (id: 'rust' | 'anchor' | 'rattle') => {
    if (replace()) load(id === 'rattle' ? starter() : template(id))
  }
  async function build(input?: File, paired = false) {
    const current = gen.current
    let result: Build
    if (native) {
      const { source } = await manifest(p.files)
      if (input && input.size > 13000000) throw Error('Build file too large.')
      let artifact
      if (input) artifact = JSON.parse(await input.text())
      else if (paired) {
        if (!token.trim())
          throw Error('Pair your local runner first. Enter the code from npm run verified:serve.')
        const r = await fetch('http://127.0.0.1:41920/native', {
          method: 'POST',
          redirect: 'error',
          headers: { Authorization: 'Bearer ' + token.trim(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ source }),
          signal: AbortSignal.timeout(1250000),
        })
        if (!r.ok)
          throw Error(
            'Local build failed (' +
              r.status +
              '). Check the authorised checkout, source digest and local compiler.',
          )
        artifact = await r.json()
      } else {
        const id = Object.keys(p.files).some((k) => k.endsWith('Anchor.toml')) ? 'anchor' : 'rust'
        artifact = await (await fetch(asset('/builds/' + id + '.json'))).json()
        if (artifact.source !== source)
          throw Error('Custom project · use your local runner or import a fresh build for ' + source)
      }
      result = await nativeResult(p.files, artifact)
    } else {
      const base = await (await fetch(asset('/engine/examples.json'))).json()
      result = await compile(p.entry, textOf(p.files[p.entry]) ?? '', sources(p, base.lib))
    }
    if (current !== gen.current) throw Error('Project changed during build. Run it again.')
    show(result)
    say(
      native
        ? paired
          ? 'Local build completed twice.'
          : input
            ? 'Imported artifact matches source and ELF digests. Verify its origin before signing.'
            : 'Bundled example matches source and ELF digests.'
        : 'Compiled locally with Rattle.',
    )
  }
  if (!ready) return <p>Loading drafts…</p>
  return (
    <>
      <section className="gcard">
        <div className="gline">
          <h2>Program studio</h2>
          <span className="gchip">{persist}</span>
        </div>
        <fieldset disabled={!!task} className="gline grow">
          <button onClick={() => start('anchor')}>Anchor</button>
          <button onClick={() => start('rust')}>Rust</button>
          <button onClick={() => start('rattle')}>Rattle</button>
          <button
            onClick={() => {
              save('project.zip', archive(p))
              change(false)
            }}
          >
            Export ZIP
          </button>
          <label className="gfile">
            Import ZIP
            <input
              type="file"
              accept=".zip"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f && replace())
                  void run('Importing', async () => {
                    if (f.size > 25000000) throw Error('ZIP too large.')
                    load(openArchive(f.name, new Uint8Array(await f.arrayBuffer()), true))
                  })
                e.target.value = ''
              }}
            />
          </label>
        </fieldset>
        <details>
          <summary>Open a public GitHub repository</summary>
          <fieldset disabled={!!task} className="gline grow">
            <label>
              URL
              <input
                value={url}
                placeholder="https://github.com/owner/repo"
                onChange={(e) => link(e.target.value)}
              />
            </label>
            <label>
              Branch or SHA
              <input value={ref} onChange={(e) => branch(e.target.value)} />
            </label>
            <button
              onClick={() =>
                replace() &&
                run('Downloading', async () =>
                  load(
                    await githubProject(
                      url,
                      ref,
                      (n, m) => busy(n + ' / ' + m),
                      AbortSignal.timeout(90000),
                      true,
                    ),
                  ),
                )
              }
            >
              Open project
            </button>
          </fieldset>
        </details>
        <p>
          {p.title} · {p.revision && 'Imported from ' + p.revision + ' · '}Entry point · {p.entry}
        </p>
        <div className="gedit">
          <aside>
            {Object.keys(p.files).map((k) => (
              <button key={k} aria-pressed={file === k} onClick={() => open(k)}>
                {k}
              </button>
            ))}
          </aside>
          {content === null ? (
            <p>Binary or over 512 KiB. Preserved on export.</p>
          ) : (
            <Code
              key={revision + file}
              value={content}
              path={file}
              onEdit={(s) => update({ ...p.files, [file]: bytes(s) })}
            />
          )}
        </div>
        <fieldset disabled={!!task} className="gline grow">
          <input
            placeholder="src/module.rs"
            aria-label="New file name"
            value={path}
            onChange={(e) => type(e.target.value)}
          />
          <button
            onClick={() =>
              run('Adding file', async () => {
                validatePath(path)
                if (Object.hasOwn(p.files, path)) throw Error('File exists.')
                const files = { ...p.files, [path]: bytes('') }
                makeProject(p.title, files, undefined, true)
                update(files)
                open(path)
                type('')
              })
            }
          >
            Add file
          </button>
          <button
            disabled={!/\.(rt|rs)$/.test(file) || file === p.entry}
            onClick={() => update(p.files, file)}
          >
            Set entry
          </button>
          <button
            disabled={file === p.entry}
            onClick={() => {
              if (confirm('Remove ' + file + '?')) {
                const all = { ...p.files }
                delete all[file]
                update(all)
                open(p.entry)
              }
            }}
          >
            Remove
          </button>
        </fieldset>
        <fieldset disabled={!!task} className="gline grow">
          {native && (
            <label>
              Local pairing code
              <input
                type="password"
                autoComplete="off"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </label>
          )}
          <button className="gcta" onClick={() => run('Building', () => build(undefined, native))}>
            {native ? 'Build locally' : 'Compile Rattle'}
          </button>
          {native && (
            <>
              <button onClick={() => run('Checking', () => build())}>Check example build</button>
              <label className="gfile">
                Import build
                <input
                  type="file"
                  accept=".json"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void run('Checking', () => build(f))
                    e.target.value = ''
                  }}
                />
              </label>
            </>
          )}
        </fieldset>
        <p role="status" className="gid">
          {task || msg}
        </p>
        {native && (
          <details>
            <summary>Pair a trusted Rust or Anchor checkout</summary>
            <p>
              Export your ZIP and unpack to a trusted directory. Review the source and Cargo build scripts
              first. Install cargo-build-sbf, fetch dependencies with cargo fetch --locked and run from the
              developer kit. The runner receives a digest only. Keep your local files in sync.
            </p>
            <pre>
              {
                'MKI_PROJECT=/path/to/project npm run verified:serve\n# Or create an importable artifact\nnpm run genesis:build -- --project /path/to/project --out build.json'
              }
            </pre>
            <a href="#genesis/agents">Get the kit</a>
          </details>
        )}
      </section>
      {built && (
        <section className="gcard">
          <h2>Build output</h2>
          <p>
            {built.name} · {built.so.byteLength} B · {built.hash}
          </p>
          <p>Compilation alone does not prove program behaviour.</p>
          <button
            onClick={() => save(built.name.endsWith('.so') ? built.name : built.name + '.so', built.so)}
          >
            Save binary
          </button>
          <details>
            <summary>Deploy on devnet</summary>
            <Devnet result={built} />
          </details>
        </section>
      )}
    </>
  )
}
