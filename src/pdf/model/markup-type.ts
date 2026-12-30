/**
 * Markup types (PDF schema 43): named styles for plain markups in `records.markupTypes`, one list
 * per kind as measurement types. Unlike measurement types none is seeded (MT7): an untyped markup
 * is valid and is what every tool draws until a type is picked.
 *
 * The chain is system defaults (`DEFAULT_MARKUP_STYLE` and the kind's defaults) → the type (only
 * what it sets) → the markup's own values (MT3). As for measurements, a typed markup's `subject`,
 * `style` and the kind's style fields of its geometry hold the **values in force**, so drawing,
 * hits, batching and export read them unchanged; `markupTypeId` names the type and `ownStyle` the
 * fields the markup sets itself. The command funnel keeps them in step (`reconcileMarkupTypes`,
 * `src/pdf/commands/markup-types.ts`).
 */
import {
  DEFAULT_CLOUD_ARC_LENGTH_MM,
  DEFAULT_MARKUP_STYLE,
  DEFAULT_TEXT_PADDING_MM,
  defaultLineEnds,
  leaderEndOf,
  lineEndSizesOf,
  savedLineEndSizes,
  type PdfFillPattern,
  type PdfLineEnd,
  type PdfLineEnds,
  type PdfLineEndSizes,
  type PdfMarkup,
  type PdfLabelFont,
  type PdfMarkupFont,
  type PdfMarkupKind,
  type PdfMarkupStyle,
  type PdfTextFrameGeometry,
  type PdfTextMarkupVariant,
  type PdfTextVerticalAlign,
} from './markup'
import { PDF_LABELED_PLAIN_KINDS, type PdfLabelLeader } from './label-text'
import {
  DEFAULT_PICTURE_COLORS,
  normalizePictureColors,
  type PdfPictureColors,
} from '../color-processing/colors'
import { applyMarkupFont, applyMarkupPadding } from '../markups/apply-font'
import { normalLabelFont } from './label-font'
import { stampTakesColors } from './stamp'

/** The kinds that take a markup type (MT1): every plain kind but links, images and zones. */
export const PDF_TYPED_MARKUP_KINDS = [
  'pen',
  'highlighter',
  'text-markup',
  'line',
  'arrow',
  'polyline',
  'polygon',
  'rectangle',
  'ellipse',
  'cloud',
  'text-box',
  'callout',
  'note',
  'stamp',
] as const satisfies readonly PdfMarkupKind[]
export type PdfTypedMarkupKind = (typeof PDF_TYPED_MARKUP_KINDS)[number]

export const isTypedMarkupKind = (kind: string): kind is PdfTypedMarkupKind =>
  (PDF_TYPED_MARKUP_KINDS as readonly string[]).includes(kind)

/** The style fields a markup type sets (MT8): `PdfMarkupStyle`'s, the font as one value. */
export const MARKUP_TYPE_STYLE_FIELDS = [
  'strokeColor',
  'fillColor',
  'opacity',
  // Schema 60: a type without it gives its fill the system default.
  'fillOpacity',
  'lineWidthMm',
  'linePattern',
  'font',
  // Schema 45: absent in force means no pattern.
  'fillPattern',
  // Notes (schema 50): the icon and the popup's paper.
  'noteIcon',
  'popupColor',
] as const satisfies readonly (keyof PdfMarkupStyle)[]
export type PdfMarkupTypeStyleField = (typeof MARKUP_TYPE_STYLE_FIELDS)[number]

/**
 * The kind's own style fields (MT8), saved on the markup's geometry; `variant`, `cloudy`,
 * `paddingMm` and `verticalAlign` from schema 53. A text markup's variant first: it changes the
 * look most (the plan's Risks).
 */
export const MARKUP_TYPE_KIND_FIELDS = [
  'variant',
  'lineEnds',
  // PDF schema 93 (ES10): the ends' sizes beside their shapes.
  'endSizesMm',
  'cloudy',
  'arcLengthMm',
  'leaderEnd',
  'leaderEndSizeMm',
  'paddingMm',
  'verticalAlign',
] as const
export type PdfMarkupTypeKindField = (typeof MARKUP_TYPE_KIND_FIELDS)[number]

/**
 * One value of the chain, as `ownStyle` and Reset to type name it; `labelText` (schema 48) and
 * `labelFont` (schema 53; whole, as `font`) on the labelled kinds only (`PDF_LABELED_PLAIN_KINDS`);
 * `pictureColors` (schema 55; whole) on stamps, kept on the snapshots among them
 * (`stampTakesColors`).
 */
export type PdfMarkupTypeField =
  | 'subject'
  | PdfMarkupTypeStyleField
  | PdfMarkupTypeKindField
  | 'pictureColors'
  | 'labelText'
  | 'labelFont'

/** The kind's own style values of a type: only what it sets. */
export interface PdfMarkupTypeKindStyle {
  /** Text markups: highlight, underline or strikeout (schema 53); absent: highlight. */
  variant?: PdfTextMarkupVariant
  /** Lines and arrows: `[start, end]`. */
  lineEnds?: PdfLineEnds
  /**
   * Lines and arrows: the ends' sizes, paper mm, `[start, end]`, null for Auto (schema 93); absent:
   * both Auto. Never saved as `[null, null]`.
   */
  endSizesMm?: PdfLineEndSizes
  /** Rectangles and ellipses: drawn as a cloud (schema 53); absent: not. */
  cloudy?: boolean
  /** Clouds, rectangles and ellipses (when cloudy): the scallop chord, mm (> 0). */
  arcLengthMm?: number
  /** Text boxes and callouts: the shape at every leader tip. */
  leaderEnd?: PdfLineEnd
  /** Text boxes and callouts: the leader end's size, paper mm (schema 93); absent: Auto. */
  leaderEndSizeMm?: number
  /** Text boxes and callouts: space between the edge and the text, mm (≥ 0; schema 53). */
  paddingMm?: number
  /** Text boxes and callouts: where the text sits in a taller box (schema 53); absent: top. */
  verticalAlign?: PdfTextVerticalAlign
}

/** A named markup type of one kind (MT8): never geometry, text or comments. */
export interface PdfMarkupType {
  id: string
  kind: PdfTypedMarkupKind
  /** Not blank; unique within its kind (trimmed, case-insensitive). */
  name: string
  /** The followers' subject; absent: the type's name (MT10). */
  subject?: string
  /** Only what the type sets; a font for text boxes, callouts and notes, an icon and popup color for notes. */
  style: Partial<PdfMarkupStyle>
  /** Only what it sets; absent: none. */
  kindStyle?: PdfMarkupTypeKindStyle
  /**
   * The followers' label (schema 48), text with references (`label-text.ts`); labelled kinds only.
   * Absent or empty: no label.
   */
  labelText?: string
  /** When a moved label draws its leader (LB19, schema 48); labelled kinds only; absent: `away`. */
  labelLeader?: PdfLabelLeader
  /**
   * The color mode of the snapshots that follow this type (a "Red overlay" type; schema 52); stamp
   * types only. A chain field from schema 55: kept in step on the followers, unless Colors… made a
   * snapshot's its own. Absent: the default (`DEFAULT_PICTURE_COLORS`).
   */
  pictureColors?: PdfPictureColors
  /**
   * The followers' label font (schema 53); labelled kinds only. Absent: `DEFAULT_LABEL_FONT`.
   */
  labelFont?: PdfLabelFont
}

/** The kinds each kind field applies to. */
const KIND_FIELD_KINDS: Readonly<Record<PdfMarkupTypeKindField, readonly PdfTypedMarkupKind[]>> =
  Object.freeze({
    variant: ['text-markup'],
    lineEnds: ['line', 'arrow'],
    endSizesMm: ['line', 'arrow'],
    cloudy: ['rectangle', 'ellipse'],
    arcLengthMm: ['cloud', 'rectangle', 'ellipse'],
    leaderEnd: ['text-box', 'callout'],
    leaderEndSizeMm: ['text-box', 'callout'],
    paddingMm: ['text-box', 'callout'],
    verticalAlign: ['text-box', 'callout'],
  })
const FONT_KINDS: readonly PdfTypedMarkupKind[] = ['text-box', 'callout', 'note']
/** The fields only notes take (N13). */
const NOTE_FIELDS: readonly PdfMarkupTypeField[] = ['noteIcon', 'popupColor']
/** The typed kinds that fill a closed outline (`PDF_FILL_PATTERN_KINDS`). */
const FILL_PATTERN_TYPED_KINDS: readonly PdfTypedMarkupKind[] = [
  'polygon',
  'rectangle',
  'ellipse',
  'cloud',
]

/** Whether a field applies to markups of `kind`. */
export function markupTypeFieldApplies(
  kind: PdfTypedMarkupKind,
  field: PdfMarkupTypeField,
): boolean {
  if (field === 'font') return FONT_KINDS.includes(kind)
  if (NOTE_FIELDS.includes(field)) return kind === 'note'
  if (field === 'fillPattern') return FILL_PATTERN_TYPED_KINDS.includes(kind)
  if (field === 'pictureColors') return kind === 'stamp'
  if (field === 'labelText' || field === 'labelFont')
    return (PDF_LABELED_PLAIN_KINDS as readonly string[]).includes(kind)
  if ((MARKUP_TYPE_KIND_FIELDS as readonly string[]).includes(field))
    return KIND_FIELD_KINDS[field as PdfMarkupTypeKindField].includes(kind)
  return true
}

/** Every chain field of `kind`, in the order the dialog and the Inspector list them. */
export function markupTypeFields(kind: PdfTypedMarkupKind): PdfMarkupTypeField[] {
  return (
    [
      'subject',
      ...MARKUP_TYPE_STYLE_FIELDS,
      ...MARKUP_TYPE_KIND_FIELDS,
      'pictureColors',
      'labelText',
      'labelFont',
    ] as const
  ).filter((field) => markupTypeFieldApplies(kind, field))
}

/** The names of the chain fields in the Inspector and the dialog. */
export const MARKUP_TYPE_FIELD_LABELS: Readonly<Record<PdfMarkupTypeField, string>> = Object.freeze(
  {
    subject: 'Subject',
    strokeColor: 'Color',
    fillColor: 'Fill',
    opacity: 'Opacity',
    fillOpacity: 'Fill opacity',
    lineWidthMm: 'Line width',
    linePattern: 'Line style',
    font: 'Font',
    fillPattern: 'Pattern',
    noteIcon: 'Icon',
    popupColor: 'Popup color',
    variant: 'Type',
    lineEnds: 'Line ends',
    endSizesMm: 'End sizes',
    cloudy: 'Cloudy',
    arcLengthMm: 'Arc size',
    leaderEnd: 'Leader end',
    leaderEndSizeMm: 'Leader end size',
    paddingMm: 'Padding',
    verticalAlign: 'Vertical alignment',
    pictureColors: 'Colors',
    labelText: 'Label',
    labelFont: 'Label font',
  },
)

/** The display names of the typed kinds (the dialog's list headings). */
export const TYPED_MARKUP_KIND_LABELS: Readonly<Record<PdfTypedMarkupKind, string>> = Object.freeze(
  {
    pen: 'Pen',
    highlighter: 'Highlighter',
    'text-markup': 'Text markup',
    line: 'Line',
    arrow: 'Arrow',
    polyline: 'Polyline',
    polygon: 'Polygon',
    rectangle: 'Rectangle',
    ellipse: 'Ellipse',
    cloud: 'Cloud',
    'text-box': 'Text box',
    callout: 'Callout',
    note: 'Note',
    stamp: 'Stamp',
  },
)

type FieldValue =
  | string
  | number
  | boolean
  | null
  | PdfLineEnds
  | PdfLineEndSizes
  | PdfMarkupFont
  | PdfFillPattern
  | PdfLabelFont
  | PdfPictureColors
  | undefined

/**
 * Whether `markup` keeps `field` at all: a stamp's color mode only on a snapshot (the other
 * stamps of a stamp type neither take nor own it).
 */
export const markupTakesTypeField = (markup: PdfMarkup, field: PdfMarkupTypeField): boolean =>
  field !== 'pictureColors' || (markup.kind === 'stamp' && stampTakesColors(markup.geometry.source))

/** The value of `field` in force on `markup` (its style, subject or geometry). */
export function markupFieldValue(markup: PdfMarkup, field: PdfMarkupTypeField): FieldValue {
  switch (field) {
    case 'subject':
      return markup.subject
    case 'labelText':
      return markup.labelText ?? ''
    case 'labelFont':
      return markup.labelFont
    case 'pictureColors':
      // Compared normalized; absent (saved before schema 52, imported) is drawn as it is.
      return markup.kind === 'stamp' && markup.geometry.colors
        ? normalizePictureColors(markup.geometry.colors)
        : undefined
    case 'lineEnds':
      return markup.kind === 'line' || markup.kind === 'arrow'
        ? markup.geometry.lineEnds
        : undefined
    case 'endSizesMm':
      return markup.kind === 'line' || markup.kind === 'arrow'
        ? lineEndSizesOf(markup.geometry)
        : undefined
    case 'arcLengthMm':
      return markup.kind === 'cloud' || markup.kind === 'rectangle' || markup.kind === 'ellipse'
        ? markup.geometry.arcLengthMm
        : undefined
    case 'leaderEnd':
      return markup.kind === 'text-box' || markup.kind === 'callout'
        ? leaderEndOf(markup.geometry)
        : undefined
    case 'leaderEndSizeMm':
      return markup.kind === 'text-box' || markup.kind === 'callout'
        ? (markup.geometry.leaderEndSizeMm ?? null)
        : undefined
    case 'variant':
      return markup.kind === 'text-markup' ? markup.geometry.variant : undefined
    case 'cloudy':
      return markup.kind === 'rectangle' || markup.kind === 'ellipse'
        ? markup.geometry.cloudy
        : undefined
    case 'paddingMm':
    case 'verticalAlign':
      return markup.kind === 'text-box' || markup.kind === 'callout'
        ? markup.geometry[field]
        : undefined
    default:
      return markup.style[field]
  }
}

/** The value a type gives `field` of a markup of `kind`: the type's, else the system default. */
export function markupTypeValue(
  type: PdfMarkupType,
  kind: PdfTypedMarkupKind,
  field: PdfMarkupTypeField,
): FieldValue {
  switch (field) {
    case 'subject':
      return type.subject ?? type.name
    case 'labelText':
      return type.labelText ?? ''
    case 'labelFont':
      return normalLabelFont(type.labelFont)
    case 'pictureColors':
      return normalizePictureColors(type.pictureColors ?? DEFAULT_PICTURE_COLORS)
    case 'lineEnds':
      return (
        type.kindStyle?.lineEnds ?? defaultLineEnds(kind === 'arrow' ? 'arrow' : 'line')
      ).slice() as PdfLineEnds
    case 'endSizesMm':
      return lineEndSizesOf(type.kindStyle ?? {})
    case 'arcLengthMm':
      return type.kindStyle?.arcLengthMm ?? DEFAULT_CLOUD_ARC_LENGTH_MM
    case 'leaderEnd':
      return type.kindStyle?.leaderEnd ?? 'open'
    case 'leaderEndSizeMm':
      return type.kindStyle?.leaderEndSizeMm ?? null
    case 'variant':
      return type.kindStyle?.variant ?? DEFAULT_KIND_VALUES.variant
    case 'cloudy':
      return type.kindStyle?.cloudy ?? DEFAULT_KIND_VALUES.cloudy
    case 'paddingMm':
      return type.kindStyle?.paddingMm ?? DEFAULT_KIND_VALUES.paddingMm
    case 'verticalAlign':
      return type.kindStyle?.verticalAlign ?? DEFAULT_KIND_VALUES.verticalAlign
    default: {
      const value =
        type.style[field] !== undefined ? type.style[field] : DEFAULT_MARKUP_STYLE[kind][field]
      return value && typeof value === 'object' ? structuredClone(value) : value
    }
  }
}

/**
 * The system values of the kind fields schema 53 added, what a type without one gives its
 * followers: a new text markup's, rectangle's and text box's.
 */
export const DEFAULT_KIND_VALUES = Object.freeze({
  variant: 'highlight' as PdfTextMarkupVariant,
  cloudy: false,
  paddingMm: DEFAULT_TEXT_PADDING_MM,
  verticalAlign: 'top' as PdfTextVerticalAlign,
})

const sameFieldValue = (a: FieldValue, b: FieldValue): boolean =>
  a === b || (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b))

/** Whether `markup`'s value of `field` equals `value`. */
export const markupFieldIs = (markup: PdfMarkup, field: PdfMarkupTypeField, value: FieldValue) =>
  sameFieldValue(markupFieldValue(markup, field), value)

/** Writes `value` as `field` of `markup` (in place); a font as `applyMarkupFont` applies it. */
export function writeMarkupField(markup: PdfMarkup, field: PdfMarkupTypeField, value: FieldValue) {
  switch (field) {
    case 'subject':
      markup.subject = value as string
      return
    case 'labelText':
      // An empty label is no label: never saved as ''.
      if (value) markup.labelText = value as string
      else delete markup.labelText
      return
    case 'labelFont': {
      // Absent is the default font (`DEFAULT_LABEL_FONT`): never saved as an object equal to it.
      const font = normalLabelFont(value as PdfLabelFont | undefined)
      if (font) markup.labelFont = font
      else delete markup.labelFont
      return
    }
    case 'pictureColors':
      if (markup.kind === 'stamp' && stampTakesColors(markup.geometry.source)) {
        const geometry = { ...markup.geometry }
        if (value) geometry.colors = structuredClone(value as PdfPictureColors)
        else delete geometry.colors
        markup.geometry = geometry
      }
      return
    case 'lineEnds':
      if (markup.kind === 'line' || markup.kind === 'arrow')
        markup.geometry = {
          ...markup.geometry,
          lineEnds: (value as PdfLineEnds).slice() as PdfLineEnds,
        }
      return
    case 'endSizesMm':
      // Both Auto is saved as no sizes (`savedLineEndSizes`).
      if (markup.kind === 'line' || markup.kind === 'arrow') {
        const geometry = { ...markup.geometry }
        const sizes = savedLineEndSizes((value as PdfLineEndSizes | null) ?? undefined)
        if (sizes) geometry.endSizesMm = sizes
        else delete geometry.endSizesMm
        markup.geometry = geometry
      }
      return
    case 'leaderEndSizeMm':
      if (markup.kind === 'text-box' || markup.kind === 'callout') {
        const geometry: PdfTextFrameGeometry = { ...markup.geometry }
        if (typeof value === 'number') geometry.leaderEndSizeMm = value
        else delete geometry.leaderEndSizeMm
        markup.geometry = geometry
      }
      return
    case 'arcLengthMm':
      if (markup.kind === 'cloud' || markup.kind === 'rectangle' || markup.kind === 'ellipse')
        markup.geometry = { ...markup.geometry, arcLengthMm: value as number }
      return
    case 'leaderEnd':
      if (markup.kind === 'text-box' || markup.kind === 'callout') {
        const geometry: PdfTextFrameGeometry = {
          ...markup.geometry,
          leaderEnd: value as PdfLineEnd,
        }
        // An open arrow is the absent value's look; keep the saved form as it was.
        if (value === 'open' && markup.geometry.leaderEnd === undefined) delete geometry.leaderEnd
        markup.geometry = geometry
      }
      return
    case 'variant':
      // The subject stays the chain's (MT10: the type's subject, else its name).
      if (markup.kind === 'text-markup')
        markup.geometry = { ...markup.geometry, variant: value as PdfTextMarkupVariant }
      return
    case 'cloudy':
      if (markup.kind === 'rectangle' || markup.kind === 'ellipse')
        markup.geometry = { ...markup.geometry, cloudy: value as boolean }
      return
    case 'paddingMm':
      // A Grow box is refit as for a font: one that fit its text follows it.
      if (markup.kind === 'text-box' || markup.kind === 'callout')
        applyMarkupPadding(markup, value as number)
      return
    case 'verticalAlign':
      if (markup.kind === 'text-box' || markup.kind === 'callout')
        markup.geometry = { ...markup.geometry, verticalAlign: value as PdfTextVerticalAlign }
      return
    case 'font':
      // As a direct font edit (TF3): runs take the font's family and size, a Grow box is refit.
      if (value) applyMarkupFont(markup, value as PdfMarkupFont)
      else delete markup.style.font
      return
    default:
      if (value === undefined) delete (markup.style as unknown as Record<string, unknown>)[field]
      else (markup.style as unknown as Record<string, unknown>)[field] = value
  }
}

/** The markup's own fields (`ownStyle`) as a set. */
export const ownMarkupFields = (markup: Pick<PdfMarkup, 'ownStyle'>): Set<PdfMarkupTypeField> =>
  new Set(markup.ownStyle ?? [])

/**
 * Writes the chain's values on `markup` (in place): every field of its kind it does not set itself
 * takes the type's value, else the system default. True when one changed.
 */
export function materializeMarkupType(markup: PdfMarkup, type: PdfMarkupType): boolean {
  if (!isTypedMarkupKind(markup.kind) || type.kind !== markup.kind) return false
  const own = ownMarkupFields(markup)
  let changed = false
  for (const field of markupTypeFields(markup.kind)) {
    if (own.has(field) || !markupTakesTypeField(markup, field)) continue
    const value = markupTypeValue(type, markup.kind, field)
    if (markupFieldIs(markup, field, value)) continue
    writeMarkupField(markup, field, value)
    changed = true
  }
  return changed
}

/**
 * The style a new markup of `kind` takes from `type`: every style field of the kind from the type,
 * else the system default, as `materializeMarkupType` writes it; other fields of `base` (the
 * tool's remembered style) kept. For a tool's preview and for the Paint bucket.
 */
export function markupTypeStyle(
  type: PdfMarkupType,
  kind: PdfTypedMarkupKind,
  base: PdfMarkupStyle = DEFAULT_MARKUP_STYLE[kind] as PdfMarkupStyle,
): PdfMarkupStyle {
  const style = structuredClone(base) as PdfMarkupStyle
  for (const field of MARKUP_TYPE_STYLE_FIELDS) {
    if (!markupTypeFieldApplies(kind, field)) continue
    const value = markupTypeValue(type, kind, field)
    // An optional field absent in force (no fill pattern) is left out, never saved as undefined.
    if (value === undefined) delete (style as unknown as Record<string, unknown>)[field]
    else (style as unknown as Record<string, unknown>)[field] = value
  }
  return style
}

/** The look of `markup` as a type's values (Make type from selection): every field of its kind. */
export function markupTypeValuesOf(
  markup: PdfMarkup,
  defaultSubject: string,
): Pick<
  PdfMarkupType,
  'subject' | 'style' | 'kindStyle' | 'labelText' | 'labelFont' | 'pictureColors'
> {
  const kind = markup.kind as PdfTypedMarkupKind
  const style: Partial<PdfMarkupStyle> = {}
  for (const field of MARKUP_TYPE_STYLE_FIELDS)
    if (markupTypeFieldApplies(kind, field) && markup.style[field] !== undefined)
      (style as Record<string, unknown>)[field] = structuredClone(markup.style[field])
  const kindStyle: PdfMarkupTypeKindStyle = {}
  for (const field of MARKUP_TYPE_KIND_FIELDS)
    if (markupTypeFieldApplies(kind, field)) {
      const value = markupFieldValue(markup, field)
      // Auto end sizes are not stored (ES7).
      const auto =
        (field === 'leaderEndSizeMm' && value === null) ||
        (field === 'endSizesMm' && !savedLineEndSizes(value as PdfLineEndSizes))
      if (value !== undefined && !auto)
        (kindStyle as Record<string, unknown>)[field] = structuredClone(value)
    }
  return {
    ...(markup.subject.trim() && markup.subject !== defaultSubject
      ? { subject: markup.subject.trim() }
      : {}),
    style,
    ...(Object.keys(kindStyle).length ? { kindStyle } : {}),
    ...(markupTypeFieldApplies(kind, 'labelText') && markup.labelText
      ? { labelText: markup.labelText }
      : {}),
    // A snapshot's color mode: a type made from a red overlay makes red overlays.
    ...(markup.kind === 'stamp' && markup.geometry.colors
      ? { pictureColors: structuredClone(markup.geometry.colors) }
      : {}),
    ...(markupTypeFieldApplies(kind, 'labelFont') && markup.labelFont
      ? { labelFont: structuredClone(markup.labelFont) }
      : {}),
  }
}

/** The document's types of `kind`, by name (the list the Type fields show after "None"). */
export function markupTypesOfKind(
  records: { markupTypes?: readonly PdfMarkupType[] },
  kind: PdfTypedMarkupKind,
): PdfMarkupType[] {
  return (records.markupTypes ?? [])
    .filter((type) => type.kind === kind)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
}

/** The type `id` of `kind` in `records`, or undefined. */
export const markupTypeById = (
  records: { markupTypes?: readonly PdfMarkupType[] },
  id: string | undefined,
  kind?: PdfMarkupKind,
): PdfMarkupType | undefined =>
  id === undefined
    ? undefined
    : records.markupTypes?.find((type) => type.id === id && (!kind || type.kind === kind))

/** The type of `kind` named `name` (trimmed, case-insensitive), or undefined. */
export function markupTypeByName(
  records: { markupTypes?: readonly PdfMarkupType[] },
  kind: PdfMarkupKind,
  name: string,
): PdfMarkupType | undefined {
  const lower = name.trim().toLowerCase()
  return records.markupTypes?.find(
    (type) => type.kind === kind && type.name.trim().toLowerCase() === lower,
  )
}
