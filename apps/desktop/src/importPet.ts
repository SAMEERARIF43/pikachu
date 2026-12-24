import type { ImagePet } from './pack'

const maxBytes = 2 * 1024 * 1024
const invalid = 'Choose a valid PNG, WebP or static SVG image.'
const elements = new Set('svg g path rect circle ellipse line polygon polyline title desc'.split(' '))
const attributes = new Set(
  'xmlns viewBox width height x y x1 y1 x2 y2 cx cy r rx ry d points fill stroke stroke-width stroke-linecap stroke-linejoin stroke-opacity stroke-miterlimit fill-opacity fill-rule transform opacity preserveAspectRatio'.split(
    ' ',
  ),
)

// Accept a small passive SVG subset only. Never mount uploaded markup in the app.
function staticSvg(text: string) {
  if (/<!|<\?(?!xml\s)/i.test(text)) throw Error(invalid)
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const nodes = doc.querySelectorAll('*')
  if (doc.documentElement.tagName !== 'svg' || nodes.length > 2000) throw Error(invalid)
  for (const el of nodes) {
    if (el.namespaceURI !== 'http://www.w3.org/2000/svg' || !elements.has(el.tagName))
      throw Error(invalid)
    for (const { name, value } of el.attributes) {
      if (!attributes.has(name)) throw Error(invalid)
      if (name === 'fill' || name === 'stroke') {
        if (!/^(#[a-f\d]{3,8}|[a-z]+|rgba?\([\d.,% ]+\))$/i.test(value)) throw Error(invalid)
      }
    }
  }
  const root = doc.documentElement
  for (const name of ['width', 'height']) {
    const value = root.getAttribute(name)
    if (value && !/^(?:[0-9]+(?:\.[0-9]+)?(?:px)?|100%)$/.test(value)) throw Error(invalid)
    if (value && parseFloat(value) > 8192) throw Error(invalid)
  }
  return new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' })
}

function checkSize(width: number, height: number) {
  if (!width || !height || width > 8192 || height > 8192 || width * height > 16777216)
    throw Error('Choose an image up to 16 megapixels and 8192 pixels per side.')
}

// Preflight the dimensions before allocating a full bitmap. The browser
// decoder still validates the file and we check its actual dimensions again.
function checkRaster(data: string, png: boolean) {
  if (data.length < 30) throw Error(invalid)
  const header = new DataView(Uint8Array.from(data.slice(0, 30), (c) => c.charCodeAt(0)).buffer)
  if (png) {
    if (!data.startsWith('\x89PNG\r\n\x1a\n') || data.slice(12, 16) !== 'IHDR') throw Error(invalid)
    return checkSize(header.getUint32(16), header.getUint32(20))
  }
  if (!data.startsWith('RIFF') || data.slice(8, 12) !== 'WEBP') throw Error(invalid)
  switch (data.slice(12, 16)) {
    case 'VP8 ':
      return checkSize(header.getUint16(26, true) & 0x3fff, header.getUint16(28, true) & 0x3fff)
    case 'VP8L': {
      const packed = header.getUint32(21, true)
      return checkSize((packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1)
    }
    case 'VP8X': {
      const u24 = (offset: number) =>
        header.getUint16(offset, true) + header.getUint8(offset + 2) * 65536
      return checkSize(u24(24) + 1, u24(27) + 1)
    }
    default:
      throw Error(invalid)
  }
}

function dataUrl(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(Error(invalid))
    reader.readAsDataURL(file)
  })
}

export async function importImage(file: File) {
  if (file.size > maxBytes) throw Error('Choose an image up to 2 MB.')
  const ext = file.name.split('.').pop()?.toLowerCase()
  if (
    !file.size ||
    !['png', 'webp', 'svg'].includes(ext ?? '') ||
    file.type !== (ext === 'svg' ? 'image/svg+xml' : 'image/' + ext)
  )
    throw Error(invalid)
  let url = await dataUrl(file)
  const bytes = atob(url.slice(url.indexOf(',') + 1))
  if (ext === 'svg') {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(bytes, (c) => c.charCodeAt(0)),
    )
    url = await dataUrl(staticSvg(text))
  } else checkRaster(bytes, ext === 'png')
  const image = new Image()
  image.src = url
  try {
    await image.decode()
  } catch {
    throw Error(invalid)
  }
  const { naturalWidth: w, naturalHeight: h } = image
  checkSize(w, h)
  // Keep transparency, remove animation and metadata, bound local storage use.
  const scale = Math.min(1, 384 / Math.max(w, h))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * scale))
  canvas.height = Math.max(1, Math.round(h * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error(invalid)
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}

const libraryKey = 'pebble.customPets'
export function readLibrary(): ImagePet[] {
  try {
    const pets: ImagePet[] = JSON.parse(localStorage.getItem(libraryKey) ?? '[]')
    return pets.filter(
      (p) =>
        p &&
        typeof p.name === 'string' &&
        typeof p.src === 'string' &&
        p.src.length < 1000000 &&
        typeof p.id === 'string' &&
        p.id.startsWith('custom:') &&
        /^#[a-f\d]{6}$/i.test(p.accent) &&
        /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(p.src),
    )
  } catch {
    return []
  }
}
export function saveLibrary(pets: ImagePet[]) {
  localStorage.setItem(libraryKey, JSON.stringify(pets))
}
