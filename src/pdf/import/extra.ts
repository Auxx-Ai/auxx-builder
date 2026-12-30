/**
 * The unmodeled-key split of an imported annotation (brief decision 3): which of its keys the
 * markup models (Export writes them from the markup) and which it keeps in `imported.extra`, a
 * serialized dictionary written back unchanged. Keys tied to the source file's object structure
 * (`/P`, `/AP`, `/Popup`, `/IRT`, `/StructParent` …) are never kept: Export writes its own. Also
 * whether the annotation has drawing keys we cannot draw (line styles, patterns, rich text, curves,
 * `/Shape`, a turned box), so its original appearance is kept as an asset.
 */
import type { PdfRawAnnotation } from '../../integrations/pdf/annotations'
import { EMPTY_IMPORTED_EXTRA } from '../model/imported'
import { PDF_BOX_MARKUP_KINDS, PDF_TEXT_MARKUP_KINDS, type PdfMarkupKind } from '../model/markup'
import { isMeasurementKind } from '../model/measurement'
import { ARC_BULGES_KEY } from '../model/polygon'
import { REGION_LOOP_BULGES_KEY, REGION_LOOPS_KEY } from '../model/region'
import { BLUEBEAM_HATCH_KEYS } from './hatch'
import { hasPdfReference, pdfNameToken, pdfStringToken, pdfValueToken } from './pdf-values'

/** Keys every imported markup models or that belong to the source file's structure. */
const ALWAYS_MODELED = new Set([
  // Structure: Export writes its own (or, untouched, copies the original object).
  'Type',
  'P',
  'AP',
  'AS',
  'Popup',
  'IRT',
  'RT',
  'Parent',
  'StructParent',
  'OC',
  // Review keys and style.
  'Subtype',
  'IT',
  'NM',
  'Subj',
  'T',
  'CreationDate',
  'M',
  'F',
  'C',
  'IC',
  'CA',
  'FillOpacity',
  'BS',
  'Border',
  'BE',
  'LE',
  // Geometry.
  'Rect',
  'RD',
  'L',
  'LL',
  'LLE',
  'LLO',
  'Cap',
  'CP',
  'Vertices',
  'InkList',
  'QuadPoints',
  'CL',
  // Our arcs of polylines, polygons and chain measurements (read back with `/Vertices`).
  ARC_BULGES_KEY,
  // The other loops of an area or perimeter (A10), read back with `/Vertices`.
  REGION_LOOPS_KEY,
  REGION_LOOP_BULGES_KEY,
  // Groups (`records.groups`).
  'GroupNesting',
  'GroupRotation',
  // Our markup identity: written again by every export with Auxx data.
  'AuxxId',
  'AuxxDerived',
  // A measurement's condition: written again with its condition.
  'AuxxCondition',
  'AuxxConditionName',
])

/** Keys a text kind models (its text and font). */
const TEXT_MODELED = ['Contents', 'DA', 'DS', 'Q']
/** Keys a measurement models (its value is ours, its scale a calibration, its label and depth). */
const MEASUREMENT_MODELED = [
  'Contents',
  'Measure',
  'MeasurementTypes',
  'Label',
  'Depth',
  'DepthUnit',
]

/**
 * Keys of `extra` whose value follows the markup's text or measured value: Export drops them when
 * an edit changes the text or the value (Bluebeam's `/RC` repeats `/Contents` as XHTML).
 */
export const TEXT_DEPENDENT_EXTRA_KEYS: readonly string[] = Object.freeze(['RC'])

/** Bluebeam's drawing keys our drawing has no equivalent for (B3: kept as the original look). */
const DRAWING_KEYS = ['LineStyle', 'LineStyleName', 'Pattern', 'PatternName', 'Curves', 'Shape']

export interface ExtraSplitOptions {
  /** The file has custom columns, so `/BSIColumnData` is modeled (`markup.customValues`). */
  customColumns: boolean
  /**
   * The markup's `fillPattern` models the annotation's Bluebeam hatch (`hatch.ts`): its hatch keys
   * are modeled and no longer keep the original appearance.
   */
  hatchModeled?: boolean
}

export interface ExtraSplit {
  /** The unmodeled keys as one dictionary (`<<>>` when none). */
  extra: string
  /** Unmodeled keys that could not be kept (a reference to a stream, such as a hatch tile). */
  dropped: string[]
  /** The annotation draws something we cannot: keep its original appearance (decision 3). */
  keepsAppearance: boolean
}

/** The keys `kind` models beyond `ALWAYS_MODELED`. */
function modeledKeys(kind: PdfMarkupKind, options: ExtraSplitOptions): Set<string> {
  const keys = new Set(ALWAYS_MODELED)
  if ((PDF_TEXT_MARKUP_KINDS as readonly string[]).includes(kind) || kind === 'text-markup')
    for (const key of TEXT_MODELED) keys.add(key)
  if (isMeasurementKind(kind)) for (const key of MEASUREMENT_MODELED) keys.add(key)
  // A note's icon, open state and rich text, a text markup's note's rich text: read into the markup
  // and written fresh, as is its `/Popup`.
  if (kind === 'note') keys.add('Name').add('Open').add('RC')
  if (kind === 'text-markup') keys.add('RC')
  // A link's action and destination are its `action`; `/PA` is the URI it came from; `/H` is its
  // look.
  if (kind === 'link') keys.add('A').add('Dest').add('PA').add('H')
  if (options.customColumns) keys.add('BSIColumnData')
  if (options.hatchModeled) for (const key of BLUEBEAM_HATCH_KEYS) keys.add(key)
  return keys
}

/** The value of one key that can be written into another file, or null. */
function keptValue(raw: PdfRawAnnotation, key: string): string | null {
  const serialized = raw.serialized[key]
  if (serialized === undefined) return null
  if (!hasPdfReference(serialized)) return serialized
  if (key === 'RC' && raw.richText !== null) return pdfStringToken(raw.richText)
  const plain = raw.bluebeam.keys[key]
  return plain === undefined ? null : pdfValueToken(plain)
}

/** Splits the annotation's keys for a markup of `kind`. */
export function splitExtraKeys(
  raw: PdfRawAnnotation,
  kind: PdfMarkupKind,
  options: ExtraSplitOptions,
): ExtraSplit {
  const modeled = modeledKeys(kind, options)
  const parts: string[] = []
  const dropped: string[] = []
  for (const key of raw.keys) {
    if (modeled.has(key)) continue
    const value = keptValue(raw, key)
    if (value === null) dropped.push(key)
    else parts.push(`${pdfNameToken(key)} ${value}`)
  }
  const turnedBox =
    (PDF_BOX_MARKUP_KINDS as readonly string[]).includes(kind) &&
    raw.rotationDeg !== null &&
    Math.abs(raw.rotationDeg % 360) > 1e-6
  const richText =
    raw.richText !== null && (kind === 'text-box' || kind === 'callout') && hasFormatting(raw)
  return {
    extra: parts.length ? `<< ${parts.join(' ')} >>` : EMPTY_IMPORTED_EXTRA,
    dropped,
    // A link draws nothing of its own (L1): no appearance is kept for it.
    keepsAppearance:
      kind !== 'link' &&
      (DRAWING_KEYS.some((key) => raw.keys.includes(key) && !modeled.has(key)) ||
        turnedBox ||
        richText),
  }
}

/**
 * Whether `/RC` formats its text beyond one plain style (spans with their own style, several
 * paragraphs' styles, bold or italic runs); plain rich text that only repeats `/Contents` is drawn
 * by us.
 */
function hasFormatting(raw: PdfRawAnnotation): boolean {
  const rc = raw.richText ?? ''
  const styles = new Set(
    [...rc.matchAll(/style\s*=\s*"([^"]*)"/gi)].map((m) => m[1].replace(/\s+/g, '')),
  )
  return styles.size > 1 || /<(b|i|u|strong|em|sup|sub)\b/i.test(rc)
}
