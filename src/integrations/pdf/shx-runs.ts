/**
 * AutoCAD SHX Text annotations as `PdfTextRun`s and overlap deduplication for merging extra text
 * runs (SHX annotations or local OCR) into native PDF text.
 *
 * Kept pure inside `src/integrations/pdf/` with no imports from `src/pdf/`.
 */
import { type PdfBox, type PdfPageFrame, userSpaceToPageMm } from './page-geometry'
import { PAGE_TEXT_DESCENT, type PdfTextRun } from './text'

const SHX_TEXT_TITLE = 'autocad shx text'

/** The fields of a pdf.js annotation (`page.getAnnotations()`) read here. */
interface PdfJsAnnotationLike {
  subtype?: unknown
  rect?: unknown
  titleObj?: { str?: unknown } | null
  title?: unknown
  contentsObj?: { str?: unknown } | null
  contents?: unknown
}

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null)

const isShxTitle = (title: string | null): boolean =>
  !!title && title.trim().toLowerCase() === SHX_TEXT_TITLE

/**
 * Extracts invisible `/Square` annotations titled `AutoCAD SHX Text` (case-insensitive) with
 * non-empty contents from pdf.js's `page.getAnnotations()`, as `PdfTextRun`s in page mm.
 * Baseline runs along the box's longer axis (horizontal if width >= height, else vertical upward).
 */
export function shxRunsFromPdfJsAnnotations(
  annotations: readonly unknown[],
  frame: PdfPageFrame,
): PdfTextRun[] {
  const runs: PdfTextRun[] = []
  for (const item of annotations) {
    if (!item || typeof item !== 'object') continue
    const a = item as PdfJsAnnotationLike
    if (a.subtype !== 'Square') continue
    if (!isShxTitle(str(a.titleObj?.str) ?? str(a.title))) continue
    const text = (str(a.contentsObj?.str) ?? str(a.contents) ?? '').trim()
    if (!text) continue
    const rect = Array.isArray(a.rect) ? (a.rect as unknown[]).map(Number) : null
    if (!rect || rect.length !== 4) continue
    const p = userSpaceToPageMm(frame, {
      x: Math.min(rect[0], rect[2]),
      y: Math.min(rect[1], rect[3]),
    })
    const q = userSpaceToPageMm(frame, {
      x: Math.max(rect[0], rect[2]),
      y: Math.max(rect[1], rect[3]),
    })
    const boxMm: PdfBox = { minX: p.x, minY: p.y, maxX: q.x, maxY: q.y }
    if (
      !Number.isFinite(boxMm.minX + boxMm.minY + boxMm.maxX + boxMm.maxY) ||
      !(boxMm.maxX > boxMm.minX) ||
      !(boxMm.maxY > boxMm.minY)
    )
      continue

    const width = boxMm.maxX - boxMm.minX
    const height = boxMm.maxY - boxMm.minY
    if (width >= height) {
      const baseY = boxMm.minY + height * PAGE_TEXT_DESCENT
      runs.push({
        text,
        startMm: { x: boxMm.minX, y: baseY },
        endMm: { x: boxMm.maxX, y: baseY },
        upMm: { x: 0, y: height },
        boxMm,
        endsLine: true,
        angleDeg: 0,
        source: 'shx-annotation',
      })
    } else {
      // Vertical upward (90° CCW): baseline along +Y, text-up along -X.
      const baseX = boxMm.maxX - width * PAGE_TEXT_DESCENT
      runs.push({
        text,
        startMm: { x: baseX, y: boxMm.minY },
        endMm: { x: baseX, y: boxMm.maxY },
        upMm: { x: -width, y: 0 },
        boxMm,
        endsLine: true,
        angleDeg: 90,
        source: 'shx-annotation',
      })
    }
  }
  return runs
}

const boxArea = (b: PdfBox): number => Math.max(0, b.maxX - b.minX) * Math.max(0, b.maxY - b.minY)

const boxOverlapArea = (a: PdfBox, b: PdfBox): number => {
  const dx = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX)
  if (!(dx > 0)) return 0
  const dy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY)
  return dy > 0 ? dx * dy : 0
}

/**
 * Merges `extra` runs (SHX annotations or OCR) into `native` runs: keeps every `native` run and
 * appends each `extra` run whose box does not overlap an existing `native` run by more than
 * `overlapDropShare` (default 0.5) of the extra run's box area.
 */
export function mergeTextRuns(
  native: readonly PdfTextRun[],
  extra: readonly PdfTextRun[],
  overlapDropShare = 0.5,
): PdfTextRun[] {
  if (extra.length === 0) return [...native]
  if (native.length === 0) return [...extra]
  const out: PdfTextRun[] = [...native]
  for (const run of extra) {
    const area = boxArea(run.boxMm)
    let overlapped = false
    if (area > 0) {
      const limit = overlapDropShare * area
      for (const existing of native) {
        if (boxOverlapArea(run.boxMm, existing.boxMm) > limit) {
          overlapped = true
          break
        }
      }
    }
    if (!overlapped) out.push(run)
  }
  return out
}
