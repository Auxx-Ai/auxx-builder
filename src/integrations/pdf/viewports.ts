/**
 * The PDF's own scale data (PDF-3 plan): each page's `/VP` viewport dictionaries with a rectilinear
 * `/Measure` (ISO 32000-1 §12.9, tables 260 to 263), as Revit, AutoCAD and Bluebeam write them.
 * Read for Suggested rows of the Scale list only; importing viewports as scale regions stays in
 * PDF-4.
 *
 * A viewport's scale comes from the first number format of `/X` (`/U` the unit, `/C` that unit per
 * user space unit of the page): real mm per paper mm = `C` × mm per unit ÷ paper mm per user unit
 * (with the page's `/UserUnit`). A unit not known here falls back to the `/R` text when it reads as
 * a scale; else the viewport is skipped. pdf-lib is loaded on first use (dynamic `import()`).
 */
import type { PDFDict, PDFDocument, PDFObject } from 'pdf-lib'
import { MM_PER_FOOT, MM_PER_INCH, MM_PER_YARD } from '../../units/length'

/** One viewport with a readable scale. */
export interface PdfSourceViewport {
  /** `/Name`, or null. */
  name: string | null
  /** `/BBox` in the page's user space `[x0, y0, x1, y1]`, or null. */
  bbox: [number, number, number, number] | null
  /** `/R`, the scale text the writer gave ("1/4 in = 1 ft"), or null. */
  ratioText: string | null
  /** Real mm per paper mm, from `/X`; null when only `/R` can say. */
  ratio: number | null
  /** `/U` of the first `/X` number format ("ft"), or null. */
  unit: string | null
}

const MM_PER_POINT = MM_PER_INCH / 72

/** mm of one unit as `/U` names it (lower case, trimmed); undefined for one not known. */
const UNIT_MM: Readonly<Record<string, number>> = {
  mm: 1,
  millimeter: 1,
  millimeters: 1,
  millimetre: 1,
  millimetres: 1,
  cm: 10,
  m: 1000,
  meter: 1000,
  meters: 1000,
  metre: 1000,
  metres: 1000,
  km: 1_000_000,
  in: MM_PER_INCH,
  inch: MM_PER_INCH,
  inches: MM_PER_INCH,
  '"': MM_PER_INCH,
  '″': MM_PER_INCH,
  ft: MM_PER_FOOT,
  foot: MM_PER_FOOT,
  feet: MM_PER_FOOT,
  "'": MM_PER_FOOT,
  '′': MM_PER_FOOT,
  yd: MM_PER_YARD,
  yard: MM_PER_YARD,
  yards: MM_PER_YARD,
  mi: 1_609_344,
}

/** mm of the unit `/U` names, or null. */
export function unitMm(unit: string | null): number | null {
  if (unit === null) return null
  return UNIT_MM[unit.trim().toLowerCase()] ?? null
}

type PdfLib = typeof import('pdf-lib')

let pdfLibPromise: Promise<PdfLib> | undefined
const loadPdfLib = (): Promise<PdfLib> => {
  pdfLibPromise ??= import('pdf-lib').catch((error: unknown) => {
    pdfLibPromise = undefined
    throw error
  })
  return pdfLibPromise
}

/** A quick look at the bytes: a file without `/VP` anywhere and no object streams has none. */
export function mayHaveViewports(bytes: Uint8Array): boolean {
  const marks = ['/VP', '/ObjStm'].map((mark) => Array.from(mark, (c) => c.charCodeAt(0)))
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0x2f) continue
    for (const mark of marks) {
      let k = 1
      while (k < mark.length && bytes[i + k] === mark[k]) k++
      if (k === mark.length) return true
    }
  }
  return false
}

/**
 * The scale viewports of every page of the file in `bytes`, by source page index (an empty list
 * for a page without). A file pdf-lib cannot read gives no viewports.
 */
export async function readPdfViewports(bytes: Uint8Array): Promise<PdfSourceViewport[][]> {
  if (!mayHaveViewports(bytes)) return []
  const lib = await loadPdfLib()
  let doc: PDFDocument
  try {
    doc = await lib.PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    })
  } catch {
    return []
  }
  let pages: ReturnType<PDFDocument['getPages']>
  try {
    pages = doc.getPages()
  } catch {
    return []
  }
  return pages.map((page) => {
    try {
      return pageViewports(lib, page.node)
    } catch {
      return []
    }
  })
}

/** The scale viewports of one page dictionary. */
export function pageViewports(lib: PdfLib, page: PDFDict): PdfSourceViewport[] {
  const { PDFArray, PDFDict, PDFName, PDFNumber } = lib
  const vp = page.lookup(PDFName.of('VP'))
  if (!(vp instanceof PDFArray)) return []
  const userUnit = page.lookup(PDFName.of('UserUnit'))
  const paperMmPerUnit =
    MM_PER_POINT *
    (userUnit instanceof PDFNumber && userUnit.asNumber() > 0 ? userUnit.asNumber() : 1)
  const text = (value: PDFObject | undefined): string | null => textOf(lib, value)
  const viewports: PdfSourceViewport[] = []
  for (let i = 0; i < vp.size(); i++) {
    const viewport = vp.lookup(i)
    if (!(viewport instanceof PDFDict)) continue
    const measure = viewport.lookup(PDFName.of('Measure'))
    if (!(measure instanceof PDFDict)) continue
    const subtype = measure.lookup(PDFName.of('Subtype'))
    if (subtype instanceof PDFName && subtype.decodeText() !== 'RL') continue
    const ratioText = text(measure.lookup(PDFName.of('R')))
    const x = measure.lookup(PDFName.of('X'))
    const first = x instanceof PDFArray && x.size() > 0 ? x.lookup(0) : undefined
    let unit: string | null = null
    let ratio: number | null = null
    if (first instanceof PDFDict) {
      unit = text(first.lookup(PDFName.of('U')))
      const c = first.lookup(PDFName.of('C'))
      const mm = unitMm(unit)
      if (c instanceof PDFNumber && mm !== null) {
        const value = (c.asNumber() * mm) / paperMmPerUnit
        if (Number.isFinite(value) && value > 0) ratio = value
      }
    }
    if (ratio === null && ratioText === null) continue
    const box = viewport.lookup(PDFName.of('BBox'))
    const bbox =
      box instanceof PDFArray && box.size() === 4
        ? (Array.from({ length: 4 }, (_, k) => {
            const n = box.lookup(k)
            return n instanceof PDFNumber ? n.asNumber() : Number.NaN
          }) as [number, number, number, number])
        : null
    viewports.push({
      name: text(viewport.lookup(PDFName.of('Name'))),
      bbox: bbox?.every(Number.isFinite) ? bbox : null,
      ratioText,
      ratio,
      unit,
    })
  }
  return viewports
}

function textOf(lib: PdfLib, value: PDFObject | undefined): string | null {
  if (value instanceof lib.PDFString || value instanceof lib.PDFHexString) {
    const decoded = value.decodeText().trim()
    return decoded || null
  }
  return null
}
