import { asset } from './asset'
import { useState, useRef, useEffect, lazy, Suspense } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  Volume2,
  VolumeX,
  PanelsTopLeft,
  Grid2X2,
  BookOpen,
  Command,
  CornerDownLeft,
  ExternalLink,
  X,
} from 'lucide-react'
const Desk = lazy(() => import('./Desk'))
const frames = [
  ['compiler', 'Compiler', 'Build programs and test on-chain payout guards.'],
  ['prover', 'Prover', 'Compare proofs, find counterexamples and recheck with Lean 4 and AnTT.'],
  ['compare', 'Compare', 'Check fee splits and benchmark builds.'],
  ['verify', 'Verify', 'Match source to a file or a deployed program.'],
  ['network', 'Network', 'Follow Solana slots, validators and activity.'],
  ['archive', 'Archive', 'Explore programs, saved work and field notes.'],
  ['agents', 'Agents', 'Connect a coding agent to the local toolchain.'],
]
const n = (i: number) => String(i + 1).padStart(2, '0')
const src = (id: string) => asset('/frames/' + (id === 'compiler' ? 'compile' : id) + '.webp')
const count = frames.length,
  wrap = (i: number) => (i + count) % count
function where() {
  return location.hash.replace(/^#\/?/, '').split('?')[0]
}
let context: AudioContext | undefined
function click(on: boolean, go = false) {
  if (!on) return
  try {
    const c = (context ??= new AudioContext())
    if (c.state === 'suspended') void c.resume()
    for (const [t, f] of [
      [0, go ? 360 : 670],
      [0.055, go ? 740 : 430],
    ]) {
      const osc = c.createOscillator(),
        v = c.createGain(),
        at = c.currentTime + t
      osc.type = 'square'
      osc.frequency.value = f
      osc.connect(v)
      v.connect(c.destination)
      v.gain.setValueAtTime(0.023, at)
      v.gain.exponentialRampToValueAtTime(0.0001, at + 0.036)
      osc.start(at)
      osc.stop(at + 0.04)
    }
  } catch {
    /* no WebAudio in this browser */
  }
}
function Clock() {
  const [time, set] = useState(new Date())
  useEffect(() => {
    const id = setInterval(() => set(new Date()), 1000)
    return () => clearInterval(id)
  }, [])
  return (
    <time>
      {time.toISOString().slice(11, 19)} <em>UTC</em>
    </time>
  )
}
const Launch = lazy(() => import('./launch/Launch'))
const Genesis = lazy(() => import('./Genesis'))
export default function Album() {
  const [hash, setHash] = useState(() => location.hash)
  useEffect(() => {
    const update = () => setHash(location.hash)
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  if (hash === '#launch' || hash.startsWith('#launch/'))
    return (
      <Suspense fallback={<p>Opening MKI.Launch…</p>}>
        <Launch route={hash} />
      </Suspense>
    )
  return !hash || hash.startsWith('#genesis') ? (
    <Suspense fallback={<p>Opening Genesis…</p>}>
      <Genesis route={hash || '#genesis'} />
    </Suspense>
  ) : (
    <FilmAlbum />
  )
}
function FilmAlbum() {
  const [route, go] = useState(where)
  const [index, select] = useState(() =>
    Math.max(
      0,
      frames.findIndex((f) => f[0] === where()),
    ),
  )
  const [sound, audio] = useState(false),
    [menu, show] = useState(false),
    [grid, change] = useState(false)
  const dial = useRef<HTMLDialogElement>(null)
  const drag = useRef<{ start: number; index: number; id: number; time: number } | null>(null)
  const [offset, move] = useState(0)
  const active = frames.find((f) => route === f[0])
  const home = !active && route !== 'docs'
  const [id, title, detail] = frames[index]
  function open(i = index) {
    click(sound, true)
    location.hash = frames[i][0]
    show(false)
  }
  function flip(i: number) {
    click(sound)
    select(wrap(i))
  }
  function back() {
    location.hash = 'album'
    show(false)
  }
  useEffect(() => {
    function update() {
      const target = where(),
        i = frames.findIndex((f) => f[0] === target)
      go(target)
      if (i >= 0) select(i)
      show(false)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  useEffect(() => {
    document.title = '[MKI.AnTT] · ' + (home ? 'Solana workbench' : active?.[1] || 'Docs')
  }, [home, active])
  useEffect(() => {
    if (menu) dial.current?.showModal()
    else dial.current?.close()
  }, [menu])
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        show(!menu)
        return
      }
      if (menu) return
      if (e.key === 'Escape' && !home) {
        back()
        return
      }
      if (!home || e.altKey || e.ctrlKey || e.metaKey) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        if (e.target instanceof HTMLButtonElement) e.target.blur()
        flip(index + (e.key === 'ArrowRight' ? 1 : -1))
      }
      if (e.key === 'Enter' && !(e.target as Element)?.closest('button,a')) open()
      if (/^[1-7]$/.test(e.key)) open(Number(e.key) - 1)
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  return (
    <div className="roll">
      <header className="mast">
        <button
          className="brand"
          onClick={() => {
            back()
            change(false)
          }}
          aria-label="MKI.AnTT album"
        >
          <img src={asset('/disk.svg')} alt="" />
          [MKI.AnTT]
        </button>
        <span className="descriptor">Solana workbench</span>
        <nav>
          <a href="#genesis">Genesis</a>
          <button
            title="Sound"
            aria-label="Sound"
            aria-pressed={sound}
            onClick={() => {
              audio(!sound)
              click(!sound, true)
            }}
          >
            {sound ? <Volume2 /> : <VolumeX />}
            <span>{sound ? 'ON' : 'OFF'}</span>
          </button>
          {home && (
            <button
              aria-label={grid ? 'Album view' : 'Grid view'}
              title={grid ? 'Album view' : 'Grid view'}
              onClick={() => {
                click(sound)
                change(!grid)
              }}
            >
              {grid ? <PanelsTopLeft /> : <Grid2X2 />}
            </button>
          )}
          <button onClick={() => (location.hash = 'docs')} aria-label="Docs">
            <BookOpen />
            <span>Docs</span>
          </button>
          <button
            className="command"
            title="Quick switch"
            aria-label="Quick switch"
            onClick={() => show(true)}
          >
            <Command />K
          </button>
          <Clock />
        </nav>
      </header>
      {home ? (
        <main className="collection">
          {grid ? (
            <div className="tiles">
              {frames.map(([f, t], i) => (
                <button key={f} onClick={() => open(i)}>
                  <img alt="" src={src(f)} data-scene={f} />
                  <small>{n(i)}</small> {t}
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className="album-index">
                <span>
                  <i /> TOOL ALBUM
                </span>
                <span>
                  FRAME {n(index)} / {n(count - 1)}
                </span>
              </div>
              <div className="stage">
                <button className="flip prev" aria-label="Previous photo" onClick={() => flip(index - 1)}>
                  <ChevronLeft />
                </button>
                <div
                  className="slides"
                  style={{ '--offset': offset + 'px' } as React.CSSProperties}
                  onPointerDown={(e) => {
                    if (e.button || !e.isPrimary) return
                    const label = (e.target as HTMLElement).closest('button')?.dataset.card
                    if (!label) return
                    e.currentTarget.setPointerCapture(e.pointerId)
                    drag.current = {
                      start: e.clientX,
                      index: Number(label),
                      id: e.pointerId,
                      time: performance.now(),
                    }
                  }}
                  onPointerMove={(e) => {
                    if (drag.current?.id === e.pointerId)
                      move(Math.max(-125, Math.min(125, e.clientX - drag.current.start)))
                  }}
                  onPointerUp={(e) => {
                    const d = drag.current
                    if (!d || d.id !== e.pointerId) return
                    drag.current = null
                    move(0)
                    const dx = e.clientX - d.start
                    if (Math.abs(dx) > 45 || (Math.abs(dx) > 18 && performance.now() - d.time < 250))
                      flip(index + (dx > 0 ? -1 : 1))
                    else if (Math.abs(dx) < 12) {
                      if (d.index === index) open()
                      else flip(d.index)
                    }
                  }}
                  onPointerCancel={() => {
                    drag.current = null
                    move(0)
                  }}
                >
                  {frames.map(([f, t], i) => {
                    const pos = wrap(i - index + 3) - 3
                    return (
                      <button
                        key={f}
                        data-card={i}
                        data-pos={pos}
                        tabIndex={pos === 0 ? 0 : -1}
                        aria-label={pos ? 'Select ' + t : 'Open ' + t + ' photo'}
                        aria-hidden={Math.abs(pos) > 2}
                        onClick={(e) => {
                          if (e.detail === 0) pos ? flip(i) : open()
                        }}
                        className="mount"
                      >
                        <div className="photo">
                          <img
                            draggable="false"
                            src={src(f)}
                            data-scene={f}
                            alt={t + ' · penguin at the desk'}
                          />
                          {pos === 0 && <div className="scan" />}
                        </div>
                        <div className="stamp">
                          <span>▦ &nbsp; MKI_{n(i)}.WEBP</span>
                          <span>{t.toUpperCase()} &nbsp; ◩</span>
                        </div>
                      </button>
                    )
                  })}
                </div>
                <button className="flip next" aria-label="Next photo" onClick={() => flip(index + 1)}>
                  <ChevronRight />
                </button>
              </div>
              <div className="selection" key={id} aria-live="polite">
                <div>
                  <h1>{title}</h1>
                  <p>{detail}</p>
                </div>
                <button className="action" onClick={() => open()}>
                  Open {title.toLowerCase()} <CornerDownLeft />
                </button>
              </div>
              <div className="contact">
                {frames.map(([f, t], i) => (
                  <button
                    key={f}
                    aria-label={'Photo ' + n(i) + ' ' + t}
                    aria-pressed={index === i}
                    onClick={() => flip(i)}
                  >
                    <img draggable="false" src={src(f)} data-scene={f} alt="" />
                  </button>
                ))}
              </div>
            </>
          )}
        </main>
      ) : (
        <main className="opened">
          <div className="crumb">
            <button onClick={back}>
              <ArrowLeft /> Album
            </button>
            <h1>{active?.[1] || 'Docs'}</h1>
            {active && <span>{n(index)} / 07</span>}
            <button onClick={() => show(true)}>
              Switch <ExternalLink />
            </button>
          </div>
          <Suspense fallback={<div className="loading">Reading disk…</div>}>
            <Desk key={route} id={route} />
          </Suspense>
        </main>
      )}
      <footer className="status">
        <span>
          <i /> MKI.AnTT &nbsp; / &nbsp; 1.5.0
        </span>
        <span>{home ? '←  →  Browse     ↵  Open     1–7  Jump' : 'Esc  Album     ⌘ K  Switch'}</span>
        <span>Rattle + Lean 4 + AnTT</span>
      </footer>
      <dialog
        ref={dial}
        onCancel={() => show(false)}
        aria-label="Switch tool"
        className="switcher"
        onClick={(e) => {
          if (e.target === dial.current) show(false)
        }}
      >
        <section>
          <div>
            SWITCH TOOL{' '}
            <button aria-label="Close" onClick={() => show(false)}>
              <X />
            </button>
          </div>
          {frames.map(([f, t], i) => (
            <button key={f} onClick={() => open(i)}>
              <img alt="" src={src(f)} data-scene={f} />
              {t}
              <small>{n(i)}</small>
            </button>
          ))}
        </section>
      </dialog>
    </div>
  )
}
