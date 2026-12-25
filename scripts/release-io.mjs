import { lstat, readFile } from 'node:fs/promises'
import { localWorker } from '../src/verification.ts'
import { requestFor } from '../src/replay.ts'

export async function limited(file, max) {
  const info = await lstat(file)
  if (!info.isFile() || info.size > max) throw Error('Expected a regular file within the size limit.')
  return new Uint8Array(await readFile(file))
}
export async function requestLab(build, profile) {
  const { body } = requestFor(build, profile)
  const r = await fetch(localWorker + '/v1/check', {
    method: 'POST',
    redirect: 'error',
    credentials: 'omit',
    headers: { Origin: 'http://127.0.0.1:5173', 'Content-Type': 'application/json' },
    body,
    signal: AbortSignal.timeout(90000),
  }).catch(() => {
    throw Error('The local transaction lab is unavailable or timed out.')
  })
  if (!r.ok) throw Error('Full transaction lab required on port 41919. HTTP ' + r.status)
  return r.json()
}
