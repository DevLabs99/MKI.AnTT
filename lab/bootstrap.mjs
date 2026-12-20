// Staging starts with a health endpoint. Install pinned tools before serving any jobs.
import http from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
let stage = 'starting',
  failed = false,
  handler
const server = http.createServer((req, res) => {
  if (handler) return handler(req, res)
  res.writeHead(503, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'retry-after': '20',
  })
  res.end(JSON.stringify({ version: '0.5.0', ready: false, stage, failed }))
})
server.listen(Number(process.env.PORT || 8080), '0.0.0.0')
const child = spawn('/bin/bash', ['install.sh'], {
  stdio: ['ignore', 'pipe', 'inherit'],
  env: { PATH: process.env.PATH, HOME: '/tmp', LANG: 'C.UTF-8' },
})
child.stdout.on('data', (data) => {
  for (const line of String(data).trim().split('\n'))
    if (/^step [a-z0-9 .-]+$/.test(line)) {
      stage = line.slice(5)
      console.info(stage)
    }
})
child.on('close', async (code) => {
  if (code !== 0) {
    failed = true
    return
  }
  try {
    if (process.getuid() === 0) {
      process.setgroups([])
      process.setgid(1000)
      process.setuid(1000)
    }
    process.env.MKI_HOSTED = '1'
    process.env.MKI_DATA_DIR = '/opt/mki/community'
    process.env.LEAN_SYSROOT = '/srv/mki/lean-4.36.0'
    process.env.ANTT = existsSync('/srv/mki/antt-3237c14')
      ? '/srv/mki/antt-3237c14'
      : '/opt/mki/antt-3237c14'
    handler = (await import('./server.mjs')).handle
  } catch (e) {
    console.error(e)
    failed = true
    stage = 'server'
  }
})
