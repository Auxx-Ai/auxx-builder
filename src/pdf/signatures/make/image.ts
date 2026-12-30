/**
 * An image mark (Image, Storage size): a photo or scan of a signature on paper becomes a small
 * transparent PNG. The paper (near-white) is made transparent by the Threshold, the picture is
 * cropped to the ink and scaled down to a size cap, and the PNG is scaled down further until its
 * base64 text fits `SIGNATURE_IMAGE_MAX_BASE64_CHARS`, as `localStorage` is small. The ink keeps
 * its colors.
 *
 * The first part works on plain RGBA pixel arrays and runs anywhere. The browser part at the end
 * (decoding a file, encoding a PNG) needs a canvas and is not covered by the unit tests.
 */
import { SIGNATURE_IMAGE_MAX_BASE64_CHARS } from '../model'

/** RGBA pixels, four bytes each, rows from the top (as `ImageData`); alpha is not premultiplied. */
export interface SignaturePixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

/** The largest cleaned picture, pixels: about 300 dpi at the size a signature is placed. */
export const SIGNATURE_IMAGE_MAX_WIDTH = 600
export const SIGNATURE_IMAGE_MAX_HEIGHT = 200

/**
 * The Threshold slider's range and start. The threshold is a lightness in percent (0 black, 100
 * white): a pixel at least as light becomes transparent, so a lower threshold removes more.
 */
export const SIGNATURE_IMAGE_THRESHOLD_MIN = 0
export const SIGNATURE_IMAGE_THRESHOLD_MAX = 100
export const SIGNATURE_IMAGE_DEFAULT_THRESHOLD = 70

/**
 * The soft edge below the threshold, percent of lightness: a pixel this much darker than the
 * threshold is fully kept, and one between fades, so the antialiased rim of the ink keeps partial
 * alpha instead of a jagged cut.
 */
export const SIGNATURE_IMAGE_SOFT_EDGE = 20

/** Alpha below this (of 255) is not ink when cropping: faint paper grain does not widen the box. */
const INK_ALPHA = 16

/** How much of a pixel the threshold keeps, 0 to 1, by its lightness over white paper (0..255). */
function kept(lightness: number, threshold: number): number {
  const cut = (Math.min(Math.max(threshold, 0), 100) / 100) * 255
  const soft = (SIGNATURE_IMAGE_SOFT_EDGE / 100) * 255
  return Math.min(Math.max((cut - lightness) / soft, 0), 1)
}

/**
 * The pixels scaled to `width` by `height` by averaging the source pixels under each new one
 * (weighted by alpha, so transparent pixels lend no color). For scaling down.
 */
export function scaleSignaturePixels(
  pixels: Readonly<SignaturePixels>,
  width: number,
  height: number,
): SignaturePixels {
  const out = new Uint8ClampedArray(width * height * 4)
  const stepX = pixels.width / width
  const stepY = pixels.height / height
  for (let y = 0; y < height; y++) {
    const top = y * stepY
    const bottom = Math.min(pixels.height, top + stepY)
    for (let x = 0; x < width; x++) {
      const left = x * stepX
      const right = Math.min(pixels.width, left + stepX)
      let weight = 0
      let alpha = 0
      let red = 0
      let green = 0
      let blue = 0
      for (let sy = Math.floor(top); sy < bottom; sy++) {
        const coveredY = Math.min(sy + 1, bottom) - Math.max(sy, top)
        for (let sx = Math.floor(left); sx < right; sx++) {
          const covered = coveredY * (Math.min(sx + 1, right) - Math.max(sx, left))
          const i = (sy * pixels.width + sx) * 4
          const a = pixels.data[i + 3] * covered
          weight += covered
          alpha += a
          red += pixels.data[i] * a
          green += pixels.data[i + 1] * a
          blue += pixels.data[i + 2] * a
        }
      }
      const o = (y * width + x) * 4
      if (alpha > 0 && weight > 0) {
        out[o] = red / alpha
        out[o + 1] = green / alpha
        out[o + 2] = blue / alpha
        out[o + 3] = alpha / weight
      }
    }
  }
  return { data: out, width, height }
}

/** The pixels scaled down, aspect kept, to fit `maxWidth` by `maxHeight`; never scaled up. */
function fitted(pixels: SignaturePixels, maxWidth: number, maxHeight: number): SignaturePixels {
  const factor = Math.min(1, maxWidth / pixels.width, maxHeight / pixels.height)
  if (factor >= 1) return pixels
  return scaleSignaturePixels(
    pixels,
    Math.max(1, Math.round(pixels.width * factor)),
    Math.max(1, Math.round(pixels.height * factor)),
  )
}

/**
 * The cleaned picture of a signature, or null when the threshold leaves no ink: pixels at least as
 * light as `threshold` (percent of lightness, see `SIGNATURE_IMAGE_DEFAULT_THRESHOLD`) made
 * transparent with a soft edge, cropped to the ink, and scaled down to fit
 * `SIGNATURE_IMAGE_MAX_WIDTH` by `SIGNATURE_IMAGE_MAX_HEIGHT`. A pixel's lightness is taken over
 * white paper, so a picture that is already transparent stays so. The source is not changed.
 */
export function cleanSignaturePixels(
  pixels: Readonly<{ data: ArrayLike<number>; width: number; height: number }>,
  threshold: number,
): SignaturePixels | null {
  const { data, width, height } = pixels
  if (!(width > 0) || !(height > 0) || data.length < width * height * 4) return null
  const alphas = new Uint8ClampedArray(width * height)
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const opacity = data[i + 3] / 255
      const lightness =
        (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) * opacity +
        255 * (1 - opacity)
      const alpha = Math.round(data[i + 3] * kept(lightness, threshold))
      alphas[y * width + x] = alpha
      if (alpha < INK_ALPHA) continue
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
  if (maxX < 0) return null

  const cropWidth = maxX - minX + 1
  const cropHeight = maxY - minY + 1
  const cropped = new Uint8ClampedArray(cropWidth * cropHeight * 4)
  for (let y = 0; y < cropHeight; y++)
    for (let x = 0; x < cropWidth; x++) {
      const from = (y + minY) * width + (x + minX)
      const alpha = alphas[from]
      if (!alpha) continue
      const o = (y * cropWidth + x) * 4
      cropped[o] = data[from * 4]
      cropped[o + 1] = data[from * 4 + 1]
      cropped[o + 2] = data[from * 4 + 2]
      cropped[o + 3] = alpha
    }
  return fitted(
    { data: cropped, width: cropWidth, height: cropHeight },
    SIGNATURE_IMAGE_MAX_WIDTH,
    SIGNATURE_IMAGE_MAX_HEIGHT,
  )
}

/** Bytes as base64 text (no data URL prefix). */
export function bytesToBase64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

/** The bytes of base64 text, or null when it is not base64. */
export function base64ToBytes(base64: string): Uint8Array | null {
  try {
    const text = atob(base64)
    const bytes = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

/** The picture types an image mark is made from. */
export type SignatureImageType = 'image/png' | 'image/jpeg'

/** What the dialog says when a file is neither. */
export const SIGNATURE_IMAGE_TYPE_MESSAGE = 'Choose a PNG or JPEG picture.'

/** The type of a picture file by its first bytes (a file's name or stated type may be wrong). */
export function signatureImageType(head: Uint8Array): SignatureImageType | null {
  const starts = (bytes: readonly number[]) => bytes.every((byte, i) => head[i] === byte)
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg'
  return null
}

/** A mark's picture as saved (`PdfSignatureMark` of kind `image`, without the kind). */
export interface SignaturePng {
  /** Base64, no data URL prefix. */
  png: string
  pixelWidth: number
  pixelHeight: number
}

/**
 * The picture as a PNG whose base64 text fits `SIGNATURE_IMAGE_MAX_BASE64_CHARS`: encoded with
 * `encode`, and scaled down from the given pixels and encoded again while it is too long. Throws
 * when no size fits.
 */
export async function fitSignaturePng(
  pixels: Readonly<SignaturePixels>,
  encode: (pixels: Readonly<SignaturePixels>) => Promise<Uint8Array>,
): Promise<SignaturePng> {
  let current = pixels
  for (;;) {
    const png = bytesToBase64(await encode(current))
    if (png.length <= SIGNATURE_IMAGE_MAX_BASE64_CHARS)
      return { png, pixelWidth: current.width, pixelHeight: current.height }
    // A PNG's size follows its area: aim a little under the cap, a step of 15 % at least.
    const factor = Math.min(0.85, Math.sqrt((0.9 * SIGNATURE_IMAGE_MAX_BASE64_CHARS) / png.length))
    const width = Math.max(1, Math.round(current.width * factor))
    const height = Math.max(1, Math.round(current.height * factor))
    if (width === current.width && height === current.height)
      throw new Error('The picture could not be made small enough to save.')
    current = scaleSignaturePixels(pixels, width, height)
  }
}

// The browser part: a canvas decodes and encodes. Not run by the unit tests.

/** The longest side a picture is read at before cleaning, pixels (the slider reruns the cleanup). */
export const SIGNATURE_IMAGE_READ_MAX_SIDE = 1600

type Canvas = HTMLCanvasElement | OffscreenCanvas

function canvasOf(width: number, height: number) {
  let canvas: Canvas
  if (typeof OffscreenCanvas === 'function') canvas = new OffscreenCanvas(width, height)
  else {
    canvas = globalThis.document.createElement('canvas')
    canvas.width = width
    canvas.height = height
  }
  const context = canvas.getContext('2d', { willReadFrequently: true }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
  if (!context) throw new Error('The picture could not be read.')
  return { canvas, context }
}

/**
 * The pixels of a PNG or JPEG file, upright (its EXIF orientation applied) and scaled down to
 * `SIGNATURE_IMAGE_READ_MAX_SIDE`. Throws `SIGNATURE_IMAGE_TYPE_MESSAGE` for another file type and
 * a readable message for a picture the browser cannot decode.
 */
export async function readSignatureImageFile(file: Blob): Promise<SignaturePixels> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  if (!signatureImageType(head)) throw new Error(SIGNATURE_IMAGE_TYPE_MESSAGE)
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('The picture could not be read.')
  }
  try {
    const factor = Math.min(
      1,
      SIGNATURE_IMAGE_READ_MAX_SIDE / Math.max(bitmap.width, bitmap.height),
    )
    const width = Math.max(1, Math.round(bitmap.width * factor))
    const height = Math.max(1, Math.round(bitmap.height * factor))
    const { context } = canvasOf(width, height)
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, width, height)
    return { data: context.getImageData(0, 0, width, height).data, width, height }
  } finally {
    bitmap.close()
  }
}

/** The pixels encoded as PNG on a canvas. */
async function encodePng(pixels: Readonly<SignaturePixels>): Promise<Uint8Array> {
  const { canvas, context } = canvasOf(pixels.width, pixels.height)
  const image = context.createImageData(pixels.width, pixels.height)
  image.data.set(pixels.data)
  context.putImageData(image, 0, 0)
  const blob =
    'convertToBlob' in canvas
      ? await canvas.convertToBlob({ type: 'image/png' })
      : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('The picture could not be saved.')
  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * The cleaned picture (`cleanSignaturePixels`) as the PNG an image mark saves, scaled down further
 * when its PNG is over the storage cap (`fitSignaturePng`).
 */
export function signaturePng(pixels: Readonly<SignaturePixels>): Promise<SignaturePng> {
  return fitSignaturePng(pixels, encodePng)
}
