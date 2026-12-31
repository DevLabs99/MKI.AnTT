import sodium from 'libsodium-wrappers'
import { hasSuffix } from './mint.ts'

// Only fresh, independent CSPRNG keypairs. No network, storage or wallet keys.
async function generate() {
  await sodium.ready
  for (let tried = 1; ; tried++) {
    const pair = sodium.crypto_sign_keypair()
    if (hasSuffix(pair.publicKey)) {
      const secret = new Uint8Array(pair.privateKey)
      pair.privateKey.fill(0)
      self.postMessage({ secret }, { transfer: [secret.buffer] })
      return
    }
    pair.privateKey.fill(0)
    if (tried % 8192 === 0) self.postMessage({ tried })
  }
}
self.onmessage = () => {
  void generate().catch(() => self.postMessage({ failed: true }))
}
