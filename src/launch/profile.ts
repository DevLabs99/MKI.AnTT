import { defaults, validate } from './policy.ts'
const sizes = [512, 384, 256, 192, 128]
export const origin = 'https://mki-antt.network'
export type Details = {
  description: string
  website: string
  twitter: string
  telegram: string
  image: string
}
export const blank: Details = { description: '', website: '', twitter: '', telegram: '', image: '' }
export type Profile = Details & { name: string; symbol: string }
export const active = (d: Details) => Object.values(d).some((x) => x.trim() !== '')
export function social(kind: 'website' | 'twitter' | 'telegram', value: string) {
  const v = value.trim()
  if (!v) return ''
  const label = kind === 'twitter' ? 'X' : kind === 'telegram' ? 'Telegram' : 'website'
  const invalid = () => {
    throw Error('Enter a valid ' + label + ' link.')
  }
  if (v.length > 240 || /[\s\\\x00-\x1f\x7f]/.test(v)) return invalid()
  if (kind === 'twitter' || kind === 'telegram') {
    const simple = v.replace(/^@/, '')
    const isX = kind === 'twitter'
    const host = isX ? 'x.com' : 't.me'
    const rule = isX ? /^[a-zA-Z0-9_]{1,15}$/ : /^(?:[a-zA-Z][a-zA-Z0-9_]{3,31}|\+[A-Za-z0-9_-]{6,100})$/
    if (rule.test(simple)) return 'https://' + host + '/' + simple
    const allowed = isX ? /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/ : /^(?:www\.)?(?:t|telegram)\.me$/
    let url: URL
    try {
      url = new URL(/^https:\/\//i.test(v) ? v : 'https://' + v)
    } catch {
      return invalid()
    }
    const path = url.pathname.slice(1).replace(/\/$/, '')
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !allowed.test(url.hostname) ||
      !rule.test(path)
    )
      return invalid()
    return 'https://' + host + '/' + path
  }
  let url: URL
  try {
    url = new URL(v.includes('://') ? v : 'https://' + v)
  } catch {
    return invalid()
  }
  const h = url.hostname
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !/^([a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]+$/i.test(h) ||
    /\.(local|internal|localhost)$/.test(h) ||
    url.href.length > 240
  )
    return invalid()
  return url.href
}
export function normalize(input: Profile): Profile {
  for (const v of ['name', 'symbol', ...Object.keys(blank)])
    if (typeof input?.[v as keyof Profile] !== 'string') throw Error('Incomplete profile.')
  const { name, symbol, image } = input,
    description = input.description.trim()
  validate({ ...defaults, name, symbol })
  if (description.length > 280 || /[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(description))
    throw Error('Use a plain text description up to 280 characters.')
  if (image) {
    if (image.length > 10924 || !/^UklGR[A-Za-z0-9+/]+={0,2}$/.test(image))
      throw Error('Use a smaller WebP token image.')
    const data = atob(image)
    if (
      data.slice(0, 4) !== 'RIFF' ||
      data.slice(8, 12) !== 'WEBP' ||
      data.slice(12, 16) !== 'VP8 ' ||
      data.length < 32 ||
      data.length > 8192 ||
      data.charCodeAt(4) +
        256 * data.charCodeAt(5) +
        65536 * data.charCodeAt(6) +
        16777216 * data.charCodeAt(7) !==
        data.length - 8 ||
      data.slice(23, 26) !== '\x9d\x01\x2a' ||
      !sizes.includes(data.charCodeAt(26) + data.charCodeAt(27) * 256) ||
      data.slice(26, 28) !== data.slice(28, 30)
    )
      throw Error('Invalid token image. Please use a different picture.')
  }
  return {
    name,
    symbol,
    description,
    website: social('website', input.website),
    twitter: social('twitter', input.twitter),
    telegram: social('telegram', input.telegram),
    image,
  }
}
export function metadata(p: Profile, uri: string) {
  const { name, symbol, description, website, twitter, telegram } = normalize(p)
  const image = p.image ? uri + '.webp' : undefined
  return {
    name,
    symbol,
    description,
    image,
    external_url: website || undefined,
    website: website || undefined,
    twitter: twitter || undefined,
    telegram: telegram || undefined,
    extensions: {
      website: website || undefined,
      twitter: twitter || undefined,
      telegram: telegram || undefined,
    },
    properties: { category: 'image', files: image ? [{ uri: image, type: 'image/webp' }] : [] },
  }
}
// Keep just the opaque WebP frame. Chrome may add a VP8X wrapper and an ICC profile.
function frame(text: string) {
  const s = atob(text)
  for (let i = 12; i + 8 <= s.length; ) {
    const n =
      s.charCodeAt(i + 4) +
      s.charCodeAt(i + 5) * 256 +
      s.charCodeAt(i + 6) * 65536 +
      s.charCodeAt(i + 7) * 16777216
    const end = i + 8 + n + (n % 2)
    if (end > s.length) break
    if (s.slice(i, i + 4) === 'VP8 ') {
      const size = 4 + end - i
      return btoa(
        'RIFF' +
          String.fromCharCode(size & 255, (size >>> 8) & 255, (size >>> 16) & 255, (size >>> 24) & 255) +
          'WEBP' +
          s.slice(i, end),
      )
    }
    i = end
  }
  throw Error('Unable to export the token picture.')
}
export async function picture(file: File) {
  if (
    !file ||
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    file.size > 5 * 1024 * 1024 ||
    !file.size
  )
    throw Error('Choose one PNG, JPG or WebP file up to 5 MB.')
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error('Could not decode that image.')
  })
  try {
    if (bitmap.width * bitmap.height > 24000000 || bitmap.height < 1 || bitmap.width < 1)
      throw Error('Use an image up to 24 megapixels.')
    const canvas = document.createElement('canvas')
    for (const size of sizes) {
      canvas.width = canvas.height = size
      const ctx = canvas.getContext('2d', { alpha: false })
      if (!ctx) throw Error('Canvas unavailable.')
      ctx.fillStyle = '#0a0b0c'
      ctx.fillRect(0, 0, size, size)
      const scale = size / Math.max(bitmap.width, bitmap.height)
      const w = bitmap.width * scale,
        h = bitmap.height * scale
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, (size - w) / 2, (size - h) / 2, w, h)
      for (const quality of [0.87, 0.72, 0.55]) {
        const data = canvas.toDataURL('image/webp', quality)
        if (!data.startsWith('data:image/webp;base64,'))
          throw Error('This browser cannot export WebP. Use a recent Chromium or Firefox browser.')
        const image = frame(data.split(',')[1])
        if (image.length <= 10924 && atob(image).length <= 8192) {
          normalize({ ...blank, ...defaults, image })
          return image
        }
      }
    }
    throw Error('Use a less detailed image.')
  } finally {
    bitmap.close()
  }
}
export const isProfile = (uri: string) => /^https:\/\/mki-antt\.network\/[mt]\/[A-Za-z0-9_-]{43}$/.test(uri)
export async function readProfile(uri: string, name: string, symbol: string) {
  if (!isProfile(uri)) throw Error('External metadata.')
  const r = await fetch(new URL(uri).pathname, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(15000),
  })
  if (!r.ok || !r.headers.get('content-type')?.includes('application/json'))
    throw Error('Token details unavailable. Refresh to retry.')
  const data = await r.json()
  if (data.name !== name || data.symbol !== symbol || (data.image && data.image !== uri + '.webp'))
    throw Error('Token metadata differs from the launch.')
  const links = {
    website: social('website', data.website || ''),
    twitter: social('twitter', data.twitter || ''),
    telegram: social('telegram', data.telegram || ''),
  }
  return {
    ...links,
    description: typeof data.description === 'string' ? data.description.slice(0, 280) : '',
    image: data.image ? new URL(uri).pathname + '.webp' : undefined,
  }
}
