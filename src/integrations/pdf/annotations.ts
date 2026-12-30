/**
 * The raw annotation reader of the PDF import (PDF-4 brief, P4-b; PDF-4 plan): every page's
 * `/Annots` read with pdf-lib into plain, serializable data (structured-cloneable, JSON-safe) that
 * the import mapping (`src/pdf/import`) turns into markups. Nothing here knows the PDF document
 * model; this module only describes what the file says.
 *
 * - **Geometry** is in page millimetres (`./page-geometry`: from the lower-left corner of the
 *   unrotated page box, Y up), with the frame pdf.js reads (crop box clipped to the media box, and
 *   `UserUnit`), so imported markups land where pdf.js draws the annotations.
 * - **Review keys** (`/NM`, `/Subj`, `/T`, `/Contents`, dates, colours, opacity, border, line ends)
 *   are decoded; dates become ISO 8601, colours `#rrggbb`.
 * - **`/Measure`** is read as its number formats with the real mm per paper mm of `/X` (as
 *   `./viewports` reads a viewport's), and the page's `/VP` viewports come from `./viewports`.
 * - **Bluebeam's keys** are collected as plain values; `/GroupNesting` is resolved into a group
 *   tree per page (the samples: `[name, ...nested groups as arrays of the same shape, ...member
 *   /NM names]`, its leaves the head and every annotation replying to it with `/RT /Group`).
 * - **Replies** (`/IRT`) and popups are resolved to annotation indexes on the same page.
 * - **Links** (`/Link`): the action (`/A`) or destination (`/Dest`) resolved to a page of this file
 *   (named destinations through the catalog's `/Names /Dests` tree or `/Dests`), a page of another
 *   file (`/GoToR`), a URI, or the name of an action not modeled (`link`).
 * - **Every key** is also kept serialized (`serialized`: pdf-lib's `toString()` of the value as it
 *   stands in the dictionary, references as `N G R` into the original file) for the unmodeled-key
 *   split and the verbatim export of untouched markups.
 *
 * Runs in a worker for the import (`./annotations-worker`). pdf-lib is loaded on first use.
 */
import type {
  PDFArray as PDFArrayType,
  PDFDict as PDFDictType,
  PDFDocument,
  PDFObject,
  PDFPage,
} from 'pdf-lib'
import {
  type PdfBox,
  type PdfPageFrame,
  type PdfPoint,
  type PdfRotation,
  mmPerUserUnit,
  normalizeRotation,
  pageSizeMm,
  userSpaceToPageMm,
} from './page-geometry'
import { type PdfSourceViewport, pageViewports, unitMm } from './viewports'

/**
 * A PDF object as plain data. Strings are decoded text; a name is `{ name }`; a dictionary
 * `{ dict }`; a stream only its dictionary (`{ stream }`, never its bytes); a reference that is
 * not followed (a cycle, or too deep) `{ ref: 'N G R' }`.
 */
export type PdfRawValue =
  | null
  | boolean
  | number
  | string
  | { name: string }
  | { ref: string }
  | PdfRawValue[]
  | { dict: { [key: string]: PdfRawValue } }
  | { stream: { [key: string]: PdfRawValue } }

/** One number format of a measure dictionary (ISO 32000-1 table 263). */
export interface PdfRawNumberFormat {
  /** `/U`, the unit label ("ft"), or null. */
  unit: string | null
  /** `/C`, this unit per unit of the format before it (the first: per user space unit). */
  factor: number | null
  /** `/F`: `D` decimal, `F` fraction, `R` round, `T` truncate; null when absent (`D`). */
  display: string | null
  /** `/D`, decimal precision (10, 100…) or fraction denominator (8, 16…). */
  precision: number | null
  /** `/FD`, fractions shown without reducing. */
  fractionDisplay: boolean | null
  /** `/RT`, `/RD`, `/PS`, `/SS`: thousands and decimal separators, prefix and suffix. */
  thousands: string | null
  decimal: string | null
  prefix: string | null
  suffix: string | null
  /** `/O`: `S` suffix, `P` prefix of the unit label. */
  labelPosition: string | null
}

/** Keys of a measure dictionary read as number format arrays (`/V` is Bluebeam's volume). */
export const PDF_MEASURE_FORMAT_KEYS = ['X', 'Y', 'D', 'A', 'T', 'S', 'V'] as const
export type PdfMeasureFormatKey = (typeof PDF_MEASURE_FORMAT_KEYS)[number]

/** An annotation's `/Measure` (ISO 32000-1 §12.9, table 261). */
export interface PdfRawMeasure {
  /** `/Subtype`: `RL` rectilinear, `GEO` geospatial (not read further). */
  subtype: string | null
  /** `/R`, the scale text the writer gave (`3.0014 in = 24 ft' in"`). */
  ratioText: string | null
  /**
   * Real mm per paper mm from the first `/X` format (`C` × mm of `/U` ÷ paper mm per user space
   * unit, with the page's `UserUnit`), or null when its unit is not known.
   */
  realMmPerPaperMm: number | null
  /** The number format arrays present (empty arrays are left out). */
  formats: Partial<Record<PdfMeasureFormatKey, PdfRawNumberFormat[]>>
  /** `/O`, the origin in user space, or null. */
  origin: [number, number] | null
  /** `/CYX`, or null. */
  cyx: number | null
  /** The other keys (`/TargetUnitConversion` among them), plain. */
  extra: { [key: string]: PdfRawValue }
  /** The dictionary's reference when it is indirect (shared by several annotations), else null. */
  ref: string | null
}

/** Bluebeam's own annotation keys (PDF-4 plan tables), collected in `bluebeam.keys` when present. */
export const BLUEBEAM_ANNOTATION_KEYS = [
  'GroupNesting',
  'GroupRotation',
  'Rotation',
  'BSIColumnData',
  'Sequence',
  'Pattern',
  'PatternName',
  'PatternScale',
  'PatternColor',
  'FillOpacity',
  'LineStyle',
  'LineStyleName',
  'Curves',
  'Shape',
  'MeasurementTypes',
  'Depth',
  'DepthUnit',
  'SlopeType',
  'PitchRun',
  'RiseDrop',
  'AlignOnSegment',
  'Label',
  'Segments',
  'CapLead',
  'CaptionRotation',
] as const

/** Bluebeam's keys of one annotation. */
export interface PdfRawBluebeam {
  /** `/MeasurementTypes` (bit flags: 128 measurement, 1 area, 2 length, 1024 angle). */
  measurementTypes: number | null
  /** `/Label`. */
  label: string | null
  /** `/Depth` and `/DepthUnit` (Volume, `/PolygonVolume`). */
  depth: number | null
  depthUnit: string | null
  /** `/PatternName` ("Concrete"); the tiling stream is `keys.Pattern`. */
  patternName: string | null
  /** `/LineStyleName` ("Tracks"). */
  lineStyleName: string | null
  /** `/BSIColumnData`: this markup's custom column values in column order, plain. */
  columnData: PdfRawValue[] | null
  /** Every Bluebeam key present (`BLUEBEAM_ANNOTATION_KEYS`), plain, `/Pattern` as `{ stream }`. */
  keys: { [key: string]: PdfRawValue }
}

/** `/BS` (or `/Border`) of an annotation, in page mm. */
export interface PdfRawBorder {
  widthMm: number
  /** `/S`: `S` solid, `D` dashed, `B` beveled, `I` inset, `U` underline. */
  style: string
  /** `/D` dash array in page mm, or null. */
  dashMm: number[] | null
}

/** An annotation's appearance (`/AP`). */
export interface PdfRawAppearance {
  /**
   * The normal appearance (`/AP /N`) as a reference `N G R` to its form XObject in the original
   * file, `'direct'` for a stream that is not indirect (not possible in a valid file), or null.
   * With appearance states (`/N` a dictionary), the reference of the state `/AS` names.
   */
  normal: string | null
  /** The state names when `/N` is a dictionary of states, else null. */
  states: string[] | null
  /** `/AS`, or null. */
  state: string | null
  /** `/BBox` and `/Matrix` of the normal appearance's form, when it is a stream. */
  bbox: [number, number, number, number] | null
  matrix: [number, number, number, number, number, number] | null
}

/**
 * The view of a destination (ISO 32000-1 §12.3.2.2): its fit type (`XYZ`, `Fit`, `FitH` …) and,
 * for `/XYZ`, the target page's point at the window's upper-left corner in page mm of that page
 * (each null when the file leaves it unchanged) and the zoom (null when 0 or null: unchanged).
 */
export interface PdfRawDestinationView {
  fit: string
  leftMm: number | null
  topMm: number | null
  zoom: number | null
  /**
   * `/FitR left bottom right top`: the box in page mm of the target page; absent for every other
   * fit or an unreadable box.
   */
  boxMm?: PdfBox
}

/**
 * What a `/Link` opens:
 * - `page`: a page of this file (`/GoTo`, or `/Dest` explicit or named), from 0, with its view;
 *   `named` is the destination's name when it was named;
 * - `remote`: a page of another file (`/GoToR`): its file specification as written (`/UF`, else
 *   `/F`) and the page from 0 when `/D` is explicit, else the destination's name;
 * - `uri`: `/URI`;
 * - `other`: any other action (`JavaScript`, `Named`, `Launch` …) or a destination that does not
 *   resolve, by the action's `/S` (`Dest` for an unresolved `/Dest`).
 */
export type PdfRawLink =
  | { kind: 'page'; pageIndex: number; view: PdfRawDestinationView; named: string | null }
  | {
      kind: 'remote'
      file: string
      pageIndex: number | null
      named: string | null
      /**
       * `/FitR` of an explicit `/D`: the box in the other file's user space, points (its pages are
       * not known here); absent otherwise.
       */
      fitRPt?: PdfBox
    }
  | { kind: 'uri'; uri: string }
  | { kind: 'other'; action: string }

/** One annotation of a page, as the file says it. */
export interface PdfRawAnnotation {
  /** Its position in the page's `/Annots`, from 0 (entries that are no dictionary keep theirs). */
  index: number
  /** Its reference `N G R` in the original file, or null for a direct dictionary. */
  ref: string | null
  /** `/Subtype` ("Line", "FreeText"), '' when missing. */
  subtype: string
  /** `/IT`, the intent ("LineDimension", "PolyLineAngle", "FreeTextCallout"), or null. */
  intent: string | null
  nm: string | null
  subject: string | null
  /** `/T`. */
  author: string | null
  contents: string | null
  /** `/RC` (XHTML; a stream's text when written as a stream). */
  richText: string | null
  /** `/DS` and `/DA` text, `/Q` quadding. */
  defaultStyle: string | null
  defaultAppearance: string | null
  quadding: number | null
  /** `/CreationDate` and `/M` as ISO 8601, null when absent or unreadable. */
  createdAt: string | null
  modifiedAt: string | null
  /** `/F` flags (0 when absent). */
  flags: number
  /** `/C` and `/IC` as `#rrggbb` (gray and CMYK converted); null when absent or empty. */
  strokeColor: string | null
  interiorColor: string | null
  /** `/CA` (1 when absent). */
  opacity: number
  /** Bluebeam's `/FillOpacity`, or null. */
  fillOpacity: number | null
  /** `/BM` blend mode name, or null. */
  blendMode: string | null
  border: PdfRawBorder | null
  /** `/BE`: `S` `C` cloudy with intensity `I`. */
  borderEffect: { style: string; intensity: number } | null
  /** `/LE` names (one for `/FreeText`, two for lines), or null. */
  lineEnds: string[] | null
  /** `/Rect`, normalized, in page mm; null when unreadable. */
  rect: PdfBox | null
  /** `/RD` insets (left, bottom, right, top) in page mm, or null. */
  rectDifferencesMm: [number, number, number, number] | null
  /**
   * `/L` (lines), `/Vertices` (polylines, polygons), `/InkList`, `/QuadPoints` (four points per
   * quad in file order), `/CL` (callout leader from its tip), all in page mm.
   */
  line: [PdfPoint, PdfPoint] | null
  vertices: PdfPoint[] | null
  /**
   * `/AuxxLoops`: the other loops of one of our areas or perimeters beyond `/Vertices`, in page mm;
   * absent when the key is.
   */
  auxxLoops?: PdfPoint[][]
  inkList: PdfPoint[][] | null
  quadPoints: PdfPoint[][] | null
  calloutLine: PdfPoint[] | null
  /** `/LL`, `/LLE`, `/LLO` of a line in page mm (leader lines of a dimension), or null. */
  leaderMm: { length: number; extension: number; offset: number } | null
  /** `/Rotation` and `/GroupRotation` in degrees (Bluebeam), or null. */
  rotationDeg: number | null
  groupRotationDeg: number | null
  /**
   * `/IRT` as the index of the annotation it replies to on this page (null when absent or off
   * the page; `inReplyToRef` keeps the reference then).
   */
  inReplyTo: number | null
  inReplyToRef: string | null
  /** `/RT`: `R` (a reply, the default with `/IRT`) or `Group`; null without `/IRT`. */
  replyType: 'R' | 'Group' | null
  /** `/State` and `/StateModel` of a review status reply. */
  state: string | null
  stateModel: string | null
  /** `/Popup` of a markup and `/Parent` of a popup, as annotation indexes on this page. */
  popup: number | null
  parent: number | null
  /** `/OC`: an optional content group's reference and `/Name`. */
  optionalContent: { ref: string | null; name: string | null } | null
  appearance: PdfRawAppearance | null
  measure: PdfRawMeasure | null
  bluebeam: PdfRawBluebeam
  /** A `/Link`'s action or destination; null for other subtypes and a link without either. */
  link: PdfRawLink | null
  /**
   * `/AuxxId`: the id of the markup Auxx PDF wrote this annotation for; absent when the key is.
   */
  auxxId?: string
  /** `/AuxxDerived true`: written for a record that is not a markup of its own (zones as polygons). */
  auxxDerived?: true
  /**
   * `/AuxxCondition` and `/AuxxConditionName`: a measurement's condition id and name as Auxx PDF
   * wrote them; absent when the keys are.
   */
  auxxCondition?: string
  auxxConditionName?: string
  /** Every key of the dictionary, in file order. */
  keys: string[]
  /** Every key's value serialized as written (pdf-lib `toString()`; references `N G R`). */
  serialized: { [key: string]: string }
}

/**
 * A group of annotations on a page. Bluebeam's (`/GroupNesting` on the head) carry a name and
 * may nest; an ISO group without `/GroupNesting` (a head with `/RT /Group` replies) has name null.
 */
export interface PdfRawGroup {
  /** The group's name (`/GroupNesting` first item, or a nested array's), or null. */
  name: string | null
  /** The annotation carrying `/GroupNesting` (the head every member replies to), by index. */
  headIndex: number
  /** The annotations directly in this group (not in a nested one), by index. */
  memberIndexes: number[]
  /** The member `/NM` names directly in this group as written, including ones not found. */
  memberNms: string[]
  /** Nested groups, in file order. */
  groups: PdfRawGroup[]
  /** The head's `/GroupRotation` (top level only), or null. */
  rotationDeg: number | null
}

/** One page. */
export interface PdfRawAnnotationPage {
  pageIndex: number
  frame: PdfPageFrame
  /** Unrotated page size in mm. */
  widthMm: number
  heightMm: number
  rotation: PdfRotation
  /** Every annotation dictionary of `/Annots`, in file order. */
  annotations: PdfRawAnnotation[]
  /** The top-level groups of the page (nested ones inside), in head order. */
  groups: PdfRawGroup[]
  /** `/VP` viewports with a readable scale (`./viewports`). */
  viewports: PdfSourceViewport[]
  /** Annotation entries that could not be read (no dictionary, or an error), by index. */
  skipped: number[]
  /** True when the page itself could not be read (no annotations then). */
  unreadable: boolean
}

/** A custom column of the catalog's `/BSIAnnotColumns`. */
export interface PdfRawColumn {
  /** `/Subtype` ("Formula", "Text", …). */
  subtype: string | null
  name: string | null
  displayOrder: number | null
  /** `/Format` name and `/Precision` of a number column, `/Expression` of a formula ("[Length]"). */
  format: string | null
  precision: number | null
  expression: string | null
  multiline: boolean | null
  /** Every key, plain (the ones above included). */
  keys: { [key: string]: PdfRawValue }
}

/** What `readPdfAnnotations` returns. */
export interface PdfRawAnnotationFile {
  pageCount: number
  pages: PdfRawAnnotationPage[]
  /** `/BSIAnnotColumns` of the catalog (empty when absent). */
  columns: PdfRawColumn[]
  /** `/BSISequences` of the catalog, plain, or null. */
  sequences: PdfRawValue | null
  /** Number of annotation dictionaries read, all pages. */
  annotationCount: number
  /**
   * The catalog's `/AuxxData`, read by `readPdfAnnotations` only: the decoded JSON text and the
   * asset streams its `/AuxxAssets` names. Absent without the key.
   */
  auxxData?: PdfRawAuxxData
}

/** What the catalog's `/AuxxData` holds, as the file says it (`readAuxxData`). */
export interface PdfRawAuxxData {
  /** The stream's decoded text (UTF-8), or null when it could not be decoded. */
  text: string | null
  /** The streams of `/AuxxAssets`, by key (the asset id), decoded. */
  assets: { id: string; bytes: Uint8Array; mime: string | null }[]
}

export interface ReadPdfAnnotationsOptions {
  /** Called after each page with pages done and the page count. */
  onProgress?: (done: number, total: number) => void
}

/** Refusal of bytes pdf-lib cannot read. */
export const PDF_ANNOTATIONS_UNREADABLE_REASON = 'This file could not be read as a PDF.'

type PdfLib = typeof import('pdf-lib')

let pdfLibPromise: Promise<PdfLib> | undefined
const loadPdfLib = (): Promise<PdfLib> => {
  pdfLibPromise ??= import('pdf-lib').catch((error: unknown) => {
    pdfLibPromise = undefined
    throw error
  })
  return pdfLibPromise
}

/**
 * Reads every page's annotations of the PDF in `bytes`. Throws an `Error` with
 * `PDF_ANNOTATIONS_UNREADABLE_REASON` when pdf-lib cannot read the file; a page or an annotation
 * that cannot be read is marked (`unreadable`, `skipped`) and the rest read on.
 */
export async function readPdfAnnotations(
  bytes: Uint8Array,
  options: ReadPdfAnnotationsOptions = {},
): Promise<PdfRawAnnotationFile> {
  const lib = await loadPdfLib()
  let doc: PDFDocument
  let pages: PDFPage[]
  try {
    doc = await lib.PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    })
    pages = doc.getPages()
  } catch {
    throw new Error(PDF_ANNOTATIONS_UNREADABLE_REASON)
  }
  const file = readDocumentAnnotations(lib, doc, pages, options)
  const auxxData = readAuxxData(lib, doc)
  return auxxData ? { ...file, auxxData } : file
}

/**
 * The catalog's `/AuxxData` stream: its text and the asset streams of its `/AuxxAssets` dictionary;
 * null when the catalog has no such stream. Never throws.
 */
export function readAuxxData(lib: PdfLib, doc: PDFDocument): PdfRawAuxxData | null {
  const N = (name: string) => lib.PDFName.of(name)
  const bytesOf = (stream: PDFObject | undefined): Uint8Array | null => {
    try {
      if (stream instanceof lib.PDFRawStream) return lib.decodePDFRawStream(stream).decode()
      if (stream instanceof lib.PDFStream) return stream.getContents()
    } catch {
      /* not decodable */
    }
    return null
  }
  let stream: PDFObject | undefined
  try {
    stream = doc.catalog.lookup(N('AuxxData'))
  } catch {
    return null
  }
  if (!(stream instanceof lib.PDFStream)) return null
  const raw = bytesOf(stream)
  let text: string | null = null
  if (raw)
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(raw)
    } catch {
      text = legacyPayloadText(raw)
    }
  const assets: PdfRawAuxxData['assets'] = []
  try {
    const list = stream.dict.lookup(N('AuxxAssets'))
    if (list instanceof lib.PDFDict)
      for (const [key, value] of list.entries()) {
        const target = value instanceof lib.PDFRef ? doc.context.lookup(value) : value
        if (!(target instanceof lib.PDFStream)) continue
        const bytes = bytesOf(target)
        if (!bytes) continue
        const mime = target.dict.lookup(N('AuxxMime'))
        assets.push({
          id: key.decodeText(),
          bytes,
          mime:
            mime instanceof lib.PDFString || mime instanceof lib.PDFHexString
              ? mime.decodeText()
              : null,
        })
      }
  } catch {
    /* the payload is read without its assets */
  }
  return { text, assets }
}

/**
 * A payload saved by 0.1.29 and earlier: pdf-lib wrote its string one byte per character, the low
 * byte of each UTF-16 unit. Text up to U+00FF (`ft²`, `½`, `×`) reads back as written (each byte
 * as the character of its code, not `TextDecoder('latin1')`, which is windows-1252). A raw control
 * byte can only be a cut character (JSON escapes real ones): read as General Punctuation, where
 * most of them come from (`–` U+2013 was 0x13). Other cut characters stay wrong but readable.
 */
function legacyPayloadText(bytes: Uint8Array): string {
  const units = Uint16Array.from(bytes, (byte) => (byte < 0x20 ? 0x2000 + byte : byte))
  let text = ''
  for (let i = 0; i < units.length; i += 0x8000)
    text += String.fromCharCode(...units.subarray(i, i + 0x8000))
  return text
}

/** `readPdfAnnotations` on a document already loaded with pdf-lib (`lib` its module). */
export function readDocumentAnnotations(
  lib: PdfLib,
  doc: PDFDocument,
  pages: PDFPage[] = doc.getPages(),
  options: ReadPdfAnnotationsOptions = {},
): PdfRawAnnotationFile {
  const reader = new AnnotationReader(lib, doc, pages)
  const result: PdfRawAnnotationPage[] = []
  let annotationCount = 0
  for (const [pageIndex, page] of pages.entries()) {
    const read = reader.page(pageIndex, page)
    annotationCount += read.annotations.length
    result.push(read)
    options.onProgress?.(pageIndex + 1, pages.length)
  }
  return {
    pageCount: pages.length,
    pages: result,
    columns: reader.columns(),
    sequences: reader.catalogValue('BSISequences'),
    annotationCount,
  }
}

/** The page frame pdf.js reads: the crop box clipped to the media box, and `UserUnit`. */
export function pageFrameOf(lib: PdfLib, page: PDFPage): PdfPageFrame {
  const box = (value: PDFObject | undefined): [number, number, number, number] | null => {
    const array = value instanceof lib.PDFArray ? value : null
    if (!array || array.size() < 4) return null
    const n = [0, 1, 2, 3].map((i) => numberOf(lib, array.lookup(i)) ?? Number.NaN)
    if (n.some((v) => !Number.isFinite(v))) return null
    return [Math.min(n[0], n[2]), Math.min(n[1], n[3]), Math.max(n[0], n[2]), Math.max(n[1], n[3])]
  }
  const media = box(page.node.MediaBox()) ?? [0, 0, 612, 792]
  const crop = box(page.node.CropBox())
  let view = media
  if (crop) {
    const clipped: [number, number, number, number] = [
      Math.max(crop[0], media[0]),
      Math.max(crop[1], media[1]),
      Math.min(crop[2], media[2]),
      Math.min(crop[3], media[3]),
    ]
    if (clipped[2] > clipped[0] && clipped[3] > clipped[1]) view = clipped
  }
  const unit = numberOf(lib, page.node.lookup(lib.PDFName.of('UserUnit')))
  return { view, userUnit: unit !== null && unit > 0 ? unit : 1 }
}

/** A number, or null. */
function numberOf(lib: PdfLib, value: PDFObject | undefined): number | null {
  if (!(value instanceof lib.PDFNumber)) return null
  const n = value.asNumber()
  return Number.isFinite(n) ? n : null
}

/**
 * A PDF date (`D:YYYYMMDDHHmmSSOHH'mm'`, every part after the year optional) as ISO 8601 in UTC,
 * or null when it does not read as one.
 */
export function pdfDateToIso(text: string): string | null {
  const match =
    /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?\s*(?:([Zz+-])\s*(\d{2})?'?\s*(\d{2})?'?)?/.exec(
      text.trim(),
    )
  if (!match) return null
  const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00', sign, oh = '00', om = '00'] =
    match
  let ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)
  if (sign === '+' || sign === '-') {
    const offset = (+oh * 60 + +om) * 60_000
    ms += sign === '+' ? -offset : offset
  }
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toISOString()
}

/** A `/C`-style colour array (0, 1, 3 or 4 components in 0..1) as `#rrggbb`, or null. */
export function colorHex(components: readonly number[]): string | null {
  let rgb: number[]
  switch (components.length) {
    case 1:
      rgb = [components[0], components[0], components[0]]
      break
    case 3:
      rgb = [...components]
      break
    case 4: {
      const [c, m, y, k] = components
      rgb = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]
      break
    }
    default:
      return null
  }
  if (rgb.some((v) => !Number.isFinite(v))) return null
  return `#${rgb
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`
}

/** Depth to which `plainOf` follows nested objects and references. */
const PLAIN_DEPTH = 12

/** `/AuxxId`, `/AuxxDerived` and the condition keys of an annotation, present only when set. */
function auxxKeys(
  id: string | null,
  derived: PDFObject | undefined,
  condition: string | null,
  conditionName: string | null,
): Pick<PdfRawAnnotation, 'auxxId' | 'auxxDerived' | 'auxxCondition' | 'auxxConditionName'> {
  const isTrue = !!derived && derived.toString() === 'true'
  return {
    ...(id ? { auxxId: id } : {}),
    ...(isTrue ? { auxxDerived: true as const } : {}),
    ...(condition ? { auxxCondition: condition } : {}),
    ...(condition && conditionName ? { auxxConditionName: conditionName } : {}),
  }
}

/** Reads one document's annotations; keeps the catalog lookups. */
class AnnotationReader {
  private readonly lib: PdfLib
  private readonly doc: PDFDocument
  private readonly N: (name: string) => ReturnType<PdfLib['PDFName']['of']>
  private readonly pages: readonly PDFPage[]
  private pageIndexByRef: Map<string, number> | null = null
  private namedDests: Map<string, PDFObject> | null = null

  constructor(lib: PdfLib, doc: PDFDocument, pages: readonly PDFPage[]) {
    this.lib = lib
    this.doc = doc
    this.pages = pages
    const names = new Map<string, ReturnType<PdfLib['PDFName']['of']>>()
    this.N = (name) => {
      let value = names.get(name)
      if (!value) {
        value = lib.PDFName.of(name)
        names.set(name, value)
      }
      return value
    }
  }

  /** A catalog key, plain, or null. */
  catalogValue(key: string): PdfRawValue | null {
    try {
      const value = this.doc.catalog.get(this.N(key))
      return value === undefined ? null : this.plain(value)
    } catch {
      return null
    }
  }

  /** `/BSIAnnotColumns`. */
  columns(): PdfRawColumn[] {
    const { lib } = this
    let columns: PDFObject | undefined
    try {
      columns = this.doc.catalog.lookup(this.N('BSIAnnotColumns'))
    } catch {
      return []
    }
    if (!(columns instanceof lib.PDFArray)) return []
    const result: PdfRawColumn[] = []
    for (let i = 0; i < columns.size(); i++) {
      const column = columns.lookup(i)
      if (!(column instanceof lib.PDFDict)) continue
      const multiline = column.lookup(this.N('Multiline'))
      result.push({
        subtype: this.nameOf(column.lookup(this.N('Subtype'))),
        name: this.textOf(column.lookup(this.N('Name'))),
        displayOrder: numberOf(lib, column.lookup(this.N('DisplayOrder'))),
        format: this.nameOf(column.lookup(this.N('Format'))),
        precision: numberOf(lib, column.lookup(this.N('Precision'))),
        expression: this.textOf(column.lookup(this.N('Expression'))),
        multiline: multiline instanceof lib.PDFBool ? multiline.asBoolean() : null,
        keys: this.plainEntries(column),
      })
    }
    return result
  }

  page(pageIndex: number, page: PDFPage): PdfRawAnnotationPage {
    const { lib } = this
    let frame: PdfPageFrame = { view: [0, 0, 612, 792], userUnit: 1 }
    let rotation: PdfRotation = 0
    const empty = (unreadable: boolean): PdfRawAnnotationPage => ({
      pageIndex,
      frame,
      ...pageSizeMm(frame),
      rotation,
      annotations: [],
      groups: [],
      viewports: [],
      skipped: [],
      unreadable,
    })
    let annots: PDFObject | undefined
    try {
      frame = pageFrameOf(lib, page)
      rotation = normalizeRotation(numberOf(lib, page.node.Rotate()) ?? 0)
      annots = page.node.lookup(this.N('Annots'))
    } catch {
      return empty(true)
    }
    const result = empty(false)
    try {
      result.viewports = pageViewports(lib, page.node)
    } catch {
      result.viewports = []
    }
    if (!(annots instanceof lib.PDFArray)) return result
    const geometry = new PageGeometry(frame)
    const indexByRef = new Map<string, number>()
    const dicts: { index: number; dict: PDFDictType }[] = []
    for (let index = 0; index < annots.size(); index++) {
      try {
        const entry = annots.get(index)
        const dict = annots.lookup(index)
        if (!(dict instanceof lib.PDFDict)) {
          result.skipped.push(index)
          continue
        }
        if (entry instanceof lib.PDFRef) indexByRef.set(entry.toString(), index)
        dicts.push({ index, dict })
      } catch {
        result.skipped.push(index)
      }
    }
    const refs = new Map<number, string>()
    for (const [ref, index] of indexByRef) refs.set(index, ref)
    for (const { index, dict } of dicts) {
      try {
        result.annotations.push(
          this.annotation(index, refs.get(index) ?? null, dict, geometry, indexByRef),
        )
      } catch {
        result.skipped.push(index)
      }
    }
    result.skipped.sort((a, b) => a - b)
    result.groups = this.groups(result.annotations, dicts)
    return result
  }

  private annotation(
    index: number,
    ref: string | null,
    dict: PDFDictType,
    geometry: PageGeometry,
    indexByRef: ReadonlyMap<string, number>,
  ): PdfRawAnnotation {
    const { lib, N } = this
    const get = (key: string) => dict.lookup(N(key))
    const text = (key: string) => this.textOf(get(key))
    const name = (key: string) => this.nameOf(get(key))
    const num = (key: string) => numberOf(lib, get(key))
    const refOf = (key: string): string | null => {
      const value = dict.get(N(key))
      return value instanceof lib.PDFRef ? value.toString() : null
    }
    const indexOf = (key: string): number | null => {
      const r = refOf(key)
      return r === null ? null : (indexByRef.get(r) ?? null)
    }
    const date = (key: string) => {
      const value = text(key)
      return value === null ? null : pdfDateToIso(value)
    }
    const color = (key: string) => {
      const numbers = this.numbers(get(key))
      return numbers && numbers.length > 0 ? colorHex(numbers) : null
    }
    const flat = (key: string) => this.numbers(get(key))

    const keys: string[] = []
    const serialized: { [key: string]: string } = {}
    for (const [key, value] of dict.entries()) {
      const k = key.decodeText()
      keys.push(k)
      serialized[k] = value.toString()
    }

    const rectNumbers = flat('Rect')
    const rect = rectNumbers && rectNumbers.length >= 4 ? geometry.box(rectNumbers) : null
    const rd = flat('RD')
    const lineNumbers = flat('L')
    const line =
      lineNumbers && lineNumbers.length >= 4
        ? (geometry.points(lineNumbers.slice(0, 4)) as [PdfPoint, PdfPoint])
        : null
    const vertices = flat('Vertices')
    const cl = flat('CL')
    const quads = flat('QuadPoints')
    const ink = get('InkList')
    const inkList =
      ink instanceof lib.PDFArray
        ? Array.from({ length: ink.size() }, (_, i) => this.numbers(ink.lookup(i)))
            .filter((stroke): stroke is number[] => stroke !== null)
            .map((stroke) => geometry.points(stroke))
        : null
    const loopsValue = get('AuxxLoops')
    const auxxLoops =
      loopsValue instanceof lib.PDFArray
        ? Array.from({ length: loopsValue.size() }, (_, i) => this.numbers(loopsValue.lookup(i)))
            .filter((loop): loop is number[] => loop !== null)
            .map((loop) => geometry.points(loop))
        : null
    const ll = num('LL')
    const lle = num('LLE')
    const llo = num('LLO')

    const replyRef = refOf('IRT')
    const rt = name('RT')
    const oc = get('OC')
    const leInfo = get('LE')
    const lineEnds =
      leInfo instanceof lib.PDFArray
        ? Array.from({ length: leInfo.size() }, (_, i) => this.nameOf(leInfo.lookup(i)) ?? 'None')
        : leInfo instanceof lib.PDFName
          ? [leInfo.decodeText()]
          : null
    const be = get('BE')
    const ca = num('CA')

    return {
      index,
      ref,
      subtype: name('Subtype') ?? '',
      intent: name('IT'),
      nm: text('NM'),
      subject: text('Subj'),
      author: text('T'),
      contents: text('Contents'),
      richText: this.textOrStreamText(get('RC')),
      defaultStyle: text('DS'),
      defaultAppearance: text('DA'),
      quadding: num('Q'),
      createdAt: date('CreationDate'),
      modifiedAt: date('M'),
      flags: num('F') ?? 0,
      strokeColor: color('C'),
      interiorColor: color('IC'),
      opacity: ca ?? 1,
      fillOpacity: num('FillOpacity'),
      blendMode: name('BM'),
      border: this.border(dict, geometry),
      borderEffect:
        be instanceof lib.PDFDict
          ? {
              style: this.nameOf(be.lookup(N('S'))) ?? 'S',
              intensity: numberOf(lib, be.lookup(N('I'))) ?? 0,
            }
          : null,
      lineEnds,
      rect,
      rectDifferencesMm:
        rd && rd.length >= 4
          ? (rd.slice(0, 4).map((v) => v * geometry.mm) as [number, number, number, number])
          : null,
      line,
      vertices: vertices ? geometry.points(vertices) : null,
      ...(auxxLoops ? { auxxLoops } : {}),
      inkList,
      quadPoints: quads
        ? Array.from({ length: Math.floor(quads.length / 8) }, (_, q) =>
            geometry.points(quads.slice(q * 8, q * 8 + 8)),
          )
        : null,
      calloutLine: cl ? geometry.points(cl) : null,
      leaderMm:
        ll !== null || lle !== null || llo !== null
          ? {
              length: (ll ?? 0) * geometry.mm,
              extension: (lle ?? 0) * geometry.mm,
              offset: (llo ?? 0) * geometry.mm,
            }
          : null,
      rotationDeg: num('Rotation'),
      groupRotationDeg: num('GroupRotation'),
      inReplyTo: replyRef === null ? null : (indexByRef.get(replyRef) ?? null),
      inReplyToRef: replyRef,
      replyType: dict.has(N('IRT')) ? (rt === 'Group' ? 'Group' : 'R') : null,
      state: text('State'),
      stateModel: text('StateModel'),
      popup: indexOf('Popup'),
      parent: indexOf('Parent'),
      optionalContent:
        oc instanceof lib.PDFDict
          ? { ref: refOf('OC'), name: this.textOf(oc.lookup(N('Name'))) }
          : null,
      appearance: this.appearance(get('AP'), name('AS')),
      measure: this.measure(dict, geometry),
      bluebeam: this.bluebeam(dict),
      link: name('Subtype') === 'Link' ? this.link(dict) : null,
      ...auxxKeys(
        text('AuxxId'),
        get('AuxxDerived'),
        text('AuxxCondition'),
        text('AuxxConditionName'),
      ),
      keys,
      serialized,
    }
  }

  /** A `/Link`'s action (`/A` first, as viewers read it) or destination, or null. */
  private link(dict: PDFDictType): PdfRawLink | null {
    const { lib, N } = this
    const action = dict.lookup(N('A'))
    if (action instanceof lib.PDFDict) {
      const type = this.nameOf(action.lookup(N('S'))) ?? ''
      switch (type) {
        case 'GoTo':
          return this.localDestination(action.lookup(N('D'))) ?? { kind: 'other', action: type }
        case 'GoToR': {
          const file = this.fileSpecification(action.lookup(N('F')))
          if (!file) return { kind: 'other', action: type }
          const d = action.lookup(N('D'))
          const first = d instanceof lib.PDFArray && d.size() > 0 ? d.lookup(0) : undefined
          const page = numberOf(lib, first)
          const fitRPt =
            d instanceof lib.PDFArray && this.nameOf(d.lookup(1)) === 'FitR'
              ? this.fitRBox(d)
              : null
          return {
            kind: 'remote',
            file,
            pageIndex: page !== null && Number.isSafeInteger(page) && page >= 0 ? page : null,
            named: this.textOf(d, false) ?? this.nameOf(d),
            ...(fitRPt ? { fitRPt } : {}),
          }
        }
        case 'URI': {
          const uri = this.textOf(action.lookup(N('URI')))
          return uri ? { kind: 'uri', uri: uri.trim() } : { kind: 'other', action: type }
        }
        default:
          return { kind: 'other', action: type }
      }
    }
    const dest = dict.lookup(N('Dest'))
    if (dest === undefined) return null
    return this.localDestination(dest) ?? { kind: 'other', action: 'Dest' }
  }

  /**
   * A destination of this file (explicit, or named through `/Names /Dests` or the catalog's
   * `/Dests`; a dictionary's `/D`) as its page and view, or null when it does not resolve.
   */
  private localDestination(
    value: PDFObject | undefined,
  ): Extract<PdfRawLink, { kind: 'page' }> | null {
    const { lib, N } = this
    let named: string | null = null
    let dest = value
    const name = this.textOf(dest, false) ?? this.nameOf(dest)
    if (name !== null) {
      named = name
      dest = this.namedDestination(name, dest instanceof lib.PDFName)
    }
    if (dest instanceof lib.PDFDict) dest = dest.lookup(N('D'))
    if (!(dest instanceof lib.PDFArray) || dest.size() < 2) return null
    const target = dest.get(0)
    let pageIndex: number | null = null
    if (target instanceof lib.PDFRef) pageIndex = this.pageIndexOf(target.toString())
    else {
      // A page number in a local destination is not standard, but some writers use it.
      const n = numberOf(lib, target)
      if (n !== null && Number.isSafeInteger(n)) pageIndex = n
    }
    if (pageIndex === null || pageIndex < 0 || pageIndex >= this.pages.length) return null
    const fit = this.nameOf(dest.lookup(1)) ?? ''
    const view: PdfRawDestinationView = { fit, leftMm: null, topMm: null, zoom: null }
    if (fit === 'FitR') {
      const box = this.fitRBox(dest)
      if (box) {
        let frame: PdfPageFrame
        try {
          frame = pageFrameOf(lib, this.pages[pageIndex])
        } catch {
          frame = { view: [0, 0, 612, 792], userUnit: 1 }
        }
        const mm = mmPerUserUnit(frame)
        const x0 = Math.min(frame.view[0], frame.view[2])
        const y0 = Math.min(frame.view[1], frame.view[3])
        view.boxMm = {
          minX: (box.minX - x0) * mm,
          minY: (box.minY - y0) * mm,
          maxX: (box.maxX - x0) * mm,
          maxY: (box.maxY - y0) * mm,
        }
      }
    }
    if (fit === 'XYZ') {
      let frame: PdfPageFrame
      try {
        frame = pageFrameOf(lib, this.pages[pageIndex])
      } catch {
        frame = { view: [0, 0, 612, 792], userUnit: 1 }
      }
      const mm = mmPerUserUnit(frame)
      const left = numberOf(lib, dest.lookup(2))
      const top = numberOf(lib, dest.lookup(3))
      const zoom = numberOf(lib, dest.lookup(4))
      if (left !== null) view.leftMm = (left - Math.min(frame.view[0], frame.view[2])) * mm
      if (top !== null) view.topMm = (top - Math.min(frame.view[1], frame.view[3])) * mm
      if (zoom !== null && zoom > 0) view.zoom = zoom
    }
    return { kind: 'page', pageIndex, view, named }
  }

  /** `/FitR`'s `left bottom right top` (items 2 to 5) normalized, or null when not a box. */
  private fitRBox(dest: PDFArrayType): PdfBox | null {
    const { lib } = this
    const n = [2, 3, 4, 5].map((i) => numberOf(lib, dest.lookup(i)))
    if (n.some((v) => v === null)) return null
    const [l, b, r, t] = n as number[]
    const box = {
      minX: Math.min(l, r),
      minY: Math.min(b, t),
      maxX: Math.max(l, r),
      maxY: Math.max(b, t),
    }
    return box.maxX > box.minX && box.maxY > box.minY ? box : null
  }

  /** The page index of a page reference, or null. */
  private pageIndexOf(ref: string): number | null {
    if (!this.pageIndexByRef) {
      this.pageIndexByRef = new Map()
      this.pages.forEach((page, index) => this.pageIndexByRef?.set(page.ref.toString(), index))
    }
    return this.pageIndexByRef.get(ref) ?? null
  }

  /**
   * A named destination's value: a string looks in the `/Names /Dests` tree first, a name in the
   * catalog's `/Dests` dictionary first (PDF 1.1), each then in the other.
   */
  private namedDestination(name: string, isName: boolean): PDFObject | undefined {
    const { lib, N } = this
    const fromDests = () => {
      try {
        const dests = this.doc.catalog.lookup(N('Dests'))
        return dests instanceof lib.PDFDict ? dests.lookup(N(name)) : undefined
      } catch {
        return undefined
      }
    }
    const fromTree = () => this.destinationTree().get(name)
    return isName ? (fromDests() ?? fromTree()) : (fromTree() ?? fromDests())
  }

  /** The `/Names /Dests` name tree as a map, read once (first key wins; depth limited). */
  private destinationTree(): Map<string, PDFObject> {
    if (this.namedDests) return this.namedDests
    const { lib, N } = this
    const map = new Map<string, PDFObject>()
    const walk = (node: PDFObject | undefined, depth: number) => {
      if (!(node instanceof lib.PDFDict) || depth > PLAIN_DEPTH) return
      const pairs = node.lookup(N('Names'))
      if (pairs instanceof lib.PDFArray)
        for (let i = 0; i + 1 < pairs.size(); i += 2) {
          const key = this.textOf(pairs.lookup(i), false)
          const value = pairs.lookup(i + 1)
          if (key !== null && value !== undefined && !map.has(key)) map.set(key, value)
        }
      const kids = node.lookup(N('Kids'))
      if (kids instanceof lib.PDFArray)
        for (let i = 0; i < kids.size(); i++) walk(kids.lookup(i), depth + 1)
    }
    try {
      const names = this.doc.catalog.lookup(N('Names'))
      if (names instanceof lib.PDFDict) walk(names.lookup(N('Dests')), 0)
    } catch {
      /* an unreadable tree resolves no name */
    }
    this.namedDests = map
    return map
  }

  /** A file specification's path: a string, or a dictionary's `/UF`, else `/F`; null otherwise. */
  private fileSpecification(value: PDFObject | undefined): string | null {
    const { lib, N } = this
    if (value instanceof lib.PDFDict)
      return this.textOf(value.lookup(N('UF'))) ?? this.textOf(value.lookup(N('F')))
    return this.textOf(value)
  }

  private border(dict: PDFDictType, geometry: PageGeometry): PdfRawBorder | null {
    const { lib, N } = this
    const bs = dict.lookup(N('BS'))
    if (bs instanceof lib.PDFDict) {
      const dash = this.numbers(bs.lookup(N('D')))
      return {
        widthMm: (numberOf(lib, bs.lookup(N('W'))) ?? 1) * geometry.mm,
        style: this.nameOf(bs.lookup(N('S'))) ?? 'S',
        dashMm: dash ? dash.map((v) => v * geometry.mm) : null,
      }
    }
    // `/Border [h v w [dash]]` (ISO 32000-1 table 164), the older form.
    const border = dict.lookup(N('Border'))
    if (border instanceof lib.PDFArray && border.size() >= 3) {
      const width = numberOf(lib, border.lookup(2)) ?? 1
      const dash = border.size() > 3 ? this.numbers(border.lookup(3)) : null
      return {
        widthMm: width * geometry.mm,
        style: dash ? 'D' : 'S',
        dashMm: dash ? dash.map((v) => v * geometry.mm) : null,
      }
    }
    return null
  }

  private appearance(ap: PDFObject | undefined, state: string | null): PdfRawAppearance | null {
    const { lib, N } = this
    if (!(ap instanceof lib.PDFDict)) return null
    const normalRaw = ap.get(N('N'))
    const normal = ap.lookup(N('N'))
    let ref: string | null = null
    let stream: PDFObject | undefined
    let states: string[] | null = null
    if (normal instanceof lib.PDFStream) {
      ref = normalRaw instanceof lib.PDFRef ? normalRaw.toString() : 'direct'
      stream = normal
    } else if (normal instanceof lib.PDFDict) {
      states = [...normal.keys()].map((key) => key.decodeText())
      if (state !== null) {
        const raw = normal.get(N(state))
        const chosen = normal.lookup(N(state))
        if (chosen instanceof lib.PDFStream) {
          ref = raw instanceof lib.PDFRef ? raw.toString() : 'direct'
          stream = chosen
        }
      }
    }
    let bbox: PdfRawAppearance['bbox'] = null
    let matrix: PdfRawAppearance['matrix'] = null
    if (stream instanceof lib.PDFStream) {
      const b = this.numbers(stream.dict.lookup(N('BBox')))
      if (b && b.length === 4) bbox = b as [number, number, number, number]
      const m = this.numbers(stream.dict.lookup(N('Matrix')))
      if (m && m.length === 6) matrix = m as [number, number, number, number, number, number]
    }
    return { normal: ref, states, state, bbox, matrix }
  }

  private measure(dict: PDFDictType, geometry: PageGeometry): PdfRawMeasure | null {
    const { lib, N } = this
    const raw = dict.get(N('Measure'))
    const measure = dict.lookup(N('Measure'))
    if (!(measure instanceof lib.PDFDict)) return null
    const formats: PdfRawMeasure['formats'] = {}
    for (const key of PDF_MEASURE_FORMAT_KEYS) {
      const array = measure.lookup(N(key))
      if (!(array instanceof lib.PDFArray)) continue
      const list: PdfRawNumberFormat[] = []
      for (let i = 0; i < array.size(); i++) {
        const format = array.lookup(i)
        if (format instanceof lib.PDFDict) list.push(this.numberFormat(format))
      }
      if (list.length > 0) formats[key] = list
    }
    const first = formats.X?.[0]
    const unit = unitMm(first?.unit ?? null)
    let realMmPerPaperMm: number | null = null
    if (first && first.factor !== null && unit !== null) {
      const value = (first.factor * unit) / geometry.mm
      if (Number.isFinite(value) && value > 0) realMmPerPaperMm = value
    }
    const origin = this.numbers(measure.lookup(N('O')))
    const extra: { [key: string]: PdfRawValue } = {}
    const known = new Set<string>(['Type', 'Subtype', 'R', 'O', 'CYX', ...PDF_MEASURE_FORMAT_KEYS])
    for (const [key, value] of measure.entries()) {
      const k = key.decodeText()
      if (!known.has(k)) extra[k] = this.plain(value)
    }
    return {
      subtype: this.nameOf(measure.lookup(N('Subtype'))),
      ratioText: this.textOf(measure.lookup(N('R'))),
      realMmPerPaperMm,
      formats,
      origin: origin && origin.length >= 2 ? [origin[0], origin[1]] : null,
      cyx: numberOf(lib, measure.lookup(N('CYX'))),
      extra,
      ref: raw instanceof lib.PDFRef ? raw.toString() : null,
    }
  }

  private numberFormat(format: PDFDictType): PdfRawNumberFormat {
    const { lib, N } = this
    const fd = format.lookup(N('FD'))
    return {
      unit: this.textOf(format.lookup(N('U'))),
      factor: numberOf(lib, format.lookup(N('C'))),
      display: this.nameOf(format.lookup(N('F'))),
      precision: numberOf(lib, format.lookup(N('D'))),
      fractionDisplay: fd instanceof lib.PDFBool ? fd.asBoolean() : null,
      thousands: this.textOf(format.lookup(N('RT'))),
      decimal: this.textOf(format.lookup(N('RD'))),
      prefix: this.textOf(format.lookup(N('PS'))),
      suffix: this.textOf(format.lookup(N('SS'))),
      labelPosition: this.nameOf(format.lookup(N('O'))),
    }
  }

  private bluebeam(dict: PDFDictType): PdfRawBluebeam {
    const { lib, N } = this
    const keys: { [key: string]: PdfRawValue } = {}
    for (const key of BLUEBEAM_ANNOTATION_KEYS) {
      const value = dict.get(N(key))
      if (value !== undefined) keys[key] = this.plain(value)
    }
    const columnData = keys.BSIColumnData
    const depthUnit = dict.lookup(N('DepthUnit'))
    return {
      measurementTypes: numberOf(lib, dict.lookup(N('MeasurementTypes'))),
      label: this.textOf(dict.lookup(N('Label'))),
      depth: numberOf(lib, dict.lookup(N('Depth'))),
      depthUnit: this.textOf(depthUnit) ?? this.nameOf(depthUnit),
      patternName: this.textOf(dict.lookup(N('PatternName'))),
      lineStyleName: this.textOf(dict.lookup(N('LineStyleName'))),
      columnData: Array.isArray(columnData) ? columnData : null,
      keys,
    }
  }

  /**
   * The page's groups: every head with `/GroupNesting` as a named tree (its leaves resolved by
   * `/NM` among the head and the annotations replying to it with `/RT /Group`, falling back to
   * any annotation of the page with that `/NM`), and every other head of `/RT /Group` replies as
   * an unnamed group of the head and its replies.
   */
  private groups(
    annotations: readonly PdfRawAnnotation[],
    dicts: readonly { index: number; dict: PDFDictType }[],
  ): PdfRawGroup[] {
    const { lib, N } = this
    const byIndex = new Map(annotations.map((a) => [a.index, a]))
    const byNm = new Map<string, number>()
    for (const a of annotations) if (a.nm !== null && !byNm.has(a.nm)) byNm.set(a.nm, a.index)
    const replies = new Map<number, number[]>()
    for (const a of annotations)
      if (a.replyType === 'Group' && a.inReplyTo !== null && a.inReplyTo !== a.index)
        replies.set(a.inReplyTo, [...(replies.get(a.inReplyTo) ?? []), a.index])
    const groups: PdfRawGroup[] = []
    const named = new Set<number>()
    for (const { index, dict } of dicts) {
      const head = byIndex.get(index)
      if (!head) continue
      const nesting = dict.lookup(N('GroupNesting'))
      if (!(nesting instanceof lib.PDFArray)) continue
      named.add(index)
      const local = new Map<string, number>()
      for (const member of [index, ...(replies.get(index) ?? [])]) {
        const nm = byIndex.get(member)?.nm
        if (nm != null && !local.has(nm)) local.set(nm, member)
      }
      const used = new Set<number>()
      const resolve = (nm: string): number | null => {
        const found = local.get(nm) ?? byNm.get(nm)
        if (found === undefined || used.has(found)) return null
        used.add(found)
        return found
      }
      const tree = (array: PDFArrayType, depth: number): PdfRawGroup => {
        const group: PdfRawGroup = {
          name: null,
          headIndex: index,
          memberIndexes: [],
          memberNms: [],
          groups: [],
          rotationDeg: null,
        }
        for (let i = 0; i < array.size(); i++) {
          const item = array.lookup(i)
          if (item instanceof lib.PDFArray) {
            if (depth < PLAIN_DEPTH) group.groups.push(tree(item, depth + 1))
            continue
          }
          const value = this.textOf(item, false) ?? this.nameOf(item)
          if (value === null) continue
          if (i === 0) {
            group.name = value
            continue
          }
          group.memberNms.push(value)
          const member = resolve(value)
          if (member !== null) group.memberIndexes.push(member)
        }
        return group
      }
      const group = tree(nesting, 0)
      group.rotationDeg = head.groupRotationDeg
      groups.push(group)
    }
    for (const [headIndex, members] of replies) {
      if (named.has(headIndex) || !byIndex.has(headIndex)) continue
      groups.push({
        name: null,
        headIndex,
        memberIndexes: [headIndex, ...members],
        memberNms: [headIndex, ...members]
          .map((i) => byIndex.get(i)?.nm)
          .filter((nm): nm is string => nm != null),
        groups: [],
        rotationDeg: byIndex.get(headIndex)?.groupRotationDeg ?? null,
      })
    }
    return groups.sort((a, b) => a.headIndex - b.headIndex)
  }

  /** Every entry of a dictionary, plain. */
  private plainEntries(dict: PDFDictType): { [key: string]: PdfRawValue } {
    const entries: { [key: string]: PdfRawValue } = {}
    for (const [key, value] of dict.entries()) entries[key.decodeText()] = this.plain(value)
    return entries
  }

  /** A PDF object as plain data, following references up to `PLAIN_DEPTH` without cycles. */
  plain(value: PDFObject, depth = 0, seen: Set<string> = new Set()): PdfRawValue {
    const { lib } = this
    if (value instanceof lib.PDFRef) {
      const key = value.toString()
      if (depth >= PLAIN_DEPTH || seen.has(key)) return { ref: key }
      const target = this.doc.context.lookup(value)
      if (target === undefined) return null
      seen.add(key)
      const result = this.plain(target, depth + 1, seen)
      seen.delete(key)
      return result
    }
    if (value instanceof lib.PDFNumber) return value.asNumber()
    if (value instanceof lib.PDFBool) return value.asBoolean()
    if (value instanceof lib.PDFName) return { name: value.decodeText() }
    if (value instanceof lib.PDFString || value instanceof lib.PDFHexString)
      return value.decodeText()
    if (value instanceof lib.PDFArray) {
      if (depth >= PLAIN_DEPTH) return []
      return value.asArray().map((item) => this.plain(item, depth + 1, seen))
    }
    if (value instanceof lib.PDFStream) {
      const entries: { [key: string]: PdfRawValue } = {}
      if (depth < PLAIN_DEPTH)
        for (const [key, item] of value.dict.entries())
          entries[key.decodeText()] = this.plain(item, depth + 1, seen)
      return { stream: entries }
    }
    if (value instanceof lib.PDFDict) {
      const entries: { [key: string]: PdfRawValue } = {}
      if (depth < PLAIN_DEPTH)
        for (const [key, item] of value.entries())
          entries[key.decodeText()] = this.plain(item, depth + 1, seen)
      return { dict: entries }
    }
    return null
  }

  /** A text string's decoded text (trimmed and empty as null when `trim`), or null. */
  private textOf(value: PDFObject | undefined, trim = true): string | null {
    if (value instanceof this.lib.PDFString || value instanceof this.lib.PDFHexString) {
      const decoded = value.decodeText()
      return trim ? decoded || null : decoded
    }
    return null
  }

  private nameOf(value: PDFObject | undefined): string | null {
    return value instanceof this.lib.PDFName ? value.decodeText() : null
  }

  /** A text string, or a stream's bytes as text (`/RC` may be either). */
  private textOrStreamText(value: PDFObject | undefined): string | null {
    const { lib } = this
    const text = this.textOf(value)
    if (text !== null) return text
    if (!(value instanceof lib.PDFRawStream)) return null
    try {
      const bytes = lib.decodePDFRawStream(value).decode()
      if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
      return new TextDecoder('utf-8').decode(bytes)
    } catch {
      return null
    }
  }

  /** An array of numbers (`null` items read as NaN are dropped as a whole: null). */
  private numbers(value: PDFObject | undefined): number[] | null {
    const { lib } = this
    if (!(value instanceof lib.PDFArray)) return null
    const result: number[] = []
    for (let i = 0; i < value.size(); i++) {
      const n = numberOf(lib, value.lookup(i))
      if (n === null) return null
      result.push(n)
    }
    return result
  }
}

/** User space → page mm on one page. */
class PageGeometry {
  readonly mm: number
  private readonly frame: PdfPageFrame

  constructor(frame: PdfPageFrame) {
    this.frame = frame
    this.mm = mmPerUserUnit(frame)
  }

  /** Flat `[x0, y0, x1, y1, …]` user-space numbers as page-mm points (an odd tail is dropped). */
  points(flat: readonly number[]): PdfPoint[] {
    const points: PdfPoint[] = []
    for (let i = 0; i + 1 < flat.length; i += 2)
      points.push(userSpaceToPageMm(this.frame, { x: flat[i], y: flat[i + 1] }))
    return points
  }

  /** A user-space rectangle as a normalized page-mm box. */
  box(rect: readonly number[]): PdfBox {
    const [a, b] = this.points(rect.slice(0, 4))
    return {
      minX: Math.min(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxX: Math.max(a.x, b.x),
      maxY: Math.max(a.y, b.y),
    }
  }
}
