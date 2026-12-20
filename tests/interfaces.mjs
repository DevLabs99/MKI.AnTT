import { makeInterfaces } from '../src/interfaces.ts'
import { readFileSync as read, writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
const { lib, examples } = JSON.parse(read('public/engine/examples.json'))
const binary = read('public/engine/interfaces.wasm')
mkdirSync('.build/clients', { recursive: true })
for (const [name, source] of Object.entries(examples)) {
  const result = await makeInterfaces(binary, name, source, lib, '11111111111111111111111111111111')
  assert.equal(result.idl.name, name.slice(0, -3))
  if (result.typescript) writeFileSync('.build/clients/' + name.slice(0, -3) + '.ts', result.typescript)
  console.log(
    name,
    result.idl.instructions?.length,
    result.typescript?.length || result.clientError,
    result.anchor?.instructions?.length ?? result.anchorError,
  )
  if (name === 'rattler_counter.rt') assert(result.typescript && result.anchor)
}
await assert.rejects(makeInterfaces(binary, 'bad.rt', 'invalid', lib))
