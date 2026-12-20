import { asset } from './asset'
import { useState } from 'react'
import { makeInterfaces, type InterfaceResult } from './interfaces'

function exportText(name: string, content: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export default function InterfacesPanel({
  source,
  name,
  lib,
}: {
  source: string
  name: string
  lib: Record<string, string>
}) {
  const [result, set] = useState<{
    source: string
    name: string
    address: string
    files: InterfaceResult
  }>()
  const [pending, start] = useState(false)
  const [error, fail] = useState(''),
    [address, enter] = useState('')
  const files =
    result?.source === source && result.name === name && result.address === address
      ? result.files
      : undefined
  const base = name.replace(/\.rt$/, '').replace(/[^a-zA-Z0-9_]/g, '_')
  async function generate() {
    start(true)
    fail('')
    set(undefined)
    try {
      if (address) {
        const { PublicKey } = await import('@solana/web3.js')
        if (new PublicKey(address).toBase58() !== address) throw Error('Invalid program address')
      }
      const binary = await fetch(asset('/engine/interfaces.wasm'))
      if (!binary.ok) throw Error('Interface generator unavailable')
      const files = await makeInterfaces(await binary.arrayBuffer(), name, source, lib, address)
      set({ source, name, address, files })
    } catch (e) {
      fail(String(e))
    } finally {
      start(false)
    }
  }
  return (
    <section className="proof-room">
      <div className="p-strip">
        <b>Rattler · client kit</b>
      </div>
      <div className="p-row">
        <input
          aria-label="Program ID for Anchor"
          value={address}
          placeholder="Program ID for Anchor (optional)"
          onChange={(e) => enter(e.target.value.trim())}
          style={{ flex: '1 1 260px' }}
        />
        <button className="p-highlight" disabled={pending || !source} onClick={generate}>
          {pending ? 'Generating…' : 'Generate interfaces'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {files && (
        <>
          <div className="p-row">
            <button onClick={() => exportText(base + '.idl.json', JSON.stringify(files.idl, null, 2))}>
              IDL ↓
            </button>
            {files.typescript && (
              <button onClick={() => exportText(base + '.ts', files.typescript!)}>TypeScript ↓</button>
            )}
            {files.anchor && (
              <button
                onClick={() => exportText(base + '.anchor.json', JSON.stringify(files.anchor, null, 2))}
              >
                Anchor IDL ↓
              </button>
            )}
          </div>
          {files.clientError && <p>{files.clientError}</p>}
          {files.anchorError && <p>{files.anchorError}</p>}
          {!address && files.anchor && (
            <small>Set the program address before using the Anchor IDL on a network.</small>
          )}
          <details open>
            <summary>Program interface</summary>
            <pre>{JSON.stringify(files.idl, null, 2)}</pre>
          </details>
          {files.typescript && (
            <details>
              <summary>Generated client</summary>
              <pre>{files.typescript}</pre>
            </details>
          )}
        </>
      )}
    </section>
  )
}
