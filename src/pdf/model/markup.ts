/**
 * The saved markup of a PDF document (PDF-2 brief, decision 2). Every coordinate is page
 * millimetres: origin at the lower-left corner of the unrotated page, Y up, so a markup keeps its
 * place when its page is turned. A markup belongs to one page and never crosses into another
 * (decision 6). Markup colours are document data and print; they are never theme tokens.
 */
import { PDF_LINKS } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import {
  plainText,
  type RichParagraph,
  type RichRun,
  type RichText,
  type RichTextDefaults,
  richTextFromPlain,
} from '../../model/rich-text'
import { LABEL_FONT_FAMILIES } from '../../model/annotation-label'
import type { DraftingFillPattern } from '../../model/fill-patterns'
import type { PdfLinePattern } from '../../model/sketch'
import { MM_PER_POINT } from '../../units/paper'
import {
  PDF_MEASUREMENT_KINDS,
  type PdfMeasureRegionGeometry,
  type PdfMeasurementFields,
  type PdfMeasurementGeometryMap,
  type PdfMeasurementKind,
  type PdfMeasureVertex,
} from './measurement'
import { defaultMeasurementStyle, MEASUREMENT_SUBJECTS } from './measurement-type'
import type { PdfImportedAnnotation } from './imported'
import type { PdfFieldPlaceValues } from './field'
import type { PdfAutoSetupMark } from './auto-setup-mark'
import type { PdfMarkupTypeField } from './markup-type'
import type { PdfLabelLeader, PdfLabelOffset } from './label-text'
import {
  isLinkRegion,
  type PdfCompareTag,
  type PdfGeneratedLinkTag,
  type PdfLinkBoxMm,
  type PdfLinkGeometry,
} from './link'
import { type PdfImageGeometry, type PdfStampGeometry, SIGNATURE_SUBJECTS } from './stamp'
import {
  DEFAULT_NOTE_FONT,
  DEFAULT_NOTE_ICON,
  notePopupTint,
  type PdfAttachedNote,
  type PdfNoteIconValue,
  type PdfNotePopup,
  type PdfNotePopupBox,
} from './note'

export type { Point2 }

/**
 * The markup kinds that are not measurements: those of PDF-2 (underline and strikeout are variants
 * of `text-markup`), the stamp and image of PDF-4 (`stamp.ts`) and the link of PDF-5 (`link.ts`).
 */
export const PDF_PLAIN_MARKUP_KINDS = [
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
  'image',
  'link',
  'zone',
] as const
export type PdfPlainMarkupKind = (typeof PDF_PLAIN_MARKUP_KINDS)[number]

/** Every markup kind: those of PDF-2 and the measurement kinds of PDF-3 (`measurement.ts`). */
export const PDF_MARKUP_KINDS = [...PDF_PLAIN_MARKUP_KINDS, ...PDF_MEASUREMENT_KINDS] as const
export type PdfMarkupKind = (typeof PDF_MARKUP_KINDS)[number]

/** Line-end shapes, as the PDF's `/LE` names (`open` is `/OpenArrow`, `closed` `/ClosedArrow`). */
export const PDF_LINE_ENDS = [
  'none',
  'open',
  'closed',
  'circle',
  'square',
  'diamond',
  'slash',
] as const
export type PdfLineEnd = (typeof PDF_LINE_ENDS)[number]
/** `[start, end]`. */
export type PdfLineEnds = [PdfLineEnd, PdfLineEnd]

/** "None" and Bluebeam's line end names, in the order of the PDF's `/LE`. */
export const LINE_END_LABELS: Readonly<Record<PdfLineEnd, string>> = {
  none: 'None',
  open: 'Open arrow',
  closed: 'Closed arrow',
  circle: 'Circle',
  square: 'Square',
  diamond: 'Diamond',
  slash: 'Slash',
}

/**
 * The range of a set end size, paper mm (ES8): a line end's, a leader end's and a dimension's end
 * marks. Absent or null is Auto (the size follows the line width or the text height, as before PDF
 * schema 93).
 */
export const PDF_END_SIZE_LIMITS_MM = Object.freeze({ min: 0.5, max: 20 })
/** The slider step of the Size row (ES8); a typed value may be any in range. */
export const PDF_END_SIZE_STEP_MM = 0.25
/** Whether `value` is a set end size (a finite number within `PDF_END_SIZE_LIMITS_MM`). */
export const isPdfEndSizeMm = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= PDF_END_SIZE_LIMITS_MM.min &&
  value <= PDF_END_SIZE_LIMITS_MM.max
/** An end's size: paper mm, or null for Auto. */
export type PdfEndSize = number | null
/** `[start, end]` sizes beside `PdfLineEnds` (ES4); null is Auto. */
export type PdfLineEndSizes = [PdfEndSize, PdfEndSize]
/** A line's or arrow's end sizes in force: its own, else both Auto. */
export const lineEndSizesOf = (geometry: { endSizesMm?: PdfLineEndSizes }): PdfLineEndSizes =>
  geometry.endSizesMm ? [geometry.endSizesMm[0], geometry.endSizesMm[1]] : [null, null]
/** `sizes` as saved: absent when both are Auto, so a document without sizes stays as it was. */
export const savedLineEndSizes = (
  sizes: readonly [PdfEndSize, PdfEndSize] | undefined,
): PdfLineEndSizes | undefined =>
  sizes && (sizes[0] !== null || sizes[1] !== null) ? [sizes[0], sizes[1]] : undefined

/** `value` as a line end, or null: a bar's value, a remembered one. */
export const asPdfLineEnd = (value: unknown): PdfLineEnd | null =>
  PDF_LINE_ENDS.find((end) => end === value) ?? null

export const PDF_TEXT_MARKUP_VARIANTS = ['highlight', 'underline', 'strikeout'] as const
export type PdfTextMarkupVariant = (typeof PDF_TEXT_MARKUP_VARIANTS)[number]

export const PDF_TEXT_ALIGNMENTS = ['left', 'center', 'right', 'justify'] as const
export type PdfTextAlign = (typeof PDF_TEXT_ALIGNMENTS)[number]

/**
 * The font families of text boxes and callouts: Inter, a serif, a mono. The shared label families,
 * as the builder's text styles.
 */
export const PDF_FONT_FAMILIES = LABEL_FONT_FAMILIES
export type PdfFontFamily = (typeof PDF_FONT_FAMILIES)[number]

/** Rich text of a text box or callout. */
export type PdfRichText = RichText<PdfFontFamily>
export type PdfParagraph = RichParagraph<PdfFontFamily>
export type PdfTextRun = RichRun<PdfFontFamily>

/** How a text box (or callout) sizes to its text (R7): grows to fit, or keeps its height and clips. */
export const PDF_TEXT_FITS = ['grow', 'fixed'] as const
export type PdfTextFit = (typeof PDF_TEXT_FITS)[number]
export const PDF_TEXT_VERTICAL_ALIGNMENTS = ['top', 'middle', 'bottom'] as const
export type PdfTextVerticalAlign = (typeof PDF_TEXT_VERTICAL_ALIGNMENTS)[number]

/** Space between a text box's (or callout's) edge and its text when none is saved, mm (4 pt). */
export const DEFAULT_TEXT_PADDING_MM = 4 * MM_PER_POINT
/** A new text box's line spacing: the shared text layout's (`ANNOTATION_TEXT.lineSpacing`). */
export const DEFAULT_TEXT_LINE_SPACING = 1.25

/** A box turned about its centre (decision 4): rectangles, ellipses, text boxes and callouts. */
export interface PdfMarkupBox {
  center: Point2
  widthMm: number
  heightMm: number
  /** Counter-clockwise, degrees, in [0, 360). */
  rotationDeg: number
}

/**
 * A quadrilateral over a run of text, corners in the order lower-left, lower-right, upper-right,
 * upper-left of the text (the baseline runs from the first corner to the second).
 */
export type PdfQuad = [Point2, Point2, Point2, Point2]

export interface PdfLineGeometry {
  start: Point2
  end: Point2
  lineEnds: PdfLineEnds
  /**
   * Each end's size, paper mm, beside `lineEnds` (ES4, ES5; PDF schema 93). Absent, or null for one
   * end, is Auto (`lineEndSizeMm` of the line width). Never saved as `[null, null]`
   * (`savedLineEndSizes`).
   */
  endSizesMm?: PdfLineEndSizes
}
export interface PdfPointsGeometry {
  /**
   * At least two points (polyline) or three (polygon); a polygon is closed implicitly. A point's
   * `bulge` makes the segment it starts an arc (`tan(sweep / 4)`, positive counterclockwise, as a
   * measurement's `PdfMeasureVertex`, PSM-4 Fillet, PDF schema 11); a polyline's last point has
   * none, a polygon's last holds the closing segment's.
   */
  points: PdfMeasureVertex[]
}
export interface PdfCloudGeometry {
  /** A closed loop of at least three points, scalloped outward. */
  points: Point2[]
  /** Chord length of one scallop, mm. */
  arcLengthMm: number
}
export interface PdfShapeGeometry {
  box: PdfMarkupBox
  /** Draw the outline as a cloud (`/BE /C` on export). */
  cloudy: boolean
  /** Chord length of one scallop when `cloudy`, mm. */
  arcLengthMm: number
}
export interface PdfInkGeometry {
  /**
   * One or more freehand strokes, each of at least two points: what is drawn, exported
   * (`/InkList`), snapped to and filled from. Since schema 44 derived from `drawn` by its smoothing
   * (`inkGeometry`).
   */
  strokes: Point2[][]
  /**
   * The strokes as drawn and their Smoothing (PS13, PS18, PS19; schema 44). Absent (strokes saved
   * before schema 44, `Ink` imported from other apps, the agent's points): drawn as `strokes` at
   * smoothing 0 and 100 % zoom (`inkDrawn`).
   */
  drawn?: PdfInkDrawn
}

/**
 * A pen or highlighter markup's strokes as drawn: the shown `strokes` are `smoothInk` of these at
 * `smoothing`, so a new value re-smooths from them and never smooths the smoothed strokes again.
 */
export interface PdfInkDrawn {
  /** One per stroke of `PdfInkGeometry.strokes`, at least two points each, page mm. */
  strokes: Point2[][]
  /**
   * Per drawn stroke, the indices `i` of its straight segments (from point `i` to `i + 1`; Shift,
   * PS16 to PS18), ascending; smoothing keeps them straight. Empty: none.
   */
  straight: number[][]
  /** The Smoothing slider, 0 to 100 (PS1, PS13). */
  smoothing: number
  /** Page mm per CSS px at the zoom the strokes were drawn at (PS19: the radius is screen px). */
  mmPerPixel: number
}
export interface PdfTextMarkupGeometry {
  variant: PdfTextMarkupVariant
  /** At least one quad, from the page's text runs. */
  quads: PdfQuad[]
  /**
   * The text the quads cover (`/Contents` on export when it has no note, as Bluebeam; only in
   * `/AuxxData` when it has one); may be empty.
   */
  text: string
  /**
   * The note it carries (schema 50), its font and popup color in the markup's style (`noteFontOf`,
   * `notePopupColorOf`); null: none. Its content may be blank.
   */
  note: PdfAttachedNote | null
}
/** The text and its fitting in a text box or callout (R7). */
export interface PdfTextFrameFields {
  content: PdfRichText
  fit: PdfTextFit
  verticalAlign: PdfTextVerticalAlign
  /** Space between the box's edge and its text, mm (≥ 0). */
  paddingMm: number
}
/** A side of a markup's box: its own, turning with `box.rotationDeg`. */
export const PDF_BOX_SIDES = ['top', 'right', 'bottom', 'left'] as const
export type PdfBoxSide = (typeof PDF_BOX_SIDES)[number]

/**
 * The leaders that leave one side of a text box or callout: each runs from the side's midpoint
 * through the shared `knee` to one of `tips`, so leaders on one side fan out from one knee. At most
 * one branch per side.
 */
export interface PdfLeaderBranch {
  side: PdfBoxSide
  /** The bend between the box and the tips (its own grip; `knee-<side>`). */
  knee: Point2
  /** The points the leaders point at; at least one. */
  tips: Point2[]
}

/**
 * The geometry text boxes and callouts share (PDF schema 32): a box with its text and zero or more
 * leaders. The kind names the tool, the default subject, the Markups List's type and the export
 * intent; a text box starts with no leader, a callout drawn by its tool with one.
 */
export interface PdfTextFrameGeometry extends PdfTextFrameFields {
  box: PdfMarkupBox
  leaders: PdfLeaderBranch[]
  /**
   * The shape at every leader's tip (`/LE`; one per markup, L5). Absent: an open arrow, the look of
   * callouts saved before PDF schema 31 (`leaderEndOf`).
   */
  leaderEnd?: PdfLineEnd
  /**
   * The size of every leader's end, paper mm (ES4; PDF schema 93). Absent: Auto (`lineEndSizeMm` of
   * the line width).
   */
  leaderEndSizeMm?: number
}
export type PdfTextBoxGeometry = PdfTextFrameGeometry
export type PdfCalloutGeometry = PdfTextFrameGeometry
/** A note (schema 50): its icon, its rich text and its popup. */
export interface PdfNoteGeometry {
  /** The note icon's top-left corner on the page. */
  anchor: Point2
  /** Not blank; in `style.font` (`richTextPlain` for its plain text). */
  content: PdfRichText
  popup: PdfNotePopup
}

/** The geometry each kind saves. */
export interface PdfMarkupGeometryMap extends PdfMeasurementGeometryMap {
  pen: PdfInkGeometry
  highlighter: PdfInkGeometry
  'text-markup': PdfTextMarkupGeometry
  line: PdfLineGeometry
  arrow: PdfLineGeometry
  polyline: PdfPointsGeometry
  polygon: PdfPointsGeometry
  rectangle: PdfShapeGeometry
  ellipse: PdfShapeGeometry
  cloud: PdfCloudGeometry
  'text-box': PdfTextBoxGeometry
  callout: PdfCalloutGeometry
  note: PdfNoteGeometry
  stamp: PdfStampGeometry
  image: PdfImageGeometry
  link: PdfLinkGeometry
  /** A zone: an area's filled region, `zone.ts`. */
  zone: PdfMeasureRegionGeometry
}
export type PdfMarkupGeometry<K extends PdfMarkupKind = PdfMarkupKind> = PdfMarkupGeometryMap[K]

/** Kinds whose geometry is one turned box (`geometry.box`). */
export const PDF_BOX_MARKUP_KINDS = [
  'rectangle',
  'ellipse',
  'text-box',
  'callout',
  'stamp',
  'image',
] as const

/**
 * Kinds that carry a `font` in their style (text box, callout and note). A text markup may save
 * one for its note (N17; `noteFontOf`), any other kind none.
 */
export const PDF_FONT_MARKUP_KINDS = ['text-box', 'callout', 'note'] as const
/** Kinds whose text must not be blank (text boxes, callouts and notes, in `content`). */
export const PDF_TEXT_MARKUP_KINDS = ['text-box', 'callout', 'note'] as const

const kindsWith = (...kinds: PdfMarkupKind[]): ReadonlySet<PdfMarkupKind> => new Set(kinds)

/** Kinds with an area: their fill color applies, and their stroke may be none. */
export const FILLED_MARKUP_KINDS = kindsWith(
  'polygon',
  'rectangle',
  'ellipse',
  'cloud',
  'text-box',
  'callout',
)
/**
 * Plain kinds whose fill takes a pattern (`PDF_FILL_PATTERN_KINDS` without zones and measurements,
 * which have their own sections).
 */
export const FILL_PATTERN_MARKUP_KINDS = kindsWith('polygon', 'rectangle', 'ellipse', 'cloud')
/** Kinds drawn with a line width (text markups and notes are not). */
export const LINE_WIDTH_MARKUP_KINDS = kindsWith(
  'pen',
  'highlighter',
  'line',
  'arrow',
  'polyline',
  'polygon',
  'rectangle',
  'ellipse',
  'cloud',
  'text-box',
  'callout',
)
/** Kinds drawn with a line pattern: the pen too, never the highlighter (PS15). */
export const LINE_PATTERN_MARKUP_KINDS = kindsWith(
  'pen',
  'line',
  'arrow',
  'polyline',
  'polygon',
  'rectangle',
  'ellipse',
  'cloud',
  'text-box',
  'callout',
)
/** Kinds with a Start and End line end of their own (a leader's End is a box's, L5). */
export const LINE_END_KINDS = kindsWith('line', 'arrow')
export type PdfLineEndKind = 'line' | 'arrow'
export const takesLineEnds = (kind: PdfMarkupKind): kind is PdfLineEndKind =>
  LINE_END_KINDS.has(kind)
/**
 * Kinds whose tool draws a leader and offers its End. A text box takes leaders too, but it starts
 * without one.
 */
export const LEADER_END_KINDS = kindsWith('callout')
export type PdfLeaderEndKind = 'callout'

/** The whole-markup font: every run's default (a run saves only what differs). */
export interface PdfMarkupFont extends RichTextDefaults<PdfFontFamily> {
  family: PdfFontFamily
  sizePt: number
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  /** `#rrggbb`, lowercase. */
  color: string
  align: PdfTextAlign
  /** Multiple of the font's line height. */
  lineSpacing: number
}

/**
 * The font of a labelled plain markup's label: as a measurement type's label fields (`textSizePt`,
 * `textColor`, `textBold`, `textItalic`) with a family. Absent on the markup: `DEFAULT_LABEL_FONT`,
 * the look labels had before it.
 */
export interface PdfLabelFont {
  family: PdfFontFamily
  /** Points (> 0). */
  sizePt: number
  bold: boolean
  italic: boolean
  /** `#rrggbb`, lowercase. Absent: the line's color (its fill's without a line). */
  color?: string
  /**
   * `#rrggbb`, lowercase: a box drawn behind the text with a small padding (schema 54). Absent:
   * none.
   */
  background?: string
}

/** What a fill pattern's spacing is measured in (H4): paper (page) mm now; `real` later. */
export const PDF_FILL_PATTERN_UNITS = ['paper'] as const
export type PdfFillPatternUnits = (typeof PDF_FILL_PATTERN_UNITS)[number]

/**
 * A hatch drawn over a closed markup's fill color (schema 45): one of the builder's drafting
 * patterns (`DRAFTING_FILL_PATTERNS`, `model/fill-patterns.ts`), in its own color, `spacingMm`
 * apart and turned by `angleDeg`, anchored at the page origin (H5) so adjacent markups with one
 * hatch join without a seam. The markup's `opacity` applies to it as to the fill.
 */
export interface PdfFillPattern {
  /** A built-in pattern id today; custom ids later (H3). */
  pattern: DraftingFillPattern
  /** `#rrggbb` lowercase. */
  color: string
  /** Page mm (> 0, at most `PDF_FILL_PATTERN_LIMITS.maxSpacingMm`). */
  spacingMm: number
  /** Degrees, counterclockwise. */
  angleDeg: number
  units: PdfFillPatternUnits
}

/** The bounds of a fill pattern's saved values. */
export const PDF_FILL_PATTERN_LIMITS = Object.freeze({
  /** As the builder's pattern spacing (`SKETCH_STYLE_LIMITS.maxPatternSpacingMm`). */
  maxSpacingMm: 50,
})

/** A new fill pattern of `pattern`: the builder's default spacing (3 paper mm), 45° for lines. */
export const defaultPdfFillPattern = (
  pattern: DraftingFillPattern,
  color = '#000000',
): PdfFillPattern => ({
  pattern,
  color,
  spacingMm: 3,
  angleDeg: pattern === 'diagonal' || pattern === 'cross-hatch' ? 45 : 0,
  units: 'paper',
})

/**
 * The kinds whose drawing fills a closed outline, so a fill pattern draws on them: closed shapes,
 * Areas, zones and sized count footprints (and what Paint bucket, Fill area and Combine make, which
 * are these kinds). Other kinds may carry a pattern in their style (copied styles stay valid) but
 * draw none; markup types offer it only for these kinds.
 */
export const PDF_FILL_PATTERN_KINDS = [
  'polygon',
  'rectangle',
  'ellipse',
  'cloud',
  'zone',
  'measure-area',
  'measure-count',
] as const satisfies readonly PdfMarkupKind[]

export const takesFillPattern = (kind: PdfMarkupKind): boolean =>
  (PDF_FILL_PATTERN_KINDS as readonly string[]).includes(kind)

export interface PdfMarkupStyle {
  /** `#rrggbb` lowercase, or `null` for none. */
  strokeColor: string | null
  /** `#rrggbb` lowercase, or `null` for no fill. */
  fillColor: string | null
  /**
   * The line's, 0 to 1, and the whole item's where it has no colors (an image, a stamp's picture, a
   * signature, a header or footer).
   */
  opacity: number
  /**
   * The fill's and its fill pattern's, 0 to 1, whatever the line's (schema 60; FO1, FO2). Fills
   * drawn in the line color and a line's or arrow's head take `opacity` (`markupRoleOpacity`); text
   * and labels take neither.
   */
  fillOpacity: number
  /** Line width, mm (≥ 0; 0 draws no border). */
  lineWidthMm: number
  linePattern: PdfLinePattern
  /**
   * Present exactly for text boxes, callouts and notes (`PDF_FONT_MARKUP_KINDS`); a text markup
   * may save its note's (N17), absent: `DEFAULT_NOTE_FONT`.
   */
  font?: PdfMarkupFont
  /** A note's icon (N5; schema 50): present exactly for notes. */
  noteIcon?: PdfNoteIconValue
  /**
   * The paper of a note's popup (N4; schema 50), `#rrggbb` lowercase: present for notes, optional
   * for text markups (absent: `notePopupTint` of `strokeColor`), none for other kinds.
   */
  popupColor?: string
  /** Drawn over `fillColor` (schema 45); absent for none. */
  fillPattern?: PdfFillPattern
}

export interface PdfMarkupComment {
  id: string
  author: string
  text: string
  /** ISO 8601. */
  createdAt: string
}

interface PdfMarkupOf<K extends PdfMarkupKind> {
  id: string
  pageId: string
  kind: K
  geometry: PdfMarkupGeometryMap[K]
  /** Bluebeam's subject; defaults to the kind's name (`defaultMarkupSubject`). */
  subject: string
  author: string
  /** A `markupStatuses` id; `none` for a new markup. */
  statusId: string
  /** A markup layer id; `markups` for a new markup. */
  layerId: string
  comments: PdfMarkupComment[]
  /** ISO 8601. */
  createdAt: string
  /** ISO 8601. */
  modifiedAt: string
  /** A locked markup refuses every change but unlocking. */
  locked: boolean
  style: PdfMarkupStyle
  /** The innermost markup group it belongs to (`records.groups`, same page); absent: ungrouped. */
  groupId?: string
  /**
   * A measurement cut at a seam of a stitched plan (schema 61): the one item its pieces share, each
   * an ordinary markup on its own sheet with its own scale. Not a group: a group never spans pages.
   * Absent: an ordinary markup.
   */
  seamItemId?: string
  /** What it keeps of the annotation it was imported from (`imported.ts`); absent: drawn here. */
  imported?: PdfImportedAnnotation
  /**
   * Values of the Markups List's custom columns (`markupsList.customColumns`), by column id: text
   * for text and choice columns, a finite number for number columns; formula columns are computed
   * and never saved. A column without a value is blank.
   */
  customValues?: Record<string, string | number>
  /** Set on a link made by Batch Link (`link.ts`, schema 9); links only. */
  generated?: PdfGeneratedLinkTag
  /** Set on a markup made by Compare (`link.ts`, schema 9); never on a link. */
  compare?: PdfCompareTag
  /** Set on a markup Auto-setup made (a link; `auto-setup-mark.ts`); absent: not made by it. */
  autoSetup?: PdfAutoSetupMark
  /**
   * The markup type it follows (schema 43): a `records.markupTypes` id of its kind, typed kinds
   * only (`PDF_TYPED_MARKUP_KINDS`). Absent: untyped (MT4). Named apart from a measurement's
   * `typeId`, which code reads as "this is a measurement".
   */
  markupTypeId?: string
  /**
   * With `markupTypeId` only: the fields it sets itself over its type (MT3), never empty; every
   * other field holds its type's value (`materializeMarkupType`).
   */
  ownStyle?: PdfMarkupTypeField[]
  /**
   * Its label (schema 48), text with references (`label-text.ts`); labelled kinds only
   * (`takesLabel`). A measurement's or a zone's own label over its type's (a zone's: `[name]`); a
   * typed plain markup's the value in force (`labelText` in `ownStyle` when its own), an untyped
   * one's its own. Absent: the default; empty: no label.
   */
  labelText?: string
  /**
   * Its label's font: the labelled plain kinds only (`PDF_LABELED_PLAIN_KINDS`); a typed one's the
   * value in force (`labelFont` in `ownStyle` when its own). Absent: `DEFAULT_LABEL_FONT`.
   */
  labelFont?: PdfLabelFont
  /** Where its label was moved to (schema 48); absent: its default place. */
  labelOffset?: PdfLabelOffset
  /**
   * Its label's turn (schema 59), degrees counterclockwise from level on the page as shown, in
   * (-180, 180]; labelled kinds only. Absent: Auto (`labelTextRotation`).
   */
  labelRotationDeg?: number
  /** Its label's own leader (schema 69); labelled kinds. Absent: the type's. */
  labelLeader?: PdfLabelLeader
}

/**
 * A zone's own fields (schema 16): its zone set and its name. Its color is its style's (stroke and
 * fill).
 */
export interface PdfZoneFields {
  /**
   * takeoff-fields.md F12 (schema 75): the field values the zone gives what lies in it, by field id,
   * at least one, each a field of `records.fields` that applies to objects (or Repeat), none of a
   * field the drawing reads (F8), one value each (a choice by its name, never a list). Its label is
   * its choice values ("Podium · Pour 3") or, with none, `subject`. Named `zoneFields`, not
   * `fields`, so `'fields' in markup` always means values by hand. Written by the upgrade from
   * `categories` and `values` (`upgrade-v74.ts`); stream C's commands write it.
   */
  zoneFields: PdfFieldPlaceValues
}

/**
 * A markup: a discriminated union on `kind`, which narrows `geometry`; measurements and zones add
 * their fields.
 */
export type PdfMarkup = {
  [K in PdfMarkupKind]: K extends PdfMeasurementKind
    ? PdfMarkupOf<K> & PdfMeasurementFields
    : K extends 'zone'
      ? PdfMarkupOf<K> & PdfZoneFields
      : PdfMarkupOf<K>
}[PdfMarkupKind]
/** A zone markup (`zone.ts`). */
export type PdfZoneMarkup = Extract<PdfMarkup, { kind: 'zone' }>
/** A measurement markup. */
export type PdfMeasurementMarkup = Extract<PdfMarkup, { kind: PdfMeasurementKind }>
/** The markup of one kind. */
export type PdfMarkupOfKind<K extends PdfMarkupKind> = Extract<PdfMarkup, { kind: K }>

/** The status a new markup takes (seeded in every document). */
export const DEFAULT_MARKUP_STATUS_ID = 'none'
/** The layer a new markup goes on (seeded in every document). */
export const DEFAULT_MARKUP_LAYER_ID = 'markups'
/** The author when none is set (decision 9: Cancel of the author prompt). */
export const GUEST_MARKUP_AUTHOR = 'Guest'
/** Saved points are rounded to this grid, mm (decision 2). */
export const MARKUP_POINT_GRID_MM = 0.01
/**
 * Saved measurement and calibration points are rounded to this finer grid, mm: the scale multiplies
 * paper error, and 0.01 mm is 1.92 mm (about 1/13″) real at 1/16″ = 1′-0″, enough to show a snapped
 * length 1/16″ off. 0.001 mm keeps it under 0.2 mm real at 1:192.
 */
export const MEASURE_POINT_GRID_MM = 0.001
/** A new cloud's or cloudy shape's scallop chord, mm. */
export const DEFAULT_CLOUD_ARC_LENGTH_MM = 10

/** Bluebeam's subject for a kind (and a text markup's variant). */
const MARKUP_SUBJECTS: Readonly<Record<PdfMarkupKind, string>> = Object.freeze({
  pen: 'Pen',
  highlighter: 'Highlight',
  'text-markup': 'Highlight',
  line: 'Line',
  arrow: 'Arrow',
  polyline: 'Polyline',
  polygon: 'Polygon',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  cloud: 'Cloud',
  'text-box': 'Text Box',
  callout: 'Callout',
  note: 'Note',
  stamp: 'Stamp',
  image: 'Image',
  link: 'Link',
  zone: 'Zone',
  ...MEASUREMENT_SUBJECTS,
})
const TEXT_MARKUP_SUBJECTS: Readonly<Record<PdfTextMarkupVariant, string>> = Object.freeze({
  highlight: 'Highlight',
  underline: 'Underline',
  strikeout: 'Strikeout',
})

export function defaultMarkupSubject(kind: PdfMarkupKind, variant?: PdfTextMarkupVariant): string {
  return kind === 'text-markup' && variant ? TEXT_MARKUP_SUBJECTS[variant] : MARKUP_SUBJECTS[kind]
}

/**
 * The default subject of `markup` (what an emptied subject becomes): its kind's, a text markup's
 * variant's, a placed signature's by its mark (`Signature`, `Initials`).
 */
export function markupDefaultSubject(markup: PdfMarkup): string {
  if (markup.kind === 'stamp' && markup.geometry.source.kind === 'signature')
    return SIGNATURE_SUBJECTS[markup.geometry.source.mark]
  return defaultMarkupSubject(
    markup.kind,
    markup.kind === 'text-markup' ? markup.geometry.variant : undefined,
  )
}

/**
 * One opacity for line and fill together: a whole item (a picture, a signature, a header or
 * footer), a temporary look, and the action bar's Opacity. A color's own field writes its value
 * alone.
 */
export const oneOpacity = (opacity: number): Pick<PdfMarkupStyle, 'opacity' | 'fillOpacity'> => ({
  opacity,
  fillOpacity: opacity,
})

/** `style` at `share` of its opacities (a temporary look), line and fill alike. */
export const fadedStyle = <S extends Pick<PdfMarkupStyle, 'opacity' | 'fillOpacity'>>(
  style: S,
  share: number,
): S => ({ ...style, opacity: style.opacity * share, fillOpacity: style.fillOpacity * share })

/**
 * A new zone's opacities (`ZONE_LOOK`): the tint in `fillOpacity`; the outline's is fixed for now
 * and `opacity` only holds it.
 */
export const PDF_ZONE_OPACITY = Object.freeze({ fill: 0.12, line: 0.9 })

const BLUEBEAM_RED = '#ff0000'
const HIGHLIGHT_YELLOW = '#ffff00'
const ONE_POINT_MM = MM_PER_POINT

const lineStyle = (strokeColor: string | null = BLUEBEAM_RED): PdfMarkupStyle => ({
  strokeColor,
  fillColor: null,
  opacity: 1,
  fillOpacity: 1,
  lineWidthMm: ONE_POINT_MM,
  linePattern: 'solid',
})
const textStyle = (): PdfMarkupStyle => ({
  ...lineStyle(),
  font: {
    family: 'inter',
    sizePt: 10,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    color: BLUEBEAM_RED,
    align: 'left',
    lineSpacing: DEFAULT_TEXT_LINE_SPACING,
  },
})
const noteStyle = (): PdfMarkupStyle => ({
  ...lineStyle(),
  font: { ...DEFAULT_NOTE_FONT },
  noteIcon: DEFAULT_NOTE_ICON,
  popupColor: notePopupTint(BLUEBEAM_RED),
})
const highlightStyle = (lineWidthMm: number): PdfMarkupStyle => ({
  ...lineStyle(HIGHLIGHT_YELLOW),
  ...oneOpacity(0.5),
  lineWidthMm,
})

/**
 * First defaults per kind (decision 8, Bluebeam's): red 1 pt line, no fill, opacity 1; highlighter
 * and text highlight yellow at 0.5 (drawn with multiply: `markupBlendsMultiply`). The highlighter
 * pen is 12 pt wide so it covers a line of text. Frozen; copy with `defaultMarkupStyle`.
 */
export const DEFAULT_MARKUP_STYLE: Readonly<Record<PdfMarkupKind, Readonly<PdfMarkupStyle>>> =
  Object.freeze({
    pen: lineStyle(),
    highlighter: highlightStyle(12 * ONE_POINT_MM),
    'text-markup': highlightStyle(ONE_POINT_MM),
    line: lineStyle(),
    arrow: lineStyle(),
    polyline: lineStyle(),
    polygon: lineStyle(),
    rectangle: lineStyle(),
    ellipse: lineStyle(),
    cloud: lineStyle(),
    'text-box': textStyle(),
    callout: textStyle(),
    note: noteStyle(),
    stamp: { ...lineStyle(), lineWidthMm: 0 },
    image: { ...lineStyle(null), lineWidthMm: 0 },
    // A new link's look: a light blue highlight with no stroke; its outline is drawn on hover and
    // selection (`PDF_LINK_DEFAULT_LOOK`).
    link: {
      ...lineStyle(null),
      lineWidthMm: 0,
      fillColor: PDF_LINKS.defaultHighlightColor,
      ...oneOpacity(PDF_LINKS.defaultHighlightOpacity),
    },
    // A zone's color is its stroke and fill (the tint and dashed outline are drawn by its look).
    zone: {
      ...lineStyle('#2f9e44'),
      fillColor: '#2f9e44',
      opacity: PDF_ZONE_OPACITY.line,
      fillOpacity: PDF_ZONE_OPACITY.fill,
    },
    'measure-length': defaultMeasurementStyle('measure-length'),
    'measure-polylength': defaultMeasurementStyle('measure-polylength'),
    'measure-area': defaultMeasurementStyle('measure-area'),
    'measure-perimeter': defaultMeasurementStyle('measure-perimeter'),
    'measure-count': defaultMeasurementStyle('measure-count'),
    'measure-angle': defaultMeasurementStyle('measure-angle'),
    'measure-radius': defaultMeasurementStyle('measure-radius'),
    'measure-diameter': defaultMeasurementStyle('measure-diameter'),
    'measure-arc-length': defaultMeasurementStyle('measure-arc-length'),
  })

/** A fresh copy of a kind's first default style. */
export function defaultMarkupStyle(kind: PdfMarkupKind): PdfMarkupStyle {
  return structuredClone(DEFAULT_MARKUP_STYLE[kind]) as PdfMarkupStyle
}

/** A leader's end when the markup saves none. */
export const DEFAULT_LEADER_END: PdfLineEnd = 'open'

/** The shape at a text box's or callout's leader tips: its own, else an open arrow. */
export const leaderEndOf = (geometry: PdfTextFrameGeometry): PdfLineEnd =>
  geometry.leaderEnd ?? DEFAULT_LEADER_END

/** The line ends of a new line (`none`, `none`) and arrow (`none`, `open`). */
export function defaultLineEnds(kind: PdfLineEndKind): PdfLineEnds {
  return kind === 'arrow' ? ['none', 'open'] : ['none', 'none']
}

/**
 * A text box's or callout's text fields from plain text: one paragraph per line with no overrides,
 * growing to fit from the top with the default padding (new boxes; the plain-text editor until
 * the rich editor, RT-e).
 */
export function plainTextFrame(text: string): PdfTextFrameFields {
  return {
    content: richTextFromPlain<PdfFontFamily>(text),
    fit: 'grow',
    verticalAlign: 'top',
    paddingMm: DEFAULT_TEXT_PADDING_MM,
  }
}

/**
 * The text a markup holds of its own, as plain text (search, the Markups List, CSV): a text box's,
 * callout's or note's `plainText` (`richTextPlain`), a text markup's covered text; `''` for other
 * kinds. A text markup's note is `markupNoteText`.
 */
export function markupText(markup: PdfMarkup): string {
  switch (markup.kind) {
    case 'text-box':
    case 'callout':
    case 'note':
      return plainText(markup.geometry.content)
    case 'text-markup':
      return markup.geometry.text
    default:
      return ''
  }
}

/**
 * The plain text of the note a markup is or carries: a note's text, a text markup's note's; null
 * when it is no note and carries none.
 */
export function markupNoteText(markup: PdfMarkup): string | null {
  if (markup.kind === 'note') return plainText(markup.geometry.content)
  if (markup.kind === 'text-markup' && markup.geometry.note)
    return plainText(markup.geometry.note.content)
  return null
}

export const hasMarkupFont = (kind: PdfMarkupKind): boolean =>
  (PDF_FONT_MARKUP_KINDS as readonly string[]).includes(kind)

/** Highlighter pens and text highlights draw with multiply (decision 8); other kinds normally. */
export function markupBlendsMultiply(markup: PdfMarkup): boolean {
  return (
    markup.kind === 'highlighter' ||
    (markup.kind === 'text-markup' && markup.geometry.variant === 'highlight')
  )
}

/** A value on the saved point grid (`MARKUP_POINT_GRID_MM` by default); negative zero becomes zero. */
export function roundMarkupCoordinate(
  value: number,
  gridMm: number = MARKUP_POINT_GRID_MM,
): number {
  const perMm = Math.round(1 / gridMm)
  const rounded = Math.round(value * perMm) / perMm
  return rounded === 0 ? 0 : rounded
}

const roundPoint = (point: Point2): Point2 => ({
  x: roundMarkupCoordinate(point.x),
  y: roundMarkupCoordinate(point.y),
})
const roundVertex = (vertex: PdfMeasureVertex): PdfMeasureVertex => ({
  ...vertex,
  x: roundMarkupCoordinate(vertex.x),
  y: roundMarkupCoordinate(vertex.y),
})
const roundMeasurePoint = (point: Point2): Point2 => ({
  x: roundMarkupCoordinate(point.x, MEASURE_POINT_GRID_MM),
  y: roundMarkupCoordinate(point.y, MEASURE_POINT_GRID_MM),
})
const roundMeasureVertex = (vertex: PdfMeasureVertex): PdfMeasureVertex => ({
  ...vertex,
  x: roundMarkupCoordinate(vertex.x, MEASURE_POINT_GRID_MM),
  y: roundMarkupCoordinate(vertex.y, MEASURE_POINT_GRID_MM),
})
const roundPopupBox = (box: PdfNotePopupBox): PdfNotePopupBox => ({
  ...box,
  x: roundMarkupCoordinate(box.x),
  y: roundMarkupCoordinate(box.y),
})
const roundBox = (box: PdfMarkupBox): PdfMarkupBox => ({ ...box, center: roundPoint(box.center) })
const roundLinkBox = (box: PdfLinkBoxMm): PdfLinkBoxMm => ({
  minX: roundMarkupCoordinate(box.minX),
  minY: roundMarkupCoordinate(box.minY),
  maxX: roundMarkupCoordinate(box.maxX),
  maxY: roundMarkupCoordinate(box.maxY),
})

/**
 * The markup with every point of its geometry (points, box centres, anchors, quads, leader) on the
 * 0.01 mm grid, as it is saved; measurements and zones on the 0.001 mm grid
 * (`MEASURE_POINT_GRID_MM`). Sizes, rotation and style are kept as they are. A new object; the
 * input is not changed.
 */
export function roundMarkupPoints(markup: PdfMarkup): PdfMarkup {
  const copy = structuredClone(markup)
  switch (copy.kind) {
    case 'pen':
    case 'highlighter':
      copy.geometry.strokes = copy.geometry.strokes.map((stroke) => stroke.map(roundPoint))
      if (copy.geometry.drawn)
        copy.geometry.drawn.strokes = copy.geometry.drawn.strokes.map((stroke) =>
          stroke.map(roundPoint),
        )
      break
    case 'text-markup':
      copy.geometry.quads = copy.geometry.quads.map((quad) => quad.map(roundPoint) as PdfQuad)
      if (copy.geometry.note)
        copy.geometry.note.popup.box = roundPopupBox(copy.geometry.note.popup.box)
      break
    case 'line':
    case 'arrow':
      copy.geometry.start = roundPoint(copy.geometry.start)
      copy.geometry.end = roundPoint(copy.geometry.end)
      break
    case 'polyline':
    case 'polygon':
      copy.geometry.points = copy.geometry.points.map(roundVertex)
      break
    case 'cloud':
      copy.geometry.points = copy.geometry.points.map(roundPoint)
      break
    case 'rectangle':
    case 'ellipse':
    case 'stamp':
    case 'image':
      copy.geometry.box = roundBox(copy.geometry.box)
      break
    case 'text-box':
    case 'callout':
      copy.geometry.box = roundBox(copy.geometry.box)
      copy.geometry.leaders = copy.geometry.leaders.map((branch) => ({
        side: branch.side,
        knee: roundPoint(branch.knee),
        tips: branch.tips.map(roundPoint),
      }))
      break
    case 'note':
      copy.geometry.anchor = roundPoint(copy.geometry.anchor)
      copy.geometry.popup.box = roundPopupBox(copy.geometry.popup.box)
      break
    case 'link':
      if (copy.geometry.shape === 'polygon')
        copy.geometry.points = copy.geometry.points.map(roundPoint)
      else copy.geometry.box = roundBox(copy.geometry.box)
      if (copy.geometry.action.kind === 'page' && copy.geometry.action.view) {
        const view = copy.geometry.action.view
        if (isLinkRegion(view)) view.boxMm = roundLinkBox(view.boxMm)
        else view.centerMm = roundPoint(view.centerMm)
      }
      if (copy.geometry.action.kind === 'document' && copy.geometry.action.region)
        copy.geometry.action.region.boxMm = roundLinkBox(copy.geometry.action.region.boxMm)
      break
    case 'measure-length':
      copy.geometry.a = roundMeasurePoint(copy.geometry.a)
      copy.geometry.b = roundMeasurePoint(copy.geometry.b)
      break
    case 'measure-polylength':
      copy.geometry.points = copy.geometry.points.map(roundMeasureVertex)
      break
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone':
      copy.geometry.loops = copy.geometry.loops.map((loop) => loop.map(roundMeasureVertex))
      if (copy.kind === 'measure-area' && copy.geometry.varyingArrows)
        copy.geometry.varyingArrows = Object.fromEntries(
          Object.entries(copy.geometry.varyingArrows).map(([id, arrow]) => [
            id,
            {
              ...arrow,
              tail: roundMeasurePoint(arrow.tail),
              head: roundMeasurePoint(arrow.head),
            },
          ]),
        )
      break
    case 'measure-count':
      copy.geometry.points = copy.geometry.points.map(roundMeasurePoint)
      break
    case 'measure-angle':
      copy.geometry.vertex = roundMeasurePoint(copy.geometry.vertex)
      copy.geometry.a = roundMeasurePoint(copy.geometry.a)
      copy.geometry.b = roundMeasurePoint(copy.geometry.b)
      break
    case 'measure-radius':
    case 'measure-diameter':
    case 'measure-arc-length':
      copy.geometry.center = roundMeasurePoint(copy.geometry.center)
      break
  }
  return copy
}
