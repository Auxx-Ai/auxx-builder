/**
 * The one way an image file comes in: the picker, a drop, a paste, Stamp from file and images as
 * pages all read a file through `importImageFile`, which tells its format, and returns the bytes to
 * store (always PNG or JPEG, so the saved shape, export and Bluebeam's `/SquareImage` stay as they
 * are), their pixel size and the paper size to place at.
 *
 * - A PNG and an upright JPEG are kept byte for byte.
 * - A JPEG with an EXIF orientation is turned once and encoded again: the browser turns it when it
 *   decodes, the frame header's pixel size and pdf-lib's `embedJpg` do not (plan gap 5).
 * - WebP, GIF (first frame), BMP, AVIF and, where the browser decodes it, HEIC are converted: to a
 *   PNG when the file states transparency (`imageStatesAlpha`), else to a JPEG. An SVG is drawn at
 *   `PDF_IMAGE.svgDpi` of its stated size into a PNG. A TIFF is converted to a PNG in plain
 *   TypeScript (`./tiff`; browsers decode no TIFF), keeping its stated density; only a TIFF that
 *   cannot be read is refused (replacing Q4's refusal).
 * - An image above `PDF_IMAGE.maxSidePx` on its longer side is made smaller (`reducedFrom` says
 *   from what, for the toast); its paper size stays that of the original.
 * - The paper size is the density the file states (PNG `pHYs`, JFIF, EXIF) when it has one, else
 *   `PDF_IMAGE.fallbackDpi`.
 *
 * Decoding and encoding are the caller's `PdfImageCodec`: the platform's `ImportHost.encodeImage`
 * (`src/platform/raster.ts`, the underlay's path) and a canvas for SVG (`./browser-codec`).
 */
import { PDF_IMAGE } from '../config/pdf-policy'
import { jpegOrientation, jpegResolutions, pngResolution } from '../platform/image-metadata'
import {
  type EncodedRaster,
  RASTER_DECODE_ERROR,
  type RasterEncoding,
  type RasterSize,
  rasterPixelSize,
} from '../platform/raster'
import { MM_PER_INCH } from '../units/length'
import { imageFileBaseName, type PdfImageMediaType } from './file-name'
import { imagePixelSize, type PdfImageInput, type PdfMarkupAssetPort } from './image-file'
import {
  IMAGE_FILE_MIME,
  type ImageFileType,
  imageFileType,
  imageStatesAlpha,
  svgSizeMm,
} from './image-type'
import { tiffToPng } from './tiff'

/** Decoding, scaling and encoding, done by the browser (tests: sharp). */
export interface PdfImageCodec {
  /** `ImportHost.encodeImage`: decoded upright, scaled down to `maxSidePx`, encoded as `mime`. */
  encodeImage(image: Blob, encoding: RasterEncoding): Promise<EncodedRaster>
  /** An SVG drawn at `size` pixels, as PNG bytes; rejects when it cannot be drawn. */
  rasterizeSvg(svg: Uint8Array, size: RasterSize): Promise<Uint8Array>
}

export interface ImagePixels {
  pixelWidth: number
  pixelHeight: number
}

/** An image ready to store and place. */
export interface ImportedImage extends ImagePixels {
  /** The bytes to store: the file's own, or the turned, converted or reduced image. */
  bytes: Uint8Array
  mediaType: PdfImageMediaType
  /** The size on paper a click places it at, mm (before fitting to the page). */
  sizeMm: { widthMm: number; heightMm: number }
  /** The format the file came in. */
  sourceType: ImageFileType
  /** The upright pixel size before it was made smaller (`PDF_IMAGE.maxSidePx`); absent: kept. */
  reducedFrom?: ImagePixels
}

export type ImageImportResult =
  | { status: 'ok'; image: ImportedImage }
  | { status: 'refused'; message: string }

export const NOT_AN_IMAGE_MESSAGE =
  'Choose an image: PNG, JPEG, WebP, GIF, BMP, AVIF, HEIC, SVG or TIFF.'
export const TIFF_MESSAGE = 'This TIFF image cannot be read. Convert it to JPEG or PNG first.'
export const HEIC_MESSAGE = 'This browser cannot read HEIC images. Convert it to JPEG or PNG first.'
export const UNREADABLE_IMAGE_MESSAGE = 'The image could not be read.'

const named = (name: string, message: string) => (name ? `${name}: ${message}` : message)

/** A stated density the import believes, dpi, else the fallback. */
const believedDpi = (stated: number | undefined): number =>
  stated !== undefined && stated >= PDF_IMAGE.dpiRange[0] && stated <= PDF_IMAGE.dpiRange[1]
    ? stated
    : PDF_IMAGE.fallbackDpi

/** The paper size of `pixels` at `dpi` along each axis, mm. */
const paperSize = (pixels: ImagePixels, xDpi: number, yDpi = xDpi) => ({
  widthMm: (pixels.pixelWidth / xDpi) * MM_PER_INCH,
  heightMm: (pixels.pixelHeight / yDpi) * MM_PER_INCH,
})

const longest = (pixels: ImagePixels) => Math.max(pixels.pixelWidth, pixels.pixelHeight)

/**
 * The paper size of a stored image's whole picture, for Reset size: the density its file states,
 * else `PDF_IMAGE.fallbackDpi`. A file the import encoded again (a turned photo, another format, a
 * reduced image) states none, so it resets to the fallback.
 */
export function storedImageSizeMm(
  bytes: Uint8Array,
  pixels: ImagePixels,
): { widthMm: number; heightMm: number } {
  const type = imageFileType(bytes)
  const stated =
    type === 'png' ? pngResolution(bytes) : type === 'jpeg' ? jpegResolutions(bytes)[0] : undefined
  return paperSize(pixels, believedDpi(stated?.xDpi), believedDpi(stated?.yDpi))
}

/** The toast of an image made smaller at import. */
export function imageReducedMessage(name: string, from: ImagePixels, to: ImagePixels): string {
  const size = (pixels: ImagePixels) =>
    `${pixels.pixelWidth.toLocaleString('en-US')} × ${pixels.pixelHeight.toLocaleString('en-US')} px`
  return named(name, `made smaller, from ${size(from)} to ${size(to)}.`)
}

/**
 * The image in `bytes` (a file named `name`, for messages) ready to store, or a refusal to show.
 */
export async function importImageFile(
  bytes: Uint8Array,
  name: string,
  codec: PdfImageCodec,
): Promise<ImageImportResult> {
  const type = imageFileType(bytes)
  if (!type) return { status: 'refused', message: named(name, NOT_AN_IMAGE_MESSAGE) }
  if (type === 'tiff') {
    const png = tiffToPng(bytes)
    if (!png) return { status: 'refused', message: named(name, TIFF_MESSAGE) }
    const result = await importImageFile(png, name, codec)
    return result.status === 'ok'
      ? { ...result, image: { ...result.image, sourceType: type } }
      : result
  }
  const unreadable = (): ImageImportResult => ({
    status: 'refused',
    message: named(name, type === 'heic' ? HEIC_MESSAGE : UNREADABLE_IMAGE_MESSAGE),
  })
  const encoding = (mime: PdfImageMediaType): RasterEncoding => ({
    maxSidePx: PDF_IMAGE.maxSidePx,
    mime,
    jpegQuality: PDF_IMAGE.jpegQuality,
  })
  /** The decoded, upright image encoded again as `mime`, placed at `dpi` of its source pixels. */
  const encoded = async (
    mime: PdfImageMediaType,
    dpi: (source: ImagePixels) => { widthMm: number; heightMm: number },
  ): Promise<ImageImportResult> => {
    let raster: EncodedRaster
    try {
      raster = await codec.encodeImage(
        new Blob([bytes.slice()], { type: IMAGE_FILE_MIME[type] }),
        encoding(mime),
      )
    } catch (error) {
      if (error instanceof Error && error.name === RASTER_DECODE_ERROR) return unreadable()
      return { status: 'refused', message: named(name, String((error as Error)?.message ?? error)) }
    }
    const source = { pixelWidth: raster.sourceWidthPx, pixelHeight: raster.sourceHeightPx }
    const stored = { pixelWidth: raster.widthPx, pixelHeight: raster.heightPx }
    return {
      status: 'ok',
      image: {
        bytes: raster.bytes,
        mediaType: raster.mime,
        ...stored,
        sizeMm: dpi(source),
        sourceType: type,
        ...(longest(source) > longest(stored) ? { reducedFrom: source } : {}),
      },
    }
  }

  if (type === 'png' || type === 'jpeg') {
    const header = imagePixelSize(bytes)
    if (!header) return unreadable()
    const turned = type === 'jpeg' && (jpegOrientation(bytes) ?? 1) !== 1
    const stated = type === 'png' ? pngResolution(bytes) : jpegResolutions(bytes)[0]
    const xDpi = believedDpi(stated?.xDpi)
    const yDpi = believedDpi(stated?.yDpi)
    if (!turned && longest(header) <= PDF_IMAGE.maxSidePx)
      return {
        status: 'ok',
        image: {
          bytes,
          mediaType: header.mediaType,
          pixelWidth: header.pixelWidth,
          pixelHeight: header.pixelHeight,
          sizeMm: paperSize(header, xDpi, yDpi),
          sourceType: type,
        },
      }
    // Orientations 5 to 8 show the picture with its sides swapped, and its densities with them.
    const swapped = turned && (jpegOrientation(bytes) ?? 1) >= 5
    return encoded(header.mediaType, (source) =>
      swapped ? paperSize(source, yDpi, xDpi) : paperSize(source, xDpi, yDpi),
    )
  }

  if (type === 'svg') {
    const sizeMm = svgSizeMm(bytes)
    const full = {
      widthPx: Math.max(1, Math.round((sizeMm.widthMm / MM_PER_INCH) * PDF_IMAGE.svgDpi)),
      heightPx: Math.max(1, Math.round((sizeMm.heightMm / MM_PER_INCH) * PDF_IMAGE.svgDpi)),
    }
    const size = rasterPixelSize(full, PDF_IMAGE.maxSidePx)
    try {
      const png = await codec.rasterizeSvg(bytes, size)
      return {
        status: 'ok',
        image: {
          bytes: png,
          mediaType: 'image/png',
          pixelWidth: size.widthPx,
          pixelHeight: size.heightPx,
          sizeMm,
          sourceType: type,
          ...(size.widthPx < full.widthPx || size.heightPx < full.heightPx
            ? { reducedFrom: { pixelWidth: full.widthPx, pixelHeight: full.heightPx } }
            : {}),
        },
      }
    } catch {
      return unreadable()
    }
  }

  return encoded(imageStatesAlpha(bytes, type) ? 'image/png' : 'image/jpeg', (source) =>
    paperSize(source, PDF_IMAGE.fallbackDpi),
  )
}

/** A stored image ready for `pdfImageTool`, with what the import changed (for a toast). */
export interface StoredImage {
  image: PdfImageInput
  /** The file's name (messages). */
  name: string
  /** The toast of an image made smaller at import, or null. */
  notice: string | null
}

/**
 * An image file read by `importImageFile` and stored through `port`; refused (a message) when it
 * is no image the import reads.
 */
export async function storeImageFile(
  port: PdfMarkupAssetPort,
  bytes: Uint8Array,
  name: string,
  codec: PdfImageCodec,
): Promise<({ status: 'ok' } & StoredImage) | { status: 'refused'; message: string }> {
  const imported = await importImageFile(bytes, name, codec)
  if (imported.status === 'refused') return imported
  const { image } = imported
  const { id } = await port.putAsset(image.bytes, image.mediaType)
  const fileName = imageFileBaseName(name)
  return {
    status: 'ok',
    image: {
      assetId: id,
      mediaType: image.mediaType,
      pixelWidth: image.pixelWidth,
      pixelHeight: image.pixelHeight,
      sizeMm: image.sizeMm,
      // The file's base name, saved on the markup (a paste's caller leaves it out).
      ...(fileName ? { fileName } : {}),
    },
    name,
    notice: image.reducedFrom ? imageReducedMessage(name, image.reducedFrom, image) : null,
  }
}
