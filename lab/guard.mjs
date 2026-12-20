import { execFileSync } from 'node:child_process'
if (process.platform === 'linux') {
  if (process.arch !== 'x64') throw Error('The Linux filter targets x86-64.')
  execFileSync('cc', ['-O2', '-Wall', '-o', 'lab/.isolate', 'lab/isolate.c'], { stdio: 'inherit' })
}
