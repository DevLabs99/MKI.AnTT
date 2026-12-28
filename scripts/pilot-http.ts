import { pilotApi } from '../src/pilot-api.ts'
import type { Connect } from 'vite'
export const pilotHttp: Connect.NextHandleFunction = async (req, res, next) => {
  if (req.url?.split('?')[0] !== '/api/pilot') return next()
  try {
    const { MKI_HELIUS_RPC_URL, MKI_DEVNET_RPC_URL, MKI_BACKUP_RPC_URL } = process.env
    const response = await pilotApi(new Request('http://localhost' + req.url, { method: req.method }), {
      MKI_HELIUS_RPC_URL,
      MKI_DEVNET_RPC_URL,
      MKI_BACKUP_RPC_URL,
    })
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(await response.text())
  } catch {
    res.writeHead(503)
    res.end()
  }
}
