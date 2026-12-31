// A fresh disposable signer for this process. Never log, persist or fund a generated key.
import { Keypair } from '@solana/web3.js'
import sodium from 'libsodium-wrappers'
import { hasSuffix, suffix } from '../src/launch/mint.ts'
import assert from 'node:assert/strict'
export async function testMint() {
  await sodium.ready
  for (;;) {
    const pair = sodium.crypto_sign_keypair()
    try {
      if (!hasSuffix(pair.publicKey)) continue
      const signer = Keypair.fromSecretKey(new Uint8Array(pair.privateKey))
      assert(String(signer.publicKey).endsWith(suffix))
      return signer
    } finally {
      pair.privateKey.fill(0)
    }
  }
}
