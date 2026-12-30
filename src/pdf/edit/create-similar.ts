/**
 * Create Similar (`CS`) for markups (the builder's Create Similar): with markups of one kind
 * selected (one variant for text markups, one type for measurements) the kind's tool starts with
 * the first selected markup's type, style and line or leader ends in its bar, for that run only. On
 * a placed signature (a stamp with the `signature` source) it arms the Signature tool with that
 * markup's art, color and opacity. Pure: the app (`P3-o`) maps `kind` and `variant` to its tool and
 * starts it with these values.
 */
import {
  leaderEndOf,
  lineEndSizesOf,
  type PdfEndSize,
  type PdfLabelFont,
  type PdfLineEnd,
  type PdfLineEndSizes,
  type PdfLineEnds,
  type PdfMarkup,
  type PdfMarkupKind,
  type PdfMarkupStyle,
  type PdfTextMarkupVariant,
} from '../model/markup'
import { PDF_LABELED_PLAIN_KINDS } from '../model/label-text'
import { isMeasurementKind } from '../model/measurement'
import type { PdfMeasurementOverrides } from '../model/measurement-type'
import type { PdfSignatureStampSource } from '../model/stamp'

/** What the started tool takes into its bar for the run. */
export interface PdfCreateSimilarSource {
  /** The markup kind whose tool starts. */
  kind: PdfMarkupKind
  /** Text markups: highlight, underline or strikeout. */
  variant?: PdfTextMarkupVariant
  /** Measurements: the type of every selected markup. */
  typeId?: string
  /** Measurements: the first markup's own values (the run's measurements take them too). */
  overrides?: PdfMeasurementOverrides
  /**
   * Measurements: the first markup's own label; labelled plain kinds: its label in force (the run's
   * markups take it, their own where it differs from their type's).
   */
  label?: string
  /**
   * Labelled plain kinds: the first markup's label font in force (absent: the default); the run's
   * markups take it, their own where it differs from their type's.
   */
  labelFont?: PdfLabelFont
  /** The first markup's style in force (a font for text boxes and callouts). */
  style: PdfMarkupStyle
  /** Lines and arrows: the line ends. */
  lineEnds?: PdfLineEnds
  /** Lines and arrows: each end's size, null for Auto (ES10). */
  endSizesMm?: PdfLineEndSizes
  /** Callouts: the leader end. */
  leaderEnd?: PdfLineEnd
  /** Callouts: the leader end's size, null for Auto (ES10). */
  leaderEndSizeMm?: PdfEndSize
  /** Rectangles and ellipses: drawn as a cloud. */
  cloudy?: boolean
  /** Clouds and cloudy shapes: the scallop chord, mm. */
  arcLengthMm?: number
  /**
   * A placed signature: its stamp source and its box's width ÷ height, for the Signature tool
   * (`signatureSimilarRun`, `../tools/signature`). Absent for every other stamp.
   */
  signature?: { source: PdfSignatureStampSource; aspect: number }
  /** A plain markup's type: the run draws with it; absent: untyped. */
  markupTypeId?: string
}

export const CREATE_SIMILAR_NOTHING = 'Select a markup first.'
export const CREATE_SIMILAR_MIXED_KINDS = 'Select markups of one kind.'
export const CREATE_SIMILAR_MIXED_TYPES = 'Select measurements of one type.'

const variantOf = (markup: PdfMarkup): PdfTextMarkupVariant | undefined =>
  markup.kind === 'text-markup' ? markup.geometry.variant : undefined

const typeIdOf = (markup: PdfMarkup): string | undefined =>
  'typeId' in markup ? markup.typeId : undefined

/** Why Create Similar is not offered for `selected`, or null when it is. */
/** Links are drawn with Hyperlink, whose dialog asks for each link's action (P5-d). */
export const CREATE_SIMILAR_LINK = 'Draw another link with Hyperlink (HL).'

/** Zones are drawn with Draw zone, which offers their set, name and color (A7). */
export const CREATE_SIMILAR_ZONE = 'Draw another zone with Draw zone (ZN).'

export function createSimilarRefusal(selected: readonly PdfMarkup[]): string | null {
  const [first] = selected
  if (!first) return CREATE_SIMILAR_NOTHING
  if (first.kind === 'link') return CREATE_SIMILAR_LINK
  if (first.kind === 'zone') return CREATE_SIMILAR_ZONE
  if (
    selected.some((markup) => markup.kind !== first.kind || variantOf(markup) !== variantOf(first))
  )
    return CREATE_SIMILAR_MIXED_KINDS
  if (selected.some((markup) => typeIdOf(markup) !== typeIdOf(first)))
    return CREATE_SIMILAR_MIXED_TYPES
  return null
}

/**
 * The tool and bar values of Create Similar for `selected` (values from the first one), or null
 * when nothing is selected or the selection mixes kinds, text markup variants or measurement types.
 * A locked markup can be the source: nothing changes it.
 */
export function createSimilarSource(selected: readonly PdfMarkup[]): PdfCreateSimilarSource | null {
  if (createSimilarRefusal(selected)) return null
  const first = selected[0]
  const source: PdfCreateSimilarSource = {
    kind: first.kind,
    style: structuredClone(first.style),
  }
  switch (first.kind) {
    case 'text-markup':
      source.variant = first.geometry.variant
      break
    case 'line':
    case 'arrow':
      source.lineEnds = [...first.geometry.lineEnds]
      source.endSizesMm = lineEndSizesOf(first.geometry)
      break
    case 'callout':
      source.leaderEnd = leaderEndOf(first.geometry)
      source.leaderEndSizeMm = first.geometry.leaderEndSizeMm ?? null
      break
    case 'rectangle':
    case 'ellipse':
      source.cloudy = first.geometry.cloudy
      source.arcLengthMm = first.geometry.arcLengthMm
      break
    case 'cloud':
      source.arcLengthMm = first.geometry.arcLengthMm
      break
    case 'stamp': {
      const { box, source: stamp } = first.geometry
      if (stamp.kind === 'signature')
        source.signature = {
          source: structuredClone(stamp),
          aspect: box.heightMm > 0 ? box.widthMm / box.heightMm : 1,
        }
      break
    }
  }
  if (first.markupTypeId) source.markupTypeId = first.markupTypeId
  if (first.labelText && (PDF_LABELED_PLAIN_KINDS as readonly string[]).includes(first.kind))
    source.label = first.labelText
  if (first.labelFont && (PDF_LABELED_PLAIN_KINDS as readonly string[]).includes(first.kind))
    source.labelFont = structuredClone(first.labelFont)
  if (isMeasurementKind(first.kind) && 'typeId' in first) {
    source.typeId = first.typeId
    source.overrides = structuredClone(first.overrides)
    if (first.labelText !== undefined) source.label = first.labelText
  }
  return source
}
