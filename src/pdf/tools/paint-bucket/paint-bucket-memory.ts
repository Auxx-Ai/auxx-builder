/**
 * The Paint bucket's remembered values per browser: `auxx-pdf-paint-bucket` version 2 in
 * `localStorage`, the mode (Separate or Merged), Fill from, the gap (paper mm) and the last style,
 * separate from the Polygon tool's (PB9). A saved version 1 reads its Click and Drag each as
 * Separate and Drag merged as Merged; a stored value of another version, or a field that is not
 * valid, falls back to its default.
 */
import { PDF_PAINT_BUCKET } from '../../../config/pdf-policy'
import { browserStorage, readJson, writeJson } from '../../../shell/preference-values'
import { PDF_LINE_PATTERNS } from '../../../model/sketch'
import { type PdfMarkupTypeMemory, storageMarkupTypeMemory } from '../../markup-types/tool-type'
import type { PdfMarkupStyle } from '../../model/markup'
import { fillPatternErrors } from '../../model/markup-validation'
import { PAINT_BUCKET_FILL_FROM, type PaintBucketFillFrom } from './bucket-edges'

export const PDF_PAINT_BUCKET_PREFERENCE_KEY = 'auxx-pdf-paint-bucket'
export const PDF_PAINT_BUCKET_PREFERENCE_VERSION = 2
/**
 * The bucket's last markup type per document (PB8, MT9): the markup types' memory shape
 * (`auxx-pdf-markup-types` v1) under a key of its own, so a type picked for the bucket is not the
 * Polygon tool's (PB9) and the other way round.
 */
export const PDF_PAINT_BUCKET_TYPES_KEY = 'auxx-pdf-paint-bucket-types'

/**
 * The bar's modes (PB15): Separate fills each click or drag at once, Merged keeps the faces picked
 * until Enter and fills them as one polygon per touching group.
 */
export type PaintBucketMode = 'separate' | 'merged'
export const PAINT_BUCKET_MODES: readonly PaintBucketMode[] = ['separate', 'merged']

export const PAINT_BUCKET_MODE_LABELS: Readonly<
  Record<PaintBucketMode, { label: string; tooltip: string }>
> = {
  separate: {
    label: 'Separate',
    tooltip: 'Separate (M): each click or drag fills at once, a polygon per shape',
  },
  merged: {
    label: 'Merged',
    tooltip:
      'Merged (M): clicks and drags pick shapes; Enter fills them as one polygon where they touch',
  },
}

/** Version 1's modes (PB6) as version 2 reads them (PB21). */
const VERSION_1_MODES: Readonly<Record<string, PaintBucketMode>> = {
  click: 'separate',
  'drag-each': 'separate',
  'drag-merged': 'merged',
}

export interface PaintBucketOptions {
  mode: PaintBucketMode
  fillFrom: PaintBucketFillFrom
  /** Close gaps up to this, paper mm (PB12); 0 closes none. */
  gapPaperMm: number
  /** The style the bucket fills with when no type is picked (PB9). */
  style: PdfMarkupStyle
}

export interface PdfPaintBucketPreference extends PaintBucketOptions {
  version: typeof PDF_PAINT_BUCKET_PREFERENCE_VERSION
}

/** Fill on, no border, 40 % opacity, the default color (PB9). */
export const defaultPaintBucketStyle = (): PdfMarkupStyle => ({
  strokeColor: null,
  fillColor: PDF_PAINT_BUCKET.defaultColor,
  opacity: PDF_PAINT_BUCKET.defaultOpacity,
  fillOpacity: PDF_PAINT_BUCKET.defaultOpacity,
  lineWidthMm: 0.35,
  linePattern: 'solid',
})

export const defaultPaintBucketOptions = (): PaintBucketOptions => ({
  mode: 'separate',
  fillFrom: 'both',
  gapPaperMm: PDF_PAINT_BUCKET.defaultGapPaperMm,
  style: defaultPaintBucketStyle(),
})

const HEX = /^#[0-9a-f]{6}$/

function restoreStyle(value: unknown): PdfMarkupStyle {
  const out = defaultPaintBucketStyle()
  if (!value || typeof value !== 'object') return out
  const stored = value as Partial<PdfMarkupStyle>
  if (
    stored.strokeColor === null ||
    (typeof stored.strokeColor === 'string' && HEX.test(stored.strokeColor))
  )
    out.strokeColor = stored.strokeColor
  // The bucket always fills (PB9): a stored fill of none keeps the default color.
  if (typeof stored.fillColor === 'string' && HEX.test(stored.fillColor))
    out.fillColor = stored.fillColor
  if (typeof stored.opacity === 'number' && stored.opacity > 0 && stored.opacity <= 1)
    out.opacity = out.fillOpacity = stored.opacity
  // Remembered before schema 60: the fill takes `opacity`.
  if (typeof stored.fillOpacity === 'number' && stored.fillOpacity > 0 && stored.fillOpacity <= 1)
    out.fillOpacity = stored.fillOpacity
  if (
    typeof stored.lineWidthMm === 'number' &&
    Number.isFinite(stored.lineWidthMm) &&
    stored.lineWidthMm >= 0
  )
    out.lineWidthMm = stored.lineWidthMm
  if ((PDF_LINE_PATTERNS as readonly unknown[]).includes(stored.linePattern))
    out.linePattern = stored.linePattern!
  // A remembered fill pattern when it is valid.
  if (stored.fillPattern !== undefined && !fillPatternErrors(stored.fillPattern, 'it').length)
    out.fillPattern = structuredClone(stored.fillPattern)
  return out
}

/** The valid part of a stored value over the defaults. */
export function restorePaintBucketPreference(value: unknown): PaintBucketOptions {
  const out = defaultPaintBucketOptions()
  if (!value || typeof value !== 'object') return out
  const stored = value as Omit<Partial<PdfPaintBucketPreference>, 'version' | 'mode'> & {
    version?: unknown
    mode?: unknown
  }
  if (stored.version === 1) {
    const mode = VERSION_1_MODES[String(stored.mode)]
    if (mode) out.mode = mode
  } else if (stored.version !== PDF_PAINT_BUCKET_PREFERENCE_VERSION) return out
  else if (PAINT_BUCKET_MODES.includes(stored.mode as PaintBucketMode))
    out.mode = stored.mode as PaintBucketMode
  if (PAINT_BUCKET_FILL_FROM.includes(stored.fillFrom as PaintBucketFillFrom))
    out.fillFrom = stored.fillFrom!
  if (
    typeof stored.gapPaperMm === 'number' &&
    Number.isFinite(stored.gapPaperMm) &&
    stored.gapPaperMm >= 0
  )
    out.gapPaperMm = stored.gapPaperMm
  out.style = restoreStyle(stored.style)
  return out
}

/** Where the tool reads and writes its options (tests pass `memoryPaintBucketMemory`). */
export interface PdfPaintBucketMemory {
  read(): PaintBucketOptions
  write(options: PaintBucketOptions): void
}

export const appPaintBucketMemory: PdfPaintBucketMemory = {
  read: () =>
    readJson(
      browserStorage(),
      PDF_PAINT_BUCKET_PREFERENCE_KEY,
      restorePaintBucketPreference,
      defaultPaintBucketOptions,
    ),
  write: (options) =>
    writeJson(browserStorage(), PDF_PAINT_BUCKET_PREFERENCE_KEY, {
      version: PDF_PAINT_BUCKET_PREFERENCE_VERSION,
      ...options,
    } satisfies PdfPaintBucketPreference),
}

/** A memory of its own (tests). */
export function memoryPaintBucketMemory(
  initial: Partial<PaintBucketOptions> = {},
): PdfPaintBucketMemory {
  let saved: PaintBucketOptions = { ...defaultPaintBucketOptions(), ...initial }
  return {
    read: () => structuredClone(saved),
    write: (options) => {
      saved = structuredClone(options)
    },
  }
}

/** The bucket's remembered type per document (PB8), apart from the Polygon tool's. */
export const appPaintBucketTypeMemory: PdfMarkupTypeMemory = storageMarkupTypeMemory(
  browserStorage,
  PDF_PAINT_BUCKET_TYPES_KEY,
)
