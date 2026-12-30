/**
 * Markups as standard PDF annotations (PDF-2 brief, P2-l). Every markup becomes one annotation of
 * the plan's table with its appearance stream (`appearance.ts`), the standard review keys (`/Subj`,
 * `/T`, `/NM`, `/CreationDate`, `/M`, `/Contents`), its comments as `/Text` replies (`/IRT`) and
 * its status as a `/Text` reply with `/State` and `/StateModel /Review`. The page's own annotations
 * are kept: new ones are appended to `/Annots`.
 *
 * Coordinates are the page's user space (`page-space.ts`). Bluebeam's own extension keys are
 * written only where PDF-4 models them (`imported.ts`: groups, custom columns, an imported markup's
 * kept keys); stamps and images draw their file (`pictures.ts`).
 */
import { PDFDict, type PDFDocument, PDFName, type PDFPage, type PDFRef, PDFString } from 'pdf-lib'
import type { Point2 } from '../../geometry/vec2'
import type { PdfDocument, PdfMarkupStatus } from '../model/document'
import {
  leaderEndOf,
  DEFAULT_MARKUP_STATUS_ID,
  DEFAULT_TEXT_LINE_SPACING,
  markupNoteText,
  markupText,
  takesFillPattern,
  type PdfFontFamily,
  type PdfLineEnd,
  type PdfMarkup,
  type PdfMarkupFont,
  type PdfMarkupStyle,
  type PdfMeasurementMarkup,
  type PdfRichText,
} from '../model/markup'
import { DEFAULT_NOTE_ICON, noteFontOf, noteIconPdfName, type PdfNotePopup } from '../model/note'
import type { PdfCountSymbol } from '../model/measurement'
import { arcBulges, flattenVertices } from '../model/polygon'
import { resolveMeasurementSettings } from '../measure/chain'
import { type CountFootprintOutline, countPointMark } from '../measure/count-footprint'
import { countPointOutlines } from '../measure/count-outlines'
import { countItemGroupOf } from '../model/count-geometry'
import { countItemValueTexts } from '../takeoff/count-item-texts'
import { isMeasurementMarkup, wholeMeasureValue } from '../measure/scale'
import { firstLeaderLine, markupDashMm } from '../markups/geometry'
import { PDF_STANDARD_STAMP_IDS, type PdfStandardStampId } from '../model/stamp'
import {
  type ExportFontOf,
  type ExportPicture,
  emptyAppearance,
  type MarkupAppearance,
  markupAppearance,
  measureDrawingAppearance,
  rgbOf,
} from './appearance'
import {
  countOutlineDrawing,
  countOutlineReach,
  countSymbolDrawing,
  countLabelDrawing,
  loadedPlainLabelDrawing,
  loadMeasurementLabelFont,
  measurementTextLines,
  type MeasureDrawing,
  measurementDrawing,
} from './measurement-drawing'
import {
  COUNT_MARK_PREFIX,
  measurementContents,
  measurementKindEntries,
  pdfText,
} from './measurements'
import type { PageSpace } from './page-space'
import {
  daFontOf,
  FREE_TEXT_QUADDING,
  firstParagraphAlign,
  firstRunStyle,
  freeTextDefaultStyle,
  richTextXhtml,
} from './rich-text'

/** PDF `/LE` names of the saved line ends. */
export const PDF_LINE_END_NAMES: Readonly<Record<PdfLineEnd, string>> = Object.freeze({
  none: 'None',
  open: 'OpenArrow',
  closed: 'ClosedArrow',
  circle: 'Circle',
  square: 'Square',
  diamond: 'Diamond',
  slash: 'Slash',
})

/** The annotation of each count symbol: a circle, or a square for every other symbol (plan table). */
export const countSubtype = (symbol: PdfCountSymbol): 'Circle' | 'Square' =>
  symbol === 'circle' ? 'Circle' : 'Square'

/**
 * The annotation subtype each markup becomes (plan table). A count's depends on its symbol (type
 * chain), read from `document` when given; without it, `Circle`.
 */
export function annotationSubtype(
  markup: PdfMarkup,
  document?: Pick<PdfDocument, 'records'>,
): string {
  switch (markup.kind) {
    case 'line':
    case 'arrow':
      return 'Line'
    case 'polyline':
      return 'PolyLine'
    case 'polygon':
    case 'cloud':
      return 'Polygon'
    case 'rectangle':
      return 'Square'
    case 'ellipse':
      return 'Circle'
    case 'text-box':
    case 'callout':
      return 'FreeText'
    case 'pen':
    case 'highlighter':
      return 'Ink'
    case 'text-markup':
      return { highlight: 'Highlight', underline: 'Underline', strikeout: 'StrikeOut' }[
        markup.geometry.variant
      ]
    case 'note':
      return 'Text'
    // Stamps and images: `/Stamp`, and Bluebeam's `/Square` with `/IT /SquareImage`.
    case 'stamp':
      return 'Stamp'
    case 'image':
      return 'Square'
    // Links: `/Link`; `exportedMarkups` leaves them out until P5-e writes them.
    case 'link':
      return 'Link'
    // Zones (A7): Include zones writes them as polygons (`zones.ts`), never as zone markups.
    case 'zone':
      return 'Polygon'
    // Measurements: the plan's export table (`measurements.ts`).
    case 'measure-length':
    case 'measure-radius':
    case 'measure-diameter':
      return 'Line'
    case 'measure-polylength':
    case 'measure-angle':
    case 'measure-arc-length':
      return 'PolyLine'
    case 'measure-area':
    case 'measure-perimeter':
      return 'Polygon'
    case 'measure-count':
      return document
        ? countSubtype(resolveMeasurementSettings(document, markup).countSymbol)
        : 'Circle'
  }
}

/** The annotation flag Print (ISO 32000 table 165). */
const FLAG_PRINT = 4
/** The annotation flag Locked (ISO 32000 table 165): a locked markup. */
export const ANNOTATION_FLAG_LOCKED = 128
/** Print, NoZoom and NoRotate: notes and replies, as Acrobat writes them. */
const FLAG_NOTE = 4 | 8 | 16
const text = pdfText

/** The font of a text box saved without one (validation requires it; kept for safety). */
const DEFAULT_FREE_TEXT_FONT: PdfMarkupFont = {
  family: 'inter',
  sizePt: 10,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: '#000000',
  align: 'left',
  lineSpacing: DEFAULT_TEXT_LINE_SPACING,
}

/** An ISO 8601 date as a PDF date string; the export time when unreadable. */
function date(iso: string, fallback: Date): PDFString {
  const parsed = new Date(iso)
  return PDFString.fromDate(Number.isNaN(parsed.getTime()) ? fallback : parsed)
}

const flat = (points: readonly Point2[], space: PageSpace): number[] =>
  points.flatMap((p) => {
    const u = space.toUser(p)
    return [u.x, u.y]
  })

const color = (hex: string | null): number[] => (hex ? rgbOf(hex) : [])

/** `/BS`: width in user space and the dash of the markup's pattern. */
function borderStyle(
  doc: PDFDocument,
  style: PdfMarkupStyle,
  space: PageSpace,
  /** The highlighter is always solid, whatever pattern its style holds (PS15). */
  solidOnly = false,
): PDFDict {
  const dash =
    style.lineWidthMm > 0 && !solidOnly ? markupDashMm(style.linePattern, style.lineWidthMm) : null
  return doc.context.obj({
    Type: 'Border',
    W: style.strokeColor ? style.lineWidthMm * space.unitsPerMm : 0,
    S: dash ? 'D' : 'S',
    ...(dash ? { D: dash.map((v) => v * space.unitsPerMm) } : {}),
  })
}

/**
 * Returns the `/DA` font resource name for the family, weight and slant (`rich-text.ts`,
 * `DA_FONTS`: Helvetica, Times or Courier), adding the standard face to the AcroForm's `/DR`
 * `/Font` when the document does not already define that name (`/DA` names are resolved there).
 * The appearance stream draws embedded subsets of the bundled families; `/DA` names a standard face
 * instead, because a viewer that regenerates the appearance from `/DA` after an edit would lack the
 * glyphs a subset leaves out. `/DS` and `/RC` name the bundled family first for viewers that have it.
 */
function defaultAppearanceFont(
  doc: PDFDocument,
  family: PdfFontFamily,
  bold: boolean,
  italic: boolean,
): string {
  const { name, baseFont } = daFontOf(family, bold, italic)
  const acroForm = doc.catalog.getOrCreateAcroForm().dict
  let dr = acroForm.lookupMaybe(PDFName.of('DR'), PDFDict)
  if (!dr) {
    dr = doc.context.obj({})
    acroForm.set(PDFName.of('DR'), dr)
  }
  let fonts = dr.lookupMaybe(PDFName.of('Font'), PDFDict)
  if (!fonts) {
    fonts = doc.context.obj({})
    dr.set(PDFName.of('Font'), fonts)
  }
  if (!fonts.has(PDFName.of(name)))
    fonts.set(
      PDFName.of(name),
      doc.context.register(
        doc.context.obj({
          Type: 'Font',
          Subtype: 'Type1',
          BaseFont: baseFont,
          Encoding: 'WinAnsiEncoding',
        }),
      ),
    )
  return name
}

/** `/RD`: the inset from `/Rect` to the unrotated box of a square, circle, text box or callout. */
function rectDifferences(
  rect: [number, number, number, number],
  box: { center: Point2; widthMm: number; heightMm: number; rotationDeg: number },
  space: PageSpace,
): number[] | null {
  if (box.rotationDeg !== 0) return null
  const [x0, y0, x1, y1] = space.rectOf({
    minX: box.center.x - box.widthMm / 2,
    minY: box.center.y - box.heightMm / 2,
    maxX: box.center.x + box.widthMm / 2,
    maxY: box.center.y + box.heightMm / 2,
  })
  return [x0 - rect[0], y0 - rect[1], rect[2] - x1, rect[3] - y1].map((v) => Math.max(0, v))
}

/** The kind's own keys (geometry, colours, intent). */
function kindEntries(
  doc: PDFDocument,
  markup: PdfMarkup,
  space: PageSpace,
  rect: [number, number, number, number],
): Record<string, unknown> {
  const { style } = markup
  const border = { BS: borderStyle(doc, style, space, markup.kind === 'highlighter') }
  const interior = style.fillColor ? { IC: color(style.fillColor) } : {}
  // Intensity 1, Bluebeam's and Acrobat's usual cloud (the appearance holds the true scallops).
  const cloudy = { BE: { S: 'C', I: 1 } }
  switch (markup.kind) {
    case 'line':
    case 'arrow': {
      const { start, end, lineEnds } = markup.geometry
      return {
        L: flat([start, end], space),
        LE: lineEnds.map((end) => PDF_LINE_END_NAMES[end]),
        ...interior,
        ...border,
        ...(markup.kind === 'arrow' ? { IT: 'LineArrow' } : {}),
      }
    }
    // Arcs (PSM-4 Fillet) as chords: the annotation has no curves; the appearance draws true arcs,
    // and `/AuxxBulges` lets our Import read the arcs back.
    case 'polyline':
      return {
        Vertices: flat(flattenVertices(markup.geometry.points, false), space),
        ...arcBulges(markup.geometry.points),
        ...interior,
        ...border,
      }
    case 'polygon':
      return {
        Vertices: flat(flattenVertices(markup.geometry.points, true), space),
        ...arcBulges(markup.geometry.points),
        ...interior,
        ...border,
      }
    case 'cloud':
      return {
        Vertices: flat(markup.geometry.points, space),
        ...interior,
        ...border,
        ...cloudy,
        IT: 'PolygonCloud',
      }
    case 'rectangle':
    case 'ellipse': {
      const { box, cloudy: isCloudy } = markup.geometry
      const rd = isCloudy ? null : rectDifferences(rect, box, space)
      return {
        ...interior,
        ...border,
        ...(isCloudy ? cloudy : {}),
        ...(rd ? { RD: rd } : {}),
      }
    }
    case 'text-box':
    case 'callout': {
      const font = style.font ?? DEFAULT_FREE_TEXT_FONT
      const { content } = markup.geometry
      const first = firstRunStyle(content, font)
      const size = first.sizePt / space.frame.userUnit
      const [r, g, b] = rgbOf(first.color).map((v) => Math.round(v * 1000) / 1000)
      const daFont = defaultAppearanceFont(doc, first.family, first.bold, first.italic)
      const entries: Record<string, unknown> = {
        DA: PDFString.of(`${r} ${g} ${b} rg /${daFont} ${Math.round(size * 100) / 100} Tf`),
        DS: text(freeTextDefaultStyle(content, font)),
        RC: text(richTextXhtml(content, font)),
        Q: FREE_TEXT_QUADDING[firstParagraphAlign(content, font)],
        ...interior,
        ...border,
      }
      // `/CL` runs from the first leader's tip, through its knee, to the point on the box: other
      // apps edit that one leader; every leader is drawn in the appearance stream and `/Rect` holds
      // them all (`/AuxxData` reopens the rest). A text box with leaders writes the callout intent
      // too (Q5), its subject kept; a callout without one keeps its intent.
      const leader = firstLeaderLine(markup.geometry)
      if (leader || markup.kind === 'callout') entries.IT = 'FreeTextCallout'
      else entries.IT = 'FreeText'
      if (leader) {
        entries.CL = flat(leader.points.slice().reverse(), space)
        // No end writes no `/LE` (the PDF default), as Bluebeam does.
        const end = leaderEndOf(markup.geometry)
        if (end !== 'none') entries.LE = PDF_LINE_END_NAMES[end]
      }
      // `/RD` insets `/Rect` (which holds the leaders) to the box, as Bluebeam writes it on every
      // callout (left, bottom, right, top, the order our import reads): without it, a reader takes
      // the whole `/Rect` for the box. A turned box writes none.
      const rd = rectDifferences(rect, markup.geometry.box, space)
      if (rd) entries.RD = rd
      return entries
    }
    case 'pen':
    case 'highlighter':
      return {
        InkList: markup.geometry.strokes.map((stroke) => flat(stroke, space)),
        ...border,
      }
    case 'text-markup': {
      // Acrobat's corner order (upper-left, upper-right, lower-left, lower-right), which pdf.js and
      // Bluebeam read; the saved quad is lower-left, lower-right, upper-right, upper-left.
      const { note } = markup.geometry
      return {
        QuadPoints: markup.geometry.quads.flatMap(([ll, lr, ur, ul]) =>
          flat([ul, ur, ll, lr], space),
        ),
        // Its note as Acrobat writes one (N17): `/RC` beside the plain `/Contents`.
        ...(note ? noteTextEntries(note.content, noteFontOf(style)) : {}),
      }
    }
    case 'note':
      // N15: the icon's `/Name`, the text as `/RC` and `/DS` beside the plain `/Contents`.
      return {
        Name: noteIconPdfName(style.noteIcon ?? DEFAULT_NOTE_ICON),
        Open: markup.geometry.popup.open,
        ...noteTextEntries(markup.geometry.content, noteFontOf(style)),
      }
    case 'stamp': {
      const { source } = markup.geometry
      // A placed signature is a stamp without a `/Name`, its look in the appearance stream alone:
      // never a `/Sig` field, so the file does not claim to be digitally signed.
      return {
        ...border,
        ...(source.kind === 'standard' ? { Name: STANDARD_STAMP_NAMES[source.standardId] } : {}),
        // A snapshot's fill as a square's, beside `/C`, `/BS`.
        ...(source.kind === 'snapshot' ? { ...interior, IT: 'StampSnapshot' } : {}),
      }
    }
    case 'image':
      // Bluebeam's image: a square with the intent `/SquareImage`.
      return { ...interior, ...border, IT: 'SquareImage' }
    default:
      // Measurements: `writeMeasurement` adds their keys.
      return { ...border }
  }
}

/** A note's rich text keys (N15, N17): `/RC` and `/DS`, as a FreeText writes them. */
const noteTextEntries = (content: PdfRichText, font: PdfMarkupFont): Record<string, unknown> => ({
  DS: text(freeTextDefaultStyle(content, font)),
  RC: text(richTextXhtml(content, font)),
})

/** The note a markup is or carries (N15, N17): its popup; null for other markups. */
function notePopupOf(markup: PdfMarkup): PdfNotePopup | null {
  if (markup.kind === 'note') return markup.geometry.popup
  if (markup.kind === 'text-markup') return markup.geometry.note?.popup ?? null
  return null
}

/**
 * Writes the `/Popup` annotation of a note or of a text markup's note (N15, N17): `/Parent` the
 * markup, `/Rect` its box, `/Open` its open state, `/NM` the markup's with `-popup`; the markup's
 * `/Popup` names it.
 */
function addNotePopup(
  context: AddAnnotationContext,
  parent: PDFRef,
  popup: PdfNotePopup,
  nm: string,
): PDFRef {
  const { doc, page, space } = context
  const { box } = popup
  const ref = doc.context.register(
    doc.context.obj({
      Type: 'Annot',
      Subtype: 'Popup',
      NM: text(`${nm}-popup`),
      Rect: space.rectOf({
        minX: box.x,
        minY: box.y - box.heightMm,
        maxX: box.x + box.widthMm,
        maxY: box.y,
      }),
      F: FLAG_NOTE,
      P: page.ref,
      Parent: parent,
      Open: popup.open,
    }),
  )
  page.node.addAnnot(ref)
  doc.context.lookup(parent, PDFDict).set(PDFName.of('Popup'), ref)
  return ref
}

/** `/Name` of the standard stamps (`approved` → `Approved`, `for-construction` → `ForConstruction`). */
export const STANDARD_STAMP_NAMES: Readonly<Record<PdfStandardStampId, string>> = Object.freeze(
  Object.fromEntries(
    PDF_STANDARD_STAMP_IDS.map((id) => [
      id,
      id
        .split('-')
        .map((word) => word[0].toUpperCase() + word.slice(1))
        .join(''),
    ]),
  ) as Record<PdfStandardStampId, string>,
)

/**
 * The text a markup writes as `/Contents` (its text, if it has one): a text markup with a note its
 * note's plain text (N17; the covered text then travels in `/AuxxData` only).
 */
function contentsOf(markup: PdfMarkup): string | null {
  switch (markup.kind) {
    case 'text-markup':
      return (markupNoteText(markup) ?? markupText(markup)) || null
    case 'text-box':
    case 'callout':
    case 'note':
      return markupText(markup) || null
    default:
      return null
  }
}

/** Bluebeam's five review states by status id; other statuses are written with their name. */
const REVIEW_STATES: Readonly<Record<string, string>> = Object.freeze({
  none: 'None',
  accepted: 'Accepted',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  completed: 'Completed',
})

/** The `/State` a markup's status writes; null for `none` (no reply). */
export function reviewState(statusId: string, statuses: readonly PdfMarkupStatus[]): string | null {
  if (statusId === DEFAULT_MARKUP_STATUS_ID) return null
  return (
    REVIEW_STATES[statusId] ?? statuses.find((status) => status.id === statusId)?.name ?? statusId
  )
}

export interface AddAnnotationContext {
  doc: PDFDocument
  page: PDFPage
  space: PageSpace
  fontOf: ExportFontOf
  statuses: readonly PdfMarkupStatus[]
  /** The document the markups belong to: measurements read their scale and type chain from it. */
  document: PdfDocument
  /** Used for unreadable saved dates. */
  now: Date
  /** The picture a stamp or image draws (`pictures.ts`); absent or null: its box only. */
  pictureOf?: (markup: PdfMarkup) => Promise<ExportPicture | null>
}

/** What an annotation of an imported markup keeps (`imported.ts`). */
export interface AnnotationCarry {
  /** `/NM`: the source annotation's, so groups and replies keep resolving. */
  nm?: string
  /** Unmodeled keys written where the annotation does not set them. */
  extra?: PDFDict | null
}

/** Adds one reply (`/Text` with `/IRT`) to `parent`. */
function addReply(
  context: AddAnnotationContext,
  parent: PDFRef,
  rect: [number, number, number, number],
  fields: Record<string, unknown>,
): PDFRef {
  const { doc, page } = context
  const corner = [rect[0], rect[3], rect[0], rect[3]]
  const ref = doc.context.register(
    doc.context.obj({
      Type: 'Annot',
      Subtype: 'Text',
      Rect: corner,
      F: FLAG_NOTE,
      P: page.ref,
      IRT: parent,
      RT: 'R',
      Open: false,
      Name: 'Comment',
      AP: { N: emptyAppearance(doc) },
      ...fields,
    }),
  )
  page.node.addAnnot(ref)
  return ref
}

/**
 * The review keys every markup annotation writes (`/NM`, `/Subj`, `/T`, dates, flags with Locked
 * for a locked markup, colour, opacity): `/CA` the line's and, with a fill, `/FillOpacity` the
 * fill's, as Bluebeam writes them.
 */
function reviewKeys(markup: PdfMarkup, now: Date, nm = markup.id): Record<string, unknown> {
  return {
    NM: text(nm),
    Subj: text(markup.subject),
    T: text(markup.author),
    CreationDate: date(markup.createdAt, now),
    M: date(markup.modifiedAt, now),
    F:
      (markup.kind === 'note' ? FLAG_NOTE : FLAG_PRINT) |
      (markup.locked ? ANNOTATION_FLAG_LOCKED : 0),
    C: color(
      markup.kind === 'note' ? (markup.style.strokeColor ?? '#ffff00') : markup.style.strokeColor,
    ),
    CA: markup.style.opacity,
    ...(markupHasFill(markup)
      ? {
          // A line's or arrow's head is its only fill, drawn at the line's opacity (FO3).
          FillOpacity:
            markup.kind === 'line' || markup.kind === 'arrow'
              ? markup.style.opacity
              : markup.style.fillOpacity,
        }
      : {}),
  }
}

const markupHasFill = ({ kind, style }: PdfMarkup): boolean =>
  style.fillColor !== null || (!!style.fillPattern && takesFillPattern(kind))

/** Writes the markup's comments and status as replies to `ref`. */
export function addReplies(
  context: AddAnnotationContext,
  markup: PdfMarkup,
  ref: PDFRef,
  rect: [number, number, number, number],
): void {
  const { now } = context
  const modified = date(markup.modifiedAt, now)
  for (const comment of markup.comments)
    addReply(context, ref, rect, {
      NM: text(comment.id),
      T: text(comment.author),
      Contents: text(comment.text),
      CreationDate: date(comment.createdAt, now),
      M: date(comment.createdAt, now),
    })
  const state = reviewState(markup.statusId, context.statuses)
  if (state)
    addReply(context, ref, rect, {
      NM: text(`${markup.id}-status`),
      T: text(markup.author),
      Contents: text(`${state} set by ${markup.author}`),
      CreationDate: modified,
      M: modified,
      State: text(state),
      StateModel: text('Review'),
    })
}

/**
 * Registers `fields` as an annotation on the page, with the keys of `extra` it does not set
 * (an imported markup's kept keys).
 */
function register(
  context: AddAnnotationContext,
  fields: Record<string, unknown>,
  extra?: PDFDict | null,
): PDFRef {
  // `obj` writes plain strings as names (subtypes, line ends); text is passed as PDF strings.
  const dict = context.doc.context.obj(fields as never) as unknown as PDFDict
  // A `/FillOpacity` kept before schema 60 is stale: the style says now (without a fill, nothing).
  if (extra)
    for (const [key, value] of extra.entries())
      if (!dict.has(key) && key !== PDFName.of('FillOpacity')) dict.set(key, value)
  const ref = context.doc.context.register(dict)
  context.page.node.addAnnot(ref)
  return ref
}

/** The appearance of a measurement drawing in the markup's opacity and line pattern. */
const drawingAppearance = (
  context: AddAnnotationContext,
  markup: PdfMarkup,
  drawing: MeasureDrawing,
): Promise<MarkupAppearance> =>
  measureDrawingAppearance(context.doc, drawing, markup.style, context.space, context.fontOf)

/**
 * The geometry keys of a sized count point's annotation: a `/Polygon`'s `/Vertices` (the
 * rectangle's corners), or a `/Circle`'s `/RD`, the inset of its circle from the `/Rect` that also
 * holds the stroke and, on the first point, the count's label (ISO 32000 §12.5.6.8).
 */
function countOutlineEntries(
  outline: CountFootprintOutline,
  rect: [number, number, number, number],
  space: PageSpace,
): Record<string, unknown> {
  if (outline.kind === 'polygon')
    return {
      Vertices: outline.points.flatMap((p) => {
        const user = space.toUser(p)
        return [user.x, user.y]
      }),
    }
  const { center, radiusMm } = outline
  const [x0, y0, x1, y1] = space.rectOf({
    minX: center.x - radiusMm,
    minY: center.y - radiusMm,
    maxX: center.x + radiusMm,
    maxY: center.y + radiusMm,
  })
  const inner = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)]
  const inset = (value: number) => Math.max(0, value)
  return {
    RD: [
      inset(inner[0] - rect[0]),
      inset(rect[3] - inner[3]),
      inset(rect[2] - inner[2]),
      inset(inner[1] - rect[1]),
    ],
  }
}

/**
 * A measurement (plan "Export"): its annotation with the measurement keys, its value and quantities
 * in `/Contents` and drawn in the appearance. A count writes one `/Circle` or `/Square` per point
 * (a sized count's points with a scale: a `/Circle` or `/Polygon` at their real size); the points
 * after the first reply to it as an annotation group (`/IRT`, `/RT /Group`, ISO 32000 §12.5.2), and
 * the first carries the count, the comments and the status. A point's mark is its `/Contents` (the
 * first point's after the count's value, `Mark: `), its own values after it, one a line.
 */
async function addMeasurementAnnotation(
  context: AddAnnotationContext,
  markup: PdfMeasurementMarkup,
  carry: AnnotationCarry,
): Promise<PDFRef> {
  const nm = carry.nm ?? markup.id
  const { doc, page, space, now } = context
  const value = wholeMeasureValue(context.document, markup)
  await loadMeasurementLabelFont(value)
  const contents = text(measurementContents(value))
  const border = { BS: borderStyle(doc, markup.style, space) }
  if (markup.kind !== 'measure-count') {
    const appearance = await drawingAppearance(context, markup, measurementDrawing(markup, value))
    const ref = register(
      context,
      {
        Type: 'Annot',
        Subtype: annotationSubtype(markup),
        Rect: appearance.rect,
        P: page.ref,
        ...reviewKeys(markup, now, nm),
        Contents: contents,
        ...border,
        ...measurementKindEntries(doc, markup, value, space),
        AP: { N: appearance.ref },
      },
      carry.extra,
    )
    addReplies(context, markup, ref, appearance.rect)
    return ref
  }
  const { settings } = value
  const symbolSubtype = countSubtype(settings.countSymbol)
  const interior = color(markup.style.fillColor ?? markup.style.strokeColor)
  // A sized count's points with a scale under them are their outlines (SC11): a `/Circle` for
  // Round, a `/Polygon` for Rectangular, at their real size; the others stay symbols.
  const outlines = countPointOutlines(context.document, markup, settings.countSizeMm)
  const outlineInterior = markup.style.fillColor ? color(markup.style.fillColor) : []
  const label = measurementTextLines(value).length > 0
  let first: { ref: PDFRef; rect: [number, number, number, number] } | null = null
  for (const [index, point] of markup.geometry.points.entries()) {
    const outline = outlines?.outlines[index] ?? null
    let drawing: MeasureDrawing
    let reach: number | undefined
    if (outline) {
      const own = countOutlineDrawing(outline, markup.style)
      drawing = own.drawing
      reach = countOutlineReach(own.ring, point)
    } else
      drawing = countSymbolDrawing(point, settings.countSymbol, settings.countSizeMm, markup.style)
    if (index === 0 && label) {
      // The label, moved with its leader where the canvas draws it.
      const drawn = countLabelDrawing(markup, value, reach)
      drawing.texts.push(...drawn.texts)
      drawing.strokes.push(...drawn.strokes)
      drawing.fills.push(...drawn.fills)
    }
    const appearance = await drawingAppearance(context, markup, drawing)
    const keys = reviewKeys(markup, now, nm)
    const mark = countPointMark(markup.geometry, index)
    // An item's own values follow its mark.
    const group = countItemGroupOf(markup.geometry, index)
    const own = group ? countItemValueTexts(context.document, markup, group) : []
    const ownInterior = outline ? outlineInterior : interior
    const ref = register(
      context,
      {
        Type: 'Annot',
        Subtype: outline ? (outline.kind === 'circle' ? 'Circle' : 'Polygon') : symbolSubtype,
        Rect: appearance.rect,
        P: page.ref,
        ...keys,
        // The first point carries the count's value (and its own mark); the others their mark.
        ...(first
          ? {
              NM: text(`${nm}-${index + 1}`),
              IRT: first.ref,
              RT: 'Group',
              ...(mark || own.length
                ? { Contents: text([...(mark ? [mark] : []), ...own].join('\n')) }
                : {}),
            }
          : {
              Contents:
                mark || own.length
                  ? text(
                      [
                        measurementContents(value),
                        ...(mark ? [`${COUNT_MARK_PREFIX}${mark}`] : []),
                        ...own,
                      ].join('\n'),
                    )
                  : contents,
            }),
        ...(ownInterior.length ? { IC: ownInterior } : {}),
        ...border,
        ...(outline ? countOutlineEntries(outline, appearance.rect, space) : {}),
        AP: { N: appearance.ref },
      },
      first ? null : carry.extra,
    )
    first ??= { ref, rect: appearance.rect }
  }
  if (!first) throw new Error(`The count "${markup.id}" has no points.`)
  addReplies(context, markup, first.ref, first.rect)
  return first.ref
}

/**
 * Writes `markup` as an annotation on `page`, with its comment and status replies. Returns the
 * annotation's reference (a count's first point). `carry`: what an edited imported markup keeps of
 * its source annotation.
 */
export async function addMarkupAnnotation(
  context: AddAnnotationContext,
  markup: PdfMarkup,
  carry: AnnotationCarry = {},
): Promise<PDFRef> {
  if (isMeasurementMarkup(markup)) return addMeasurementAnnotation(context, markup, carry)
  const { doc, page, space, fontOf, now } = context
  const picture =
    (markup.kind === 'stamp' || markup.kind === 'image') && context.pictureOf
      ? await context.pictureOf(markup)
      : null
  const appearance = await markupAppearance(
    doc,
    markup,
    space,
    fontOf,
    picture,
    await loadedPlainLabelDrawing(context.document, markup),
  )
  const contents = contentsOf(markup)
  const ref = register(
    context,
    {
      Type: 'Annot',
      Subtype: annotationSubtype(markup),
      Rect: appearance.rect,
      P: page.ref,
      ...reviewKeys(markup, now, carry.nm),
      ...(contents ? { Contents: text(contents) } : {}),
      ...kindEntries(doc, markup, space, appearance.rect),
      ...(markup.kind === 'image' && picture?.image ? { Image: picture.ref } : {}),
      AP: { N: appearance.ref },
    },
    carry.extra,
  )
  const popup = notePopupOf(markup)
  if (popup) addNotePopup(context, ref, popup, carry.nm ?? markup.id)
  addReplies(context, markup, ref, appearance.rect)
  return ref
}
