import pins from './mainnet.json' with { type: 'json' }

export type Network = 'mainnet' | 'devnet'
export const networks = {
  devnet: {
    name: 'devnet',
    label: 'Devnet',
    route: '#launch',
    genesis: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
    program: '7K9MFMsKpSSoad5UQZ5TbAGLr9n8KWrPFSCRdaGxhtzf',
    url: 'https://api.devnet.solana.com',
    backup: 'https://solana-devnet.api.onfinality.io/public',
    metadata: '/m/',
  },
  mainnet: {
    name: 'mainnet',
    label: 'Mainnet',
    route: '#launch/mainnet',
    genesis: pins.genesis,
    program: pins.program,
    url: 'https://solana-rpc.publicnode.com',
    backup: 'https://api.mainnet-beta.solana.com',
    metadata: '/t/',
  },
} as const
export const upgradeRoute = networks.mainnet.route + '/upgrade'
export const deploymentRoute = networks.mainnet.route + '/deploy'
export const routeNetwork = (hash: string): Network =>
  hash === networks.mainnet.route || hash.startsWith(networks.mainnet.route + '/') ? 'mainnet' : 'devnet'

// A route change must never redirect an in-flight review to a different chain.
export function assertLocation(network: Network, route?: string) {
  if (typeof window === 'undefined') return
  const { origin, hash } = window.location
  if (
    !(hash === '#launch' || hash.startsWith('#launch/')) ||
    routeNetwork(hash) !== network ||
    (route && hash !== route)
  )
    throw Error('Launch page changed. Open a new review.')
  if (network === 'mainnet' && (origin !== 'https://mki-antt.network' || window.self !== window.top))
    throw Error('Review mainnet transactions directly on https://mki-antt.network.')
}
