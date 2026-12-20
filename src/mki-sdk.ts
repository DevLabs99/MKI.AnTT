/** MKI.AnTT v0.5 · dependency-free TypeScript client. Use Node 22+ or a modern browser. */
export const staging = 'https://mki-lab-staging.up.railway.app'
export type Cluster = 'devnet' | 'mainnet'
export type Listing = { name: string; address: string; summary: string; cluster: Cluster }
export type Snapshot = { cluster: Cluster; observedAt: string; slot: number }
export type Program = Snapshot & {
  address: string
  accountHash: string
  programData: string
  deployedSlot: number
  authority: string | null
  capacity: number
}
export type Project = Listing & {
  id: string
  created: string
  changed: string
  origin: 'example' | 'community'
  status: 'approved' | 'pending' | 'rejected' | 'withdrawn'
  snapshot: Program | null
}
export type Directory = { total: number; offset: number; items: Project[] }
export type Sample = {
  slot: number
  seconds: number
  tps: number
  nonVoteTps: number | null
  slotsPerSecond: number
}
export type Network = Snapshot & {
  epoch: number
  progressPct: number
  active: number
  delinquent: number
  totalStakeSol: number
  delinquentStakePct: number
  topTenStakePct: number
  weightedCommission: number
  history: Sample[]
}
export type Vote = {
  vote: string
  identity: string
  commission: number
  stakeSol: number
  lastVote: number
  lag: number
  epochCredits: number | null
  delinquent: boolean
}
export type Activity = {
  cluster: Cluster
  observedAt: string
  address: string
  failed: number
  items: { signature: string; slot: number; failed: boolean; blockTime: number | null }[]
}
export type Clients = {
  cluster: Cluster
  observedAt: string
  total: number
  items: { version: string; count: number; sharePct: number }[]
}
export type Filter = { q?: string; cluster?: Cluster; offset?: number; limit?: number }
export type Decision = 'approve' | 'reject' | 'withdraw'
export type Options = { base?: string; readCode?: string; signal?: AbortSignal; fetch?: typeof fetch }
export class MkiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'MkiError'
    this.status = status
  }
}
export function createMki(options: Options = {}) {
  const base = new URL(options.base || staging)
  if (
    (base.protocol !== 'https:' &&
      !(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))) ||
    base.username ||
    base.password ||
    base.pathname !== '/' ||
    base.search ||
    base.hash
  )
    throw Error('Use an HTTPS API origin or a loopback test server.')
  async function request<T>(
    path: string,
    params: Record<string, string | number | undefined> = {},
    code = options.readCode,
    input?: unknown,
  ): Promise<T> {
    const url = new URL('/v1/' + path, base)
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v))
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (code?.trim()) headers.Authorization = 'Bearer ' + code.trim()
    if (input) headers['Content-Type'] = 'application/json'
    const timeout = AbortSignal.timeout(22000)
    const res = await (options.fetch ?? fetch)(url, {
      method: input ? 'POST' : 'GET',
      headers,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      body: input ? JSON.stringify(input) : undefined,
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    })
    const data = await res.json().catch(() => null)
    if (!res.ok || !data)
      throw new MkiError(res.status, data?.error || 'Service unavailable. Retry shortly.')
    return data as T
  }
  return {
    about: () =>
      request<{
        name: string
        version: string
        scope: string
        tools: { name: string; description: string; path: string; input: object }[]
      }>('about'),
    projects: (filter: Filter = {}) => request<Directory>('projects', filter),
    project: (id: string) => request<Project>('project', { id }),
    network: (cluster: Cluster = 'devnet') => request<Network>('network', { cluster }),
    validators: (filter: Omit<Filter, 'offset'> & { status?: 'current' | 'delinquent' | 'all' } = {}) =>
      request<Snapshot & { items: Vote[]; count: number }>('validators', filter),
    clients: (cluster: Cluster = 'devnet') => request<Clients>('clients', { cluster }),
    blocks: (cluster: Cluster = 'devnet') =>
      request<Snapshot & { start: number; missing: number; slots: number[] }>('blocks', { cluster }),
    program: (address: string, cluster: Cluster = 'devnet') =>
      request<Program>('program', { cluster, address }),
    activity: (address: string, cluster: Cluster = 'devnet') =>
      request<Activity>('activity', { cluster, address }),
    submit: (entry: Listing, submitCode: string) => request<Project>('submit', {}, submitCode, entry),
    pending: (moderatorCode: string, filter: Filter = {}) =>
      request<Directory>('pending', filter, moderatorCode),
    moderate: (id: string, action: Decision, moderatorCode: string) =>
      request<Project>('moderate', {}, moderatorCode, { id, action }),
  }
}
