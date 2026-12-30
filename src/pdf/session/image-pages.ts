/**
 * Images as pages, the options and the layout, without pdf-lib: the page size dialog and the app
 * read these; `image-pdf.ts` writes the file.
 *
 * - Image size: the page is the image's paper size (the density its file states, else 96 dpi),
 *   kept inside PDF's page limits.
 * - A named page size: the standard sheet, turned to the image (a wide image gets a landscape
 *   page), with a margin; Fit shows the whole image inside the margins, Fill covers the area
 *   inside the margins and cuts what does not fit. Centered either way.
 * - The choice is remembered per browser (`auxx-pdf-image-pages`).
 */
import { browserStorage, readJson, writeJson } from '../../shell/preference-values'
import { MM_PER_INCH } from '../../units/length'
import { PAGE_SIZES, type PageSize } from './page-sizes'

const POINTS_PER_MM = 72 / MM_PER_INCH
/** PDF's own page limits (ISO 32000, user space units): 3 to 14,400 points (200 in). */
const MIN_POINTS = 3
const MAX_POINTS = 14_400

/** The page size choice that follows each image. */
export const IMAGE_PAGE_SIZE = 'image'
export type ImagePagePlacement = 'fit' | 'fill'

export interface ImagePagesOptions {
  /** `IMAGE_PAGE_SIZE`, or the id of one of `PAGE_SIZES`. */
  size: string
  /** How the image sits on a named page size. */
  placement: ImagePagePlacement
  /** Free space around the image on a named page size, mm. */
  marginMm: number
}

export const DEFAULT_IMAGE_PAGES_OPTIONS: Readonly<ImagePagesOptions> = Object.freeze({
  size: IMAGE_PAGE_SIZE,
  placement: 'fit',
  marginMm: 10,
})

/** The largest margin the dialog takes, mm. */
export const MAX_IMAGE_PAGE_MARGIN_MM = 100

export const IMAGE_PAGES_PREFERENCE_KEY = 'auxx-pdf-image-pages'

/** Saved options read back; anything invalid falls back field by field. */
export function restoreImagePagesOptions(value: unknown): ImagePagesOptions {
  const defaults = DEFAULT_IMAGE_PAGES_OPTIONS
  if (!value || typeof value !== 'object') return { ...defaults }
  const raw = value as Record<string, unknown>
  const known = raw.size === IMAGE_PAGE_SIZE || PAGE_SIZES.some((size) => size.id === raw.size)
  return {
    size: known ? (raw.size as string) : defaults.size,
    placement: raw.placement === 'fit' || raw.placement === 'fill' ? raw.placement : 'fit',
    marginMm:
      typeof raw.marginMm === 'number' && Number.isFinite(raw.marginMm)
        ? Math.min(MAX_IMAGE_PAGE_MARGIN_MM, Math.max(0, raw.marginMm))
        : defaults.marginMm,
  }
}

export const readImagePagesOptions = (storage = browserStorage()): ImagePagesOptions =>
  readJson(storage, IMAGE_PAGES_PREFERENCE_KEY, restoreImagePagesOptions, () => ({
    ...DEFAULT_IMAGE_PAGES_OPTIONS,
  }))
export const writeImagePagesOptions = (
  options: ImagePagesOptions,
  storage = browserStorage(),
): void => writeJson(storage, IMAGE_PAGES_PREFERENCE_KEY, options)

/** A rectangle in page points, origin lower left. */
export interface PageRect {
  x: number
  y: number
  width: number
  height: number
}

/** One image's page: its size and where the image is drawn, points. */
export interface ImagePageLayout {
  widthPt: number
  heightPt: number
  image: PageRect
  /** The area the image is cut to (Fill, where it reaches past it); null: not cut. */
  clip: PageRect | null
}

const sideMm = (size: PageSize, value: number) => (size.unit === 'in' ? value * MM_PER_INCH : value)

/** The page of an image of paper size `sizeMm` under `options`. */
export function imagePageLayout(
  sizeMm: { widthMm: number; heightMm: number },
  options: ImagePagesOptions,
): ImagePageLayout {
  const width = sizeMm.widthMm * POINTS_PER_MM
  const height = sizeMm.heightMm * POINTS_PER_MM
  const sheet = PAGE_SIZES.find((size) => size.id === options.size)
  if (!sheet) {
    // The image is the page; one too large or too small for a PDF page is scaled into its limits.
    const factor = Math.min(
      MAX_POINTS / Math.max(width, height),
      Math.max(1, MIN_POINTS / Math.min(width, height)),
    )
    const page = { widthPt: width * factor, heightPt: height * factor }
    return {
      ...page,
      image: { x: 0, y: 0, width: page.widthPt, height: page.heightPt },
      clip: null,
    }
  }
  // The sheet is turned to the image: a wide image gets a landscape page.
  const short = Math.min(sideMm(sheet, sheet.width), sideMm(sheet, sheet.height)) * POINTS_PER_MM
  const long = Math.max(sideMm(sheet, sheet.width), sideMm(sheet, sheet.height)) * POINTS_PER_MM
  const landscape = width > height
  const widthPt = landscape ? long : short
  const heightPt = landscape ? short : long
  // A margin that would leave no room is made smaller, to a tenth of the page at the least.
  const margin = Math.min(
    Math.max(0, options.marginMm) * POINTS_PER_MM,
    Math.min(widthPt, heightPt) * 0.45,
  )
  const area = {
    x: margin,
    y: margin,
    width: widthPt - 2 * margin,
    height: heightPt - 2 * margin,
  }
  const scale =
    options.placement === 'fill'
      ? Math.max(area.width / width, area.height / height)
      : Math.min(area.width / width, area.height / height)
  const image = {
    x: area.x + (area.width - width * scale) / 2,
    y: area.y + (area.height - height * scale) / 2,
    width: width * scale,
    height: height * scale,
  }
  const cut = image.width > area.width + 1e-6 || image.height > area.height + 1e-6
  return { widthPt, heightPt, image, clip: cut ? area : null }
}

/** The name of the PDF made from image files: the first file's, without its extension. */
export const imagesPdfTitle = (fileName: string | undefined): string =>
  (fileName ?? '').replace(/\.[^.]+$/, '').trim() || 'Images'
