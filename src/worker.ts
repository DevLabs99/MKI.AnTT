import { asset } from './asset'
import { compileBytes, compilerPath, type BuildInput } from './engine.ts'
self.onmessage = async ({ data }: MessageEvent<BuildInput>) => {
  try {
    const response = await fetch(asset('/engine/' + compilerPath(data.version)))
    if (!response.ok) throw Error('Cannot read compiler')
    const result = await compileBytes(data, await response.arrayBuffer())
    self.postMessage({ result })
  } catch (e) {
    self.postMessage({ error: String(e) })
  }
}
