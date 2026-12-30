/**
 * Decoding, scaling and encoding imported pictures (desktop app plan, D7), written once over a
 * `RasterSurfaces`: the page's canvases on the main thread (`domSurfaces`, the code the underlay
 * import ran before DT-4) or `OffscreenCanvas`es in the import worker (`offscreenSurfaces`). The
 * same steps on either give the same image.
 */
import type { PdfCanvas, PdfPageRenderer } from '../../../integrations/pdf'
import type { PdfPageSize } from '../../platform'
import {
  type EncodedRaster,
  RASTER_DECODE_ERROR,
  RASTER_ENCODE_REASON,
  type RasterEncoding,
  type RasterSize,
  rasterPixelSize,
} from '../../raster'

/** A decoded picture with its pixel size: an `ImageBitmap` or a canvas a PDF page was drawn on. */
export type Picture = ImageBitmap | PdfCanvas

/** Where pictures are drawn and encoded. */
export interface RasterSurfaces {
  /** A new canvas of `size`. */
  canvas(size: RasterSize): PdfCanvas
  /** `canvas` encoded as `mime`; rejects with `RASTER_ENCODE_REASON` when the browser gives none. */
  encode(canvas: PdfCanvas, mime: 'image/png' | 'image/jpeg', quality?: number): Promise<Uint8Array>
  /** `canvas` as a PNG `data:` URL. */
  dataUrl(canvas: PdfCanvas): Promise<string>
}

const context2d = (canvas: PdfCanvas) => {
  const context = canvas.getContext('2d') as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
  if (!context) throw new Error(RASTER_ENCODE_REASON)
  return context
}

/** The page's canvases (`toBlob`, `toDataURL`). */
export const domSurfaces: RasterSurfaces = {
  canvas(size) {
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = size.widthPx
    canvas.height = size.heightPx
    return canvas
  },
  encode(canvas, mime, quality) {
    return new Promise((resolve, reject) => {
      ;(canvas as HTMLCanvasElement).toBlob(
        (blob) => {
          // A canvas the browser cannot encode (too large for its memory) gives no blob.
          if (!blob || blob.type !== mime) reject(new Error(RASTER_ENCODE_REASON))
          else void blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject)
        },
        mime,
        quality,
      )
    })
  },
  async dataUrl(canvas) {
    return (canvas as HTMLCanvasElement).toDataURL('image/png')
  },
}

/** `OffscreenCanvas`es (`convertToBlob`), in a worker. */
export const offscreenSurfaces: RasterSurfaces = {
  canvas(size) {
    return new OffscreenCanvas(size.widthPx, size.heightPx)
  },
  async encode(canvas, mime, quality) {
    let blob: Blob
    try {
      blob = await (canvas as OffscreenCanvas).convertToBlob({ type: mime, quality })
    } catch {
      throw new Error(RASTER_ENCODE_REASON)
    }
    if (blob.type !== mime) throw new Error(RASTER_ENCODE_REASON)
    return new Uint8Array(await blob.arrayBuffer())
  },
  async dataUrl(canvas) {
    const blob = await (canvas as OffscreenCanvas).convertToBlob({ type: 'image/png' })
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return `data:image/png;base64,${btoa(binary)}`
  },
}

/** Whether this scope can draw and encode on `OffscreenCanvas`es (a 2D context, `convertToBlob`). */
export function offscreenSupported(): boolean {
  if (typeof OffscreenCanvas !== 'function') return false
  if (typeof OffscreenCanvas.prototype.convertToBlob !== 'function') return false
  try {
    return new OffscreenCanvas(1, 1).getContext('2d') !== null
  } catch {
    return false
  }
}

/** `picture` drawn at `size` on a new canvas; over white when `opaque` (JPEG has no transparency). */
function drawn(
  surfaces: RasterSurfaces,
  picture: Picture,
  size: RasterSize,
  opaque: boolean,
): PdfCanvas {
  const canvas = surfaces.canvas(size)
  const context = context2d(canvas)
  if (opaque) {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, size.widthPx, size.heightPx)
  }
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(picture, 0, 0, size.widthPx, size.heightPx)
  return canvas
}

/** Frees a scratch canvas's pixels at once instead of at the next collection. */
const release = (canvas: PdfCanvas) => {
  canvas.width = 0
  canvas.height = 0
}

/**
 * The stored image of `picture`: scaled down to `encoding.maxSidePx` on its longest side, encoded
 * as `encoding.mime`, and a PNG above `encoding.jpegAboveBytes` encoded again as JPEG.
 */
export async function encodePicture(
  surfaces: RasterSurfaces,
  picture: Picture,
  encoding: RasterEncoding,
): Promise<EncodedRaster> {
  const size = rasterPixelSize(
    { widthPx: picture.width, heightPx: picture.height },
    encoding.maxSidePx,
  )
  const quality = (mime: string) => (mime === 'image/jpeg' ? encoding.jpegQuality : undefined)
  let mime = encoding.mime
  let canvas = drawn(surfaces, picture, size, mime === 'image/jpeg')
  let bytes: Uint8Array
  try {
    bytes = await surfaces.encode(canvas, mime, quality(mime))
  } finally {
    release(canvas)
  }
  if (
    mime === 'image/png' &&
    encoding.jpegAboveBytes !== undefined &&
    bytes.byteLength > encoding.jpegAboveBytes
  ) {
    mime = 'image/jpeg'
    canvas = drawn(surfaces, picture, size, true)
    try {
      bytes = await surfaces.encode(canvas, mime, quality(mime))
    } finally {
      release(canvas)
    }
  }
  return {
    bytes,
    mime,
    ...size,
    sourceWidthPx: picture.width,
    sourceHeightPx: picture.height,
  }
}

/** An image file decoded upright (its EXIF orientation applied); the caller closes it. */
export async function decodeImage(image: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(image, { imageOrientation: 'from-image' })
  } catch {
    const error = new Error('The image could not be read.')
    error.name = RASTER_DECODE_ERROR
    throw error
  }
}

/** `ImportHost.encodeImage` over `surfaces`. */
export async function encodeImageFile(
  surfaces: RasterSurfaces,
  image: Blob,
  encoding: RasterEncoding,
): Promise<EncodedRaster> {
  const bitmap = await decodeImage(image)
  try {
    return await encodePicture(surfaces, bitmap, encoding)
  } finally {
    bitmap.close()
  }
}

/** The page operations of `PdfPages` over an open renderer and `surfaces`. */
export interface PdfPageOps {
  pageCount: number
  pageSize(page: number): Promise<PdfPageSize>
  encodePage(page: number, size: RasterSize, encoding: RasterEncoding): Promise<EncodedRaster>
  thumbnail(page: number, size: RasterSize): Promise<string>
  close(): void
}

export function pdfPagesOver(renderer: PdfPageRenderer, surfaces: RasterSurfaces): PdfPageOps {
  const render = async (page: number, size: RasterSize) => {
    const canvas = surfaces.canvas(size)
    try {
      await renderer.renderInto(page, canvas)
    } catch (error) {
      release(canvas)
      throw error
    }
    return canvas
  }
  return {
    pageCount: renderer.pageCount,
    pageSize: (page) => renderer.pageSize(page),
    async encodePage(page, size, encoding) {
      const canvas = await render(page, size)
      try {
        return await encodePicture(surfaces, canvas, encoding)
      } finally {
        release(canvas)
      }
    },
    async thumbnail(page, size) {
      const canvas = await render(page, size)
      try {
        return await surfaces.dataUrl(canvas)
      } finally {
        release(canvas)
      }
    },
    close: () => renderer.close(),
  }
}
