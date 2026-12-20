import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { address, cluster, pageSize, problem } from './network.mjs'
const samples = [
  [
    'unlock',
    'AFTvzSSvefzUSKLEouedr2RBiitVyoeoAx5h16n6JnkC',
    'Inspect an unlock instruction and compare the bundled example.',
  ],
  [
    'counter',
    '2Nxj6HWnyw6cjD7UMoTQgEgKguBGyoc2o4RMksbqmJPS',
    'Compare a stateful counter with the archived compiler.',
  ],
  [
    'amm',
    'BJVFp5v9PL6UNFA9y3cWFicgdS76M1dU7QtN3FMxEPsq',
    'Study the example automated market maker on devnet.',
  ],
  [
    'bonding_curve',
    '9omF6fdqVGj82BwMiZXsLF4191y3AVqG5ZDFUtsR6QQS',
    'Explore the bonding curve example and compare its bytecode.',
  ],
]
const iso = () => new Date().toISOString()
function clean(value, min, max) {
  if (
    typeof value !== 'string' ||
    value.trim().length < min ||
    value.length > max ||
    /[<>\p{C}]/u.test(value)
  )
    problem(400, 'Check text length and remove markup or control characters.')
  return value.trim()
}
const getId = (value) => {
  if (typeof value !== 'string' || !/^[a-z0-9-]{1,48}$/.test(value)) problem(400, 'Invalid project id.')
  return value
}
export function openDirectory(folder, network) {
  if (folder !== ':memory:') mkdirSync(folder, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(folder === ':memory:' ? folder : join(folder, 'directory.sqlite'))
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS project (id TEXT PRIMARY KEY, name TEXT NOT NULL, summary TEXT NOT NULL, cluster TEXT NOT NULL, address TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','withdrawn')), created TEXT NOT NULL, changed TEXT NOT NULL, snapshot TEXT, origin TEXT NOT NULL); CREATE UNIQUE INDEX IF NOT EXISTS visible_address ON project(cluster,address) WHERE status IN ('pending','approved');",
  )
  const insert = db.prepare('INSERT INTO project VALUES(?,?,?,?,?,?,?,?,?,?)')
  const stamp = iso()
  for (const [key, pubkey, summary] of samples)
    db.prepare("INSERT OR IGNORE INTO project VALUES(?,?,?,?,?,'approved',?,?,NULL,'example')").run(
      'example-' + key,
      key + '.rt',
      summary,
      'devnet',
      pubkey,
      stamp,
      stamp,
    )
  const format = (row) => ({ ...row, snapshot: row.snapshot ? JSON.parse(row.snapshot) : null })
  function entry(id, publicOnly = true) {
    const row = db
      .prepare('SELECT * FROM project WHERE id=?' + (publicOnly ? " AND status='approved'" : ''))
      .get(getId(id))
    if (!row) problem(404, 'Project not found.')
    return format(row)
  }
  function list({ q = '', limit, cluster: c, offset = 0 }, status = 'approved') {
    if (typeof q !== 'string' || q.length > 80 || !/^\d{1,6}$/.test(String(offset)))
      problem(400, 'Invalid search or offset.')
    const count = pageSize(limit),
      params = [status, c === undefined ? '' : cluster(c), c ?? '', q.trim()]
    const query =
      " FROM project WHERE status=? AND (?='' OR cluster=?) AND instr(lower(name||' '||summary||' '||address),lower(?))>0"
    const total = db.prepare('SELECT count(*) AS n' + query).get(...params).n
    const rows = db
      .prepare('SELECT *' + query + ' ORDER BY changed DESC,id LIMIT ? OFFSET ?')
      .all(...params, count, +offset)
    return { total, offset: +offset, items: rows.map(format) }
  }
  return {
    close: () => db.close(),
    projects: (args) => list(args),
    project: ({ id }) => entry(id),
    pending: (args) => list(args, 'pending'),
    async submit(data) {
      if (!data || Object.keys(data).some((k) => !['name', 'summary', 'cluster', 'address'].includes(k)))
        problem(400, 'Submit public metadata only.')
      const name = clean(data.name, 2, 64),
        summary = clean(data.summary, 8, 280),
        c = cluster(data.cluster),
        id = randomUUID(),
        pubkey = address(data.address).toBase58()
      if (db.prepare("SELECT count(*) AS n FROM project WHERE status='pending'").get().n >= 500)
        problem(429, 'Review queue full.')
      const info = await network.program({ cluster: c, address: pubkey }, true)
      try {
        insert.run(id, name, summary, c, pubkey, 'pending', iso(), iso(), JSON.stringify(info), 'community')
      } catch (e) {
        if (e.errcode === 2067) problem(409, 'Address already listed or pending.')
        throw e
      }
      return entry(id, false)
    },
    async moderate({ id, action }) {
      if (!['approve', 'reject', 'withdraw'].includes(action))
        problem(400, 'Choose approve, reject or withdraw.')
      const row = entry(id, false)
      const expected = action === 'withdraw' ? 'approved' : 'pending'
      if (row.status !== expected) problem(409, 'Project state has changed.')
      if (action === 'approve') {
        const latest = await network.program(row, true)
        if (
          latest.accountHash !== row.snapshot.accountHash ||
          latest.authority !== row.snapshot.authority ||
          latest.deployedSlot !== row.snapshot.deployedSlot
        )
          problem(409, 'Program changed since submission. Reject and resubmit.')
        row.snapshot = latest
      }
      const status = { approve: 'approved', reject: 'rejected', withdraw: 'withdrawn' }[action]
      const result = db
        .prepare('UPDATE project SET status=?,changed=?,snapshot=? WHERE id=? AND status=?')
        .run(status, iso(), row.snapshot && JSON.stringify(row.snapshot), row.id, expected)
      if (!result.changes) problem(409, 'Project state has changed.')
      return entry(row.id, false)
    },
  }
}
