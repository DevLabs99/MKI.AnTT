// Independently reconstruct every rounded Meteora profile before a release.
// 22 bits for the DAMM migration offset, 2 bits for the SDK price rounding.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { getMigrationBaseToken } from '@meteora-ag/dynamic-bonding-curve-sdk'
import { supplies, defaults, targetCount, minTarget, maxTarget } from '../src/launch/policy.ts'
import { shape } from '../src/launch/venue.ts'
const bytes = Buffer.alloc(supplies.length * targetCount * 3)
let offset = 0
for (const units of supplies)
  for (let i = minTarget; i <= maxTarget; i++) {
    const config = shape({ ...defaults, supply: units, reserve: String(i) })
    const supply = BigInt(units) * 1_000_000n
    const quote = BigInt(i) * 1_000_000_000n
    assert.equal(config.migrationQuoteThreshold, quote)
    assert.equal(config.curve.length, 1)
    const { sqrtPrice: end, liquidity } = config.curve[0]
    const start = config.sqrtStartPrice
    const numerator = quote << 128n
    const migration = getMigrationBaseToken(quote, end, 1, 0)
    const sale = supply - migration
    assert.equal(start, numerator / (sale * end))
    assert.equal(liquidity, (sale * start * end) / (end - start))
    const correction = [-1n, 0n, 1n, 2n].find((delta) => {
      const root = end - delta
      return root * root * supply <= 4n * numerator && (root + 1n) ** 2n * supply > 4n * numerator
    })
    assert.notEqual(correction, undefined)
    const delta = migration - supply / 4n + 64n
    assert(delta >= 0n && delta < 1n << 22n)
    bytes.writeUIntLE(Number(delta * 4n + correction + 1n), offset, 3)
    offset += 3
  }
assert.deepEqual(bytes, readFileSync('native/launch-guard/src/rounding.bin'))
console.log('Verified', offset / 3, 'whole SOL profiles against the pinned Meteora SDK')
