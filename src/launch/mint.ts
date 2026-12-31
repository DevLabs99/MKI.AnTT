export const suffix = 'MKi'
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const tail = Array.from(suffix).reduce((n, c) => n * 58 + alphabet.indexOf(c), 0)
const radix = 58 ** suffix.length
// Equivalent to checking the last three encoded digits, without building a string per key.
export function hasSuffix(pubkey: Uint8Array) {
  let remainder = 0
  for (const byte of pubkey) remainder = (remainder * 256 + byte) % radix
  return pubkey.length === 32 && remainder === tail
}
