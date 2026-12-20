import { spawn } from 'node:child_process'
import { join, resolve } from 'node:path'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
export const digest = (data) => createHash('sha256').update(data).digest('hex')
export async function checker(mode, source) {
  const folder = await mkdtemp(join(tmpdir(), 'mki-check-'))
  const start = Date.now()
  try {
    const root = process.env.ANTT,
      lean = process.env.LEAN_SYSROOT
    const isLean = mode === 'lean'
    if (isLean ? !lean : !root)
      throw Error('Set up the native ' + mode + ' checker before running a proof.')
    let exe, args
    if (isLean) {
      exe = resolve(lean, 'bin/lean')
      args = ['-E', 'hasSorry', '-T', '120000', '-M', '640', 'Claim.lean']
      await writeFile(join(folder, 'Claim.lean'), source)
    } else {
      exe = resolve(root, 'target/release/antt')
      const lib = resolve(root, 'lib')
      await mkdir(join(folder, 'src'))
      await writeFile(join(folder, 'src/Lib.antt'), source)
      await writeFile(
        join(folder, 'antt-project.json'),
        JSON.stringify({
          name: 'mki',
          mounts: { std: lib, native: join(lib, 'native') },
          'native-extensions': ['nat'],
        }),
      )
      args = ['check', '--no-cache', 'src']
    }
    const options = {
      cwd: folder,
      env: { LANG: 'C.UTF-8', HOME: folder, LEAN_NUM_THREADS: '2', JOBS: '2', PATH: '/usr/bin:/bin' },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    }
    const outcome = await new Promise((resolve, reject) => {
      const child = spawn(exe, args, options)
      let log = '',
        timeout = false
      const append = (x) => {
        if (log.length < 8000) log += x
      }
      child.stdout.on('data', append)
      child.stderr.on('data', append)
      const timer = setTimeout(() => {
        timeout = true
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {}
      }, 35000)
      child.on('error', () => {
        clearTimeout(timer)
        reject(Error('Missing executable for ' + mode))
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        resolve({
          pass: code === 0 && !timeout,
          exitCode: code,
          log: timeout
            ? 'Checker exceeded 35 s.'
            : log
                .slice(0, 8000)
                .replaceAll(folder, '.')
                .replaceAll(root || '/unconfigured', '[antt]')
                .trim() || 'Checker exit ' + code,
        })
      })
    })
    return {
      mode,
      version: isLean ? '4.36.0' : '3237c14',
      source,
      sourceHash: digest(source),
      elapsedMs: Date.now() - start,
      ...outcome,
    }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}
