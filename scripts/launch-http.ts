import type { Connect } from 'vite'
import { tokenMetadata } from '../src/launch/metadata-api.ts'
export const launchHttp: Connect.NextHandleFunction = async (req, res, next) => {
  const directory = req.url?.split('?')[0] === '/api/launches'
  if (!directory && !req.url?.startsWith('/m/') && !req.url?.startsWith('/t/')) return next()
  try {
    const request = new Request('http://localhost' + req.url, { method: req.method })
    const response = directory
      ? await (await import('../src/launch/explore-api.ts')).exploreApi(request)
      : await tokenMetadata(request)
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch {
    res.writeHead(503)
    res.end()
  }
}
