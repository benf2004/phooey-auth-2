import jsQR from 'jsqr'
import { parseLines } from './portable.js'

function dimensions(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    bytes.length >= 24 &&
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(12) === 0x49484452
  )
    return [view.getUint32(16), view.getUint32(20)]
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2
    while (at + 9 < bytes.length && bytes[at] === 0xff) {
      while (bytes[at] === 0xff) at++
      const marker = bytes[at++]
      if (at + 7 > bytes.length || marker === 0xda || marker === 0xd9) break
      const length = view.getUint16(at)
      if (length < 2 || at + length > bytes.length) break
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 7)
        return [view.getUint16(at + 5), view.getUint16(at + 3)]
      at += length
    }
  }
  throw Error('Choose a valid PNG or JPEG image.')
}

export async function readSetupImage(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  try {
    const [w, h] = dimensions(bytes)
    if (!w || !h || w * h > 16000000) throw Error('Choose an image of 16 megapixels or less.')
  } finally {
    bytes.fill(0)
  }
  const image = await createImageBitmap(file).catch(() => {
    throw Error('Choose a readable PNG or JPEG image.')
  })
  try {
    return decode(image, image.width, image.height, 2048)
  } finally {
    image.close()
  }
}

export function readCameraFrame(video) {
  return decode(video, video.videoWidth, video.videoHeight, 960, true)
}

class SetupError extends Error {
  name = 'SetupError'
}

function decode(image, w, h, limit, scanning = false) {
  const canvas = document.createElement('canvas')
  let pixels
  try {
    const scale = Math.min(1, limit / Math.max(w, h))
    const width = (canvas.width = Math.max(1, Math.round(w * scale)))
    const height = (canvas.height = Math.max(1, Math.round(h * scale)))
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(image, 0, 0, width, height)
    pixels = ctx.getImageData(0, 0, width, height).data
    const first = jsQR(pixels, width, height)
    if (!first?.data && scanning) return null
    if (!first?.data)
      throw Error('No readable QR code found. Choose a clear image with only one QR code.')
    // Remove the first symbol and check for another before showing a review.
    const { topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner } = first.location
    ctx.beginPath()
    for (const { x, y } of [topLeftCorner, topRightCorner, bottomRightCorner, bottomLeftCorner])
      ctx.lineTo(x, y)
    ctx.closePath()
    ctx.fill()
    pixels.fill(0)
    pixels = ctx.getImageData(0, 0, width, height).data
    if (jsQR(pixels, width, height))
      throw new SetupError(
        scanning ? 'Show only one QR code at a time.' : 'Choose an image with only one QR code.',
      )
    try {
      const entries = parseLines(first.data)
      if (entries.length !== 1) throw Error()
      return entries[0]
    } catch {
      throw new SetupError(
        'This QR code needs to contain one TOTP setup link. Check the service’s two-factor settings.',
      )
    }
  } finally {
    pixels?.fill(0)
    canvas.width = 0
  }
}
