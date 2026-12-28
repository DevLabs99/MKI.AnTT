// Compile the mainnet mint/pool branch in a disposable directory. Test keys
// exist only in this process. No deploy transaction or mainnet signer exists.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { resolve } from 'node:path'
import { Keypair } from '@solana/web3.js'
import { build } from '../src/pilot-policy.ts'
export function rehearsal() {
  fs.mkdirSync('.build', { recursive: true })
  const crate = fs.mkdtempSync('.build/rehearse-')
  const ops = Array.from({ length: 3 }, () => Keypair.generate())
  try {
    for (const path of ['Cargo.lock', 'Cargo.toml', 'src', 'operators.txt', 'build.rs'])
      fs.cpSync('native/pilot-guard/' + path, crate + '/' + path, { recursive: true })
    fs.writeFileSync(
      crate + '/reviewed-mainnet-operators.txt',
      ops.map((k) => String(k.publicKey)).join('\n'),
    )
    const root = resolve(process.env.SBF_TOOLS ?? '.tools/sbf')
    const env = { ...process.env, PATH: root + '/rust/bin:' + process.env.PATH, MKI_MODELS: build.models }
    execFileSync(
      root + '/rust/bin/cargo',
      [
        'build',
        '--locked',
        '--release',
        '--features',
        'mainnet',
        '--target',
        'sbpfv3-solana-solana',
        '--manifest-path',
        crate + '/Cargo.toml',
      ],
      { env },
    )
    execFileSync(root + '/llvm/bin/llvm-objcopy', [
      '--strip-all',
      crate + '/target/sbpfv3-solana-solana/release/mki_pilot_guard.so',
      crate + '/guard.so',
    ])
    const image = fs.readFileSync(crate + '/guard.so')
    if (!image.includes(Buffer.from(build.models, 'hex'))) throw Error('Model mismatch')
    return { image }
  } finally {
    fs.rmSync(crate, { recursive: true, force: true })
  }
}
