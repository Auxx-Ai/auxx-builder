/**
 * One annotation as one markup (our export table in reverse, plus Bluebeam's intents). Pure:
 * geometry in page mm as the reader gives it, the style, the subject, and for a measurement its
 * scale from `/Measure`. Stamps and images need bytes from the file: they come back with an asset
 * to extract (`ImportAssetNeed`). Anything we do not model stays drawn as part of the page, with
 * the reason.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfRawAnnotation } from '../../integrations/pdf/annotations'
import { unitMm } from '../../integrations/pdf/viewports'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import {
  DEFAULT_CLOUD_ARC_LENGTH_MM,
  DEFAULT_TEXT_PADDING_MM,
  defaultMarkupSubject,
  type PdfMarkupBox,
  type PdfMarkupFont,
  type PdfMarkupGeometryMap,
  type PdfMarkupKind,
  type PdfMarkupStyle,
  type PdfPlainMarkupKind,
  type PdfQuad,
} from '../model/markup'
import type {
  PdfMeasureEndMark,
  PdfMeasurementGeometryMap,
  PdfMeasurementKind,
  PdfMeasureRegionGeometry,
  PdfMeasureVertex,
} from '../model/measurement'
import type { PdfMeasurementQuantities } from '../model/measurement-type'
import { ARC_BULGES_KEY, recoveredVertices } from '../model/polygon'
import { REGION_LOOP_BULGES_KEY, regionIssues } from '../model/region'
import { SNAPSHOT_SUBJECT } from '../model/stamp'
import { type ImportedScale, importedScaleOf } from './measure-format'
import { importedLeaderBranch } from '../markups/geometry/leaders'
import { importedRichText } from './rich-text'
import { isShxTextAnnotation } from './shx-text'
import { annotationText, endMarkOf, fontOf, lineEndOf, styleOf } from './style'
import {
  DEFAULT_NOTE_FONT,
  defaultAttachedNotePopupBox,
  defaultNotePopupBox,
  noteFontOf,
  noteIconFromPdfName,
  type PdfAttachedNote,
  type PdfNotePopup,
  type PdfNotePopupBox,
} from '../model/note'

/** A text markup note's font (N17): `/DS` and `/DA` as a note's, black when they name no color. */
const noteFontOfRaw = (raw: PdfRawAnnotation, userUnit: number) => fontOf(raw, null, userUnit)

/** Why an annotation stays drawn as part of the page. */
export type ImportKeptReason =
  /** A subtype or intent we do not model (links, widgets, files, sounds, 3D, redactions …). */
  | 'unsupported'
  /** Its geometry or text does not make a valid markup (too few points, no text, no size). */
  | 'invalid'
  /** A direct dictionary in `/Annots`: Export could not write it back by reference. */
  | 'direct'
  /** A stamp or image whose appearance or image could not be read from the file. */
  | 'asset'
  /** A reply to an annotation that stays drawn. */
  | 'reply'
  /**
   * The page's text, not a review markup: AutoCAD's invisible SHX text annotations
   * (`AutoCAD SHX Text`, `./shx-text`), left in the file as they are.
   */
  | 'text'

/** Bytes a stamp, an image or a kept appearance needs from the file. */
export type ImportAssetNeed =
  /** The appearance as a one-page PDF the size of its transformed `/BBox` (a stamp's look). */
  | { kind: 'stamp-pdf'; appearanceRef: string }
  /**
   * An image markup's bytes: its `/Image` XObject when that is a JPEG, else its appearance as a
   * one-page PDF (the markup then becomes a stamp).
   */
  | { kind: 'image'; imageRef: string | null; appearanceRef: string | null }
  /**
   * The original appearance of a markup we cannot draw alike (decision 3), as a one-page PDF the
   * size of its source page with only this appearance on it, where the annotation sits: drawn over
   * the page 1:1 in page mm until the markup is edited.
   */
  | {
      kind: 'appearance-pdf'
      appearanceRef: string
      /** The annotation's `/Rect` in the page's user space `[x0, y0, x1, y1]`. */
      rect: [number, number, number, number]
      /** The page box in user space and its `UserUnit` (the asset page's `/MediaBox`). */
      view: [number, number, number, number]
      userUnit: number
    }

/** What the mapping makes of one annotation. */
export type MappedAnnotation = MappedPlain | MappedMeasurement

interface MappedCommon {
  subject: string
  style: PdfMarkupStyle
  /** A stamp's or image's bytes; the geometry's asset id is filled in when they are read. */
  asset?: ImportAssetNeed
}
export interface MappedPlain extends MappedCommon {
  kind: PdfPlainMarkupKind
  geometry: PdfMarkupGeometryMap[PdfPlainMarkupKind]
}
export interface MappedMeasurement extends MappedCommon {
  kind: PdfMeasurementKind
  geometry: PdfMeasurementGeometryMap[PdfMeasurementKind]
  /** The scale of its `/Measure`, or null (then it reads "Not calibrated" until calibrated). */
  scale: ImportedScale | null
  label?: string
  lineEnds?: PdfMeasureEndMark
  quantities?: PdfMeasurementQuantities
}

export type MapResult = { mapped: MappedAnnotation } | { kept: ImportKeptReason }

/** An asset id placeholder until the bytes are read (`finishPdfImport` replaces it). */
export const PENDING_ASSET_ID = '0'.repeat(64)

const kept = (reason: ImportKeptReason): MapResult => ({ kept: reason })

const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y)

/** Points without consecutive repeats (and, closed, without a last point repeating the first). */
export function distinctPoints(points: readonly Point2[], closed: boolean): Point2[] {
  const out: Point2[] = []
  for (const p of points)
    if (
      Number.isFinite(p.x) &&
      Number.isFinite(p.y) &&
      !(out.length && distance(out.at(-1)!, p) < 1e-6)
    )
      out.push({ x: p.x, y: p.y })
  while (closed && out.length > 1 && distance(out[0], out.at(-1)!) < 1e-6) out.pop()
  return out
}

/** The annotation's box: `/Rect` less `/RD`, unturned (a turned box keeps its appearance). */
function boxOf(raw: PdfRawAnnotation, insets: boolean): PdfMarkupBox | null {
  const rect = raw.rect
  if (!rect) return null
  let box: PdfBox = rect
  const rd = insets ? raw.rectDifferencesMm : null
  if (rd) {
    const inner = {
      minX: rect.minX + rd[0],
      minY: rect.minY + rd[1],
      maxX: rect.maxX - rd[2],
      maxY: rect.maxY - rd[3],
    }
    if (inner.maxX - inner.minX > 1e-3 && inner.maxY - inner.minY > 1e-3) box = inner
  }
  const widthMm = box.maxX - box.minX
  const heightMm = box.maxY - box.minY
  if (!(widthMm > 0 && heightMm > 0)) return null
  return {
    center: { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 },
    widthMm,
    heightMm,
    rotationDeg: 0,
  }
}

/** A cloud's scallop chord: the default (`/BE /I` is an intensity, not a length). */
const cloudArc = () => DEFAULT_CLOUD_ARC_LENGTH_MM

const cloudy = (raw: PdfRawAnnotation) => raw.borderEffect?.style === 'C'

/** Bluebeam's `/MeasurementTypes` bit for an area (129 = measurement + area). */
const AREA_BIT = 1

/** What the mapping of one annotation may read beside it (notes). */
export interface MapContext {
  /** Its `/Popup` annotation, when it has one on the page. */
  popup?: PdfRawAnnotation | null
  /** The unrotated page size, mm (a note's default popup box is kept on it). */
  page?: { widthMm: number; heightMm: number }
  /**
   * The page's text under a text markup's quads, or null when it is not known (N17). Absent: a
   * text markup's `/Contents` is its covered text unless it has `/RC`.
   */
  coveredText?: (quads: readonly PdfQuad[]) => string | null
}

/** Stands in for an unknown page size: nothing is moved onto it. */
const UNBOUNDED_PAGE = { widthMm: 1e6, heightMm: 1e6 }

/** Text compared as the page shows it: without whitespace, case-insensitive (N17). */
const comparedText = (text: string) => text.replace(/\s+/g, '').toLowerCase()

/**
 * A note's popup from its `/Popup` annotation (N15): `/Rect` as the box, `/Open` (the popup's,
 * else the note's own); without a usable popup the default box beside the note, closed.
 */
function importedPopup(
  raw: PdfRawAnnotation,
  popup: PdfRawAnnotation | null | undefined,
  fallback: PdfNotePopupBox,
): PdfNotePopup {
  const rect = popup?.rect
  const isOpen = (annotation: PdfRawAnnotation | null | undefined) =>
    annotation?.serialized.Open?.trim() === 'true'
  const open = popup ? isOpen(popup) : isOpen(raw)
  if (!rect || !(rect.maxX - rect.minX > 0) || !(rect.maxY - rect.minY > 0))
    return { box: fallback, open }
  return {
    box: {
      x: rect.minX,
      y: rect.maxY,
      widthMm: rect.maxX - rect.minX,
      heightMm: rect.maxY - rect.minY,
    },
    open,
  }
}

/** The `/Name` of an annotation without its slash, or null. */
const pdfNameOf = (raw: PdfRawAnnotation): string | null => {
  const name = raw.serialized.Name?.trim()
  return name?.startsWith('/') && name.length > 1 ? name.slice(1) : null
}

/** Maps one annotation that is not a reply of `/RT /R` and not a popup. */
export function mapAnnotation(
  raw: PdfRawAnnotation,
  userUnit = 1,
  context: MapContext = {},
): MapResult {
  const page = context.page ?? UNBOUNDED_PAGE
  if (isShxTextAnnotation(raw)) return kept('text')
  const plain = (kind: PdfPlainMarkupKind, geometry: MappedPlain['geometry']): MapResult => ({
    mapped: {
      kind,
      geometry,
      subject: raw.subject ?? defaultMarkupSubject(kind),
      style: styleOf(raw, kind, userUnit),
    },
  })
  if (
    raw.measure ||
    raw.intent?.endsWith('Dimension') ||
    raw.intent === 'PolyLineAngle' ||
    raw.intent === 'PolygonVolume'
  ) {
    const measured = mapMeasurement(raw, userUnit)
    if (measured) return measured
  }
  switch (raw.subtype) {
    case 'Line': {
      if (!raw.line) return kept('invalid')
      const [start, end] = raw.line
      const kind = raw.intent === 'LineArrow' ? 'arrow' : 'line'
      return plain(kind, {
        start,
        end,
        lineEnds: [lineEndOf(raw.lineEnds?.[0]), lineEndOf(raw.lineEnds?.[1])],
      })
    }
    case 'PolyLine': {
      const points = distinctPoints(raw.vertices ?? [], false)
      return points.length >= 2
        ? plain('polyline', { points: arcVertices(raw, points, false) })
        : kept('invalid')
    }
    case 'Polygon': {
      const points = distinctPoints(raw.vertices ?? [], true)
      if (points.length < 3) return kept('invalid')
      if (raw.intent === 'PolygonCloud' || cloudy(raw))
        return plain('cloud', { points, arcLengthMm: cloudArc() })
      return plain('polygon', { points: arcVertices(raw, points, true) })
    }
    case 'Square':
    case 'Circle': {
      if (raw.subtype === 'Square' && raw.intent === 'SquareImage') return mapImage(raw, userUnit)
      const isCloudy = cloudy(raw)
      const box = boxOf(raw, true)
      if (!box) return kept('invalid')
      return plain(raw.subtype === 'Square' ? 'rectangle' : 'ellipse', {
        box,
        cloudy: isCloudy,
        arcLengthMm: cloudArc(),
      })
    }
    case 'FreeText': {
      const text = annotationText(raw)
      if (!text.trim()) return kept('invalid')
      const box = boxOf(raw, true)
      if (!box) return kept('invalid')
      // Grow from the top with the default padding, as a new box; the box keeps its `/Rect` until
      // an edit fits it to its text.
      const font = styleOf(raw, 'text-box', userUnit).font as PdfMarkupFont
      const frame = {
        content: importedRichText(raw.richText, text, font),
        fit: 'grow' as const,
        verticalAlign: 'top' as const,
        paddingMm: DEFAULT_TEXT_PADDING_MM,
      }
      const leaderPoints = raw.calloutLine ?? []
      const leaderEnd = lineEndOf(raw.lineEnds?.[0])
      if ((raw.intent === 'FreeTextCallout' || leaderPoints.length) && leaderPoints.length >= 2) {
        // `/CL` is tip, (knee,) box point: one leader branch (`importedLeaderBranch`).
        const [tip, second, third] = leaderPoints
        // `/LE` absent is no end (the PDF default), as Bluebeam writes a callout without an arrow.
        return plain('callout', {
          box,
          ...frame,
          leaders: [importedLeaderBranch(box, tip, third ? second : null, third ?? second)],
          leaderEnd,
        })
      }
      // A callout without its line keeps its kind with no leader (a Bluebeam callout whose
      // leaders were all deleted).
      if (raw.intent === 'FreeTextCallout')
        return plain('callout', { box, ...frame, leaders: [], leaderEnd })
      return plain('text-box', { box, ...frame, leaders: [] })
    }
    case 'Ink': {
      const strokes = (raw.inkList ?? [])
        .filter((stroke) => stroke.length > 0)
        .map((stroke) => (stroke.length === 1 ? [stroke[0], stroke[0]] : stroke))
      if (!strokes.length) return kept('invalid')
      const highlighter = raw.blendMode === 'Multiply' || /highlight/i.test(raw.subject ?? '')
      return plain(highlighter ? 'highlighter' : 'pen', { strokes })
    }
    case 'Highlight':
    case 'Underline':
    case 'StrikeOut':
    case 'Squiggly': {
      const quads = (raw.quadPoints ?? []).filter((q) => q.length === 4).map(quadOf)
      if (!quads.length) return kept('invalid')
      const variant =
        raw.subtype === 'Highlight'
          ? 'highlight'
          : raw.subtype === 'StrikeOut'
            ? 'strikeout'
            : 'underline'
      const style = styleOf(raw, 'text-markup', userUnit)
      // N17: `/Contents` equal to the page text under the quads is the covered text (Bluebeam);
      // any other, or any `/RC`, is a note (Acrobat). Without the page text only `/RC` tells.
      const contents = raw.contents ?? ''
      const covered = context.coveredText?.(quads) ?? null
      const isNote =
        raw.richText !== null ||
        (covered !== null &&
          contents.trim() !== '' &&
          comparedText(contents) !== comparedText(covered))
      let note: PdfAttachedNote | null = null
      if (isNote) {
        const font = { ...DEFAULT_NOTE_FONT, ...noteFontOfRaw(raw, userUnit) }
        style.font = font
        note = {
          content: importedRichText(raw.richText, annotationText(raw), font),
          popup: importedPopup(raw, context.popup, defaultAttachedNotePopupBox(quads, page)),
        }
      }
      return {
        mapped: {
          kind: 'text-markup',
          geometry: { variant, quads, text: isNote ? (covered ?? '') : contents, note },
          subject: raw.subject ?? defaultMarkupSubject('text-markup', variant),
          style,
        },
      }
    }
    case 'Text': {
      const text = annotationText(raw)
      if (!text.trim() || !raw.rect) return kept('invalid')
      const anchor = { x: raw.rect.minX, y: raw.rect.maxY }
      const style = styleOf(raw, 'note', userUnit)
      style.noteIcon = noteIconFromPdfName(pdfNameOf(raw))
      return {
        mapped: {
          kind: 'note',
          geometry: {
            anchor,
            content: importedRichText(raw.richText, text, noteFontOf(style)),
            popup: importedPopup(raw, context.popup, defaultNotePopupBox(anchor, page)),
          },
          subject: raw.subject ?? defaultMarkupSubject('note'),
          style,
        },
      }
    }
    case 'Stamp':
      return mapStamp(raw, userUnit)
    default:
      return kept('unsupported')
  }
}

/**
 * A quad as saved (lower-left, lower-right, upper-right, upper-left) from `/QuadPoints` in file
 * order: Acrobat's upper-left, upper-right, lower-left, lower-right when the first pair lies above
 * the second, else already counterclockwise.
 */
export function quadOf(points: readonly Point2[]): PdfQuad {
  const [a, b, c, d] = points
  return a.y >= c.y ? [c, d, b, a] : [a, b, c, d]
}

/**
 * A stamp: its appearance kept as a one-page PDF (snapshots as `snapshot`, others `custom`). A
 * snapshot's border and fill are already drawn by that appearance (Bluebeam, and our own export,
 * write the frame into it), so it is read with no line width and no fill, else ours would draw the
 * frame a second time (`PSA-4` item 7); `/C` and the line pattern are kept for when a width is set.
 * Our own files restore the style from `/AuxxData`, not from here.
 */
function mapStamp(raw: PdfRawAnnotation, userUnit: number): MapResult {
  const box = boxOf(raw, false)
  const ref = raw.appearance?.normal
  if (!box) return kept('invalid')
  if (!ref || ref === 'direct') return kept('asset')
  const snapshot = raw.intent === 'StampSnapshot'
  const name = raw.subject?.trim() || nameOf(raw) || 'Stamp'
  return {
    mapped: {
      kind: 'stamp',
      geometry: {
        box,
        source: snapshot
          ? { kind: 'snapshot', assetId: PENDING_ASSET_ID, mediaType: 'application/pdf' }
          : { kind: 'custom', name, assetId: PENDING_ASSET_ID, mediaType: 'application/pdf' },
      },
      subject: raw.subject ?? (snapshot ? SNAPSHOT_SUBJECT : defaultMarkupSubject('stamp')),
      style: snapshot
        ? { ...styleOf(raw, 'stamp', userUnit), lineWidthMm: 0, fillColor: null }
        : styleOf(raw, 'stamp', userUnit),
      asset: { kind: 'stamp-pdf', appearanceRef: ref },
    },
  }
}

/** A stamp's `/Name` (`/Approved`), from its serialized value. */
const nameOf = (raw: PdfRawAnnotation): string | null => {
  const name = raw.serialized.Name
  return name?.startsWith('/') ? name.slice(1) : null
}

/**
 * Bluebeam's image (`/Square /IT /SquareImage`): an image markup whose bytes come from its `/Image`
 * when that is a JPEG (`/DCTDecode`: the stream is the file); otherwise the extraction gives its
 * appearance as a one-page PDF and `finishPdfImport` makes it a custom stamp named "Image", which
 * keeps its look (a PNG would need re-encoding, not done on import).
 */
function mapImage(raw: PdfRawAnnotation, userUnit: number): MapResult {
  const box = boxOf(raw, false)
  if (!box) return kept('invalid')
  const image = raw.serialized.Image
  const imageRef = image && /^\d+ \d+ R$/.test(image) ? image : null
  const appearance = raw.appearance?.normal
  const appearanceRef = appearance && appearance !== 'direct' ? appearance : null
  if (!imageRef && !appearanceRef) return kept('asset')
  return {
    mapped: {
      kind: 'image',
      geometry: {
        box,
        assetId: PENDING_ASSET_ID,
        mediaType: 'image/jpeg',
        pixelWidth: 1,
        pixelHeight: 1,
      },
      subject: raw.subject ?? defaultMarkupSubject('image'),
      style: styleOf(raw, 'image', userUnit),
      asset: { kind: 'image', imageRef, appearanceRef },
    },
  }
}

/** A loop's vertices (no bulges: Bluebeam's `/Curves` stay in the kept appearance). */
const loopVertices = (points: readonly Point2[]): PdfMeasureVertex[] =>
  points.map((p) => ({ x: p.x, y: p.y }))

/**
 * A chain's vertices with the arcs our Export wrote as chords read back through `/AuxxBulges`
 * (`ARC_BULGES_KEY`, pdf-sketch-and-modify.md PSM gap C), when they still match the chords;
 * otherwise the points as straight vertices.
 */
function arcVertices(
  raw: PdfRawAnnotation,
  points: readonly Point2[],
  closed: boolean,
): PdfMeasureVertex[] {
  const serialized = raw.serialized[ARC_BULGES_KEY]
  const numbers = serialized?.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)
  const bulges = numbers?.map(Number)
  return (bulges && recoveredVertices(points, bulges, closed)) ?? loopVertices(points)
}

/**
 * A measurement (B2): Length (`/Line`, `/LineDimension`, or any measured line), Polylength
 * (`/PolyLine`, `/PolyLineDimension`; Revu 2015's open "Perimeter Measurement" too), Angle
 * (`/PolyLineAngle`, three vertices), Area (`/Polygon`, `/PolygonDimension` with the area bit of
 * `/MeasurementTypes` or no perimeter subject), Perimeter (a closed `/PolygonDimension` with a
 * perimeter subject and no area bit), Volume as Area with its depth (`/PolygonVolume`). Null when
 * the geometry does not make the measurement (the caller tries the plain kind).
 */
function mapMeasurement(raw: PdfRawAnnotation, userUnit: number): MapResult | null {
  const scale = importedScaleOf(raw.measure)
  const label = raw.bluebeam.label?.trim() || undefined
  const measured = (
    kind: PdfMeasurementKind,
    geometry: MappedMeasurement['geometry'],
    more: Partial<MappedMeasurement> = {},
  ): MapResult => ({
    mapped: {
      kind,
      geometry,
      subject: raw.subject ?? defaultMarkupSubject(kind),
      style: styleOf(raw, kind, userUnit),
      scale,
      ...(label ? { label } : {}),
      ...more,
    },
  })
  switch (raw.subtype) {
    case 'Line': {
      if (!raw.line) return null
      const [a, b] = raw.line
      if (distance(a, b) < 1e-6) return null
      const lineEnds = endMarkOf(raw)
      return measured(
        'measure-length',
        { a, b, offsetMm: raw.leaderMm?.length ?? 0 },
        lineEnds ? { lineEnds } : {},
      )
    }
    case 'PolyLine': {
      if (raw.intent === 'PolyLineAngle') {
        const points = raw.vertices ?? []
        if (points.length !== 3) return null
        const [a, vertex, b] = points
        const arm = Math.min(distance(a, vertex), distance(b, vertex))
        if (!(arm > 1e-6)) return null
        return measured('measure-angle', { vertex, a, b, radiusMm: arm / 2 })
      }
      const points = distinctPoints(raw.vertices ?? [], false)
      if (points.length < 2) return null
      return measured('measure-polylength', { points: arcVertices(raw, points, false) })
    }
    case 'Polygon': {
      const geometry = polygonRegion(raw)
      if (!geometry) return null
      if (raw.intent === 'PolygonVolume') {
        const depthMm = depthOf(raw)
        return measured('measure-area', geometry, depthMm ? { quantities: { depthMm } } : {})
      }
      const types = raw.bluebeam.measurementTypes
      const perimeter =
        types !== null
          ? (types & AREA_BIT) === 0 && (types & 2) !== 0
          : /perimeter/i.test(raw.subject ?? '')
      return measured(perimeter ? 'measure-perimeter' : 'measure-area', geometry)
    }
    default:
      return null
  }
}

/**
 * The rings of a `/Vertices` list that closes and starts again: each ring ends where it returns to
 * its first point (three points at least before it), the next ring starts after. One ring when the
 * list never does (or only at its end).
 */
export function closedRings(points: readonly Point2[]): Point2[][] {
  const rings: Point2[][] = []
  let ring: Point2[] = []
  for (const point of points) {
    if (ring.length >= 3 && distance(ring[0], point) < 1e-6) {
      rings.push(ring)
      ring = []
      continue
    }
    ring.push(point)
  }
  if (ring.length) rings.push(ring)
  return rings
}

/** The bulge lists of `REGION_LOOP_BULGES_KEY` (one bracketed list per loop), or null. */
function loopBulgeLists(raw: PdfRawAnnotation): number[][] | null {
  const serialized = raw.serialized[REGION_LOOP_BULGES_KEY]
  const groups = serialized?.match(/\[[^[\]]*\]/g)
  return (
    groups?.map((group) =>
      (group.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number),
    ) ?? null
  )
}

/**
 * An imported polygon as a filled region (A5): our own export's largest outline (`/Vertices`) and
 * other loops (`REGION_LOOPS_KEY`, with their arcs), else the closed rings of `/Vertices` (a
 * polygon with holes written as rings one after another) when they make a valid region, else one
 * outline. Null without three distinct points.
 */
function polygonRegion(raw: PdfRawAnnotation): PdfMeasureRegionGeometry | null {
  const outer = distinctPoints(raw.vertices ?? [], true)
  if (outer.length < 3) return null
  const own = raw.auxxLoops
  if (own?.length) {
    const bulges = loopBulgeLists(raw)
    const others = own.map((points, index) => {
      const ring = distinctPoints(points, true)
      const list = bulges?.[index]
      return (list && recoveredVertices(ring, list, true)) ?? loopVertices(ring)
    })
    const loops = [arcVertices(raw, outer, true), ...others]
    if (others.every((loop) => loop.length >= 2) && !regionIssues(loops).length) return { loops }
  }
  const rings = closedRings(raw.vertices ?? []).map((ring) => distinctPoints(ring, true))
  if (rings.length > 1 && rings.every((ring) => ring.length >= 3)) {
    const loops = rings.map((ring) => loopVertices(ring))
    if (!regionIssues(loops).length) return { loops }
  }
  return { loops: [arcVertices(raw, outer, true)] }
}

/** A volume's depth in real mm from `/Depth` and `/DepthUnit`, or null. */
function depthOf(raw: PdfRawAnnotation): number | null {
  const { depth, depthUnit } = raw.bluebeam
  if (depth === null || !(depth > 0)) return null
  const mm = unitMm(depthUnit)
  return mm === null ? null : depth * mm
}

/** Whether a mapped kind is a measurement. */
export const isMappedMeasurement = (mapped: MappedAnnotation): mapped is MappedMeasurement =>
  mapped.kind.startsWith('measure-')

/** The kinds a measurement falls back to when it does not make a valid measurement. */
export function plainFallback(raw: PdfRawAnnotation, userUnit = 1): MapResult {
  return mapAnnotation({ ...raw, measure: null, intent: null }, userUnit)
}

export type { PdfMarkupKind }
