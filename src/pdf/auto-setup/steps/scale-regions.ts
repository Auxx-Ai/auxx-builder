/**
 * Auto-setup's scale regions: one region per view of the drawing index whose scale differs from its
 * page's.
 *
 * - **Which views:** a view with a scale that differs from the page scale the page-scales step sets
 *   (or the page has, when set by hand). A view with no scale, a schedule or a legend: none.
 * - **Name:** `{number} · {title}` (`5 · WALL SECTION`), made unique on the page.
 * - **Outline:** the view's box on the page, clipped in reading order against the regions before it
 *   and the regions already on the page (`./clip-views.ts`): the largest piece kept when it splits,
 *   skipped under `PDF_AUTO_SETUP.minClippedShare` ("Overlaps view 3").
 * - **Existing regions:** the region Auto-setup made for the view before (its mark) or one of the
 *   same name: **update** when Auto-setup made it, an unticked **replace** when drawn by hand; no row
 *   when it already has the outline and scale.
 * - A view read with low confidence starts unticked.
 *
 * Applies after the page scales, and is skipped when they are (`dependsOn`, L2): removes the region a row replaces, clips the outline again against
 * the regions then on the page (an unticked row's old region stays), adds it through
 * `addScaleRegionMutation` and marks it.
 *
 * Only pages whose records the document holds get rows (`pageLoaded`), as the page scales.
 */
import { PDF_AUTO_SETUP } from '../../../config/pdf-policy'
import type { Point2 } from '../../../geometry/vec2'
import { addScaleRegionMutation, type PdfScaleInput } from '../../commands/calibrations'
import { refuse } from '../../commands/markups'
import type { IndexedView } from '../../drawing-index/index-view'
import { type PdfScaleRegionCalibration, pageRegions } from '../../measure/regions'
import { autoSetupMark, hasAutoSetupMark } from '../../model/auto-setup-mark'
import type { PdfPage } from '../../model/document'
import { type AutoSetupRowDraft, defineAutoSetupStep } from '../step'
import { pageLoaded } from '../store-index'
import { type ClipObstacle, boxOutline, clipInReadingOrder, clipOutline } from './clip-views'
import {
  calibrationScaleLabel,
  indexScaleOf,
  LOW_CONFIDENCE_NOTE,
  matchScaleInput,
  type PageScalesData,
  pageRatioAfterSetup,
  sameScaleRatio,
  UNSCALED_VIEW_KINDS,
} from './page-scales'

export interface ScaleRegionRowPayload {
  name: string
  /** Page mm; null on a skipped row. */
  outline: Point2[] | null
  scale: PdfScaleInput | null
  /** The region the row replaces or updates, or null. */
  replaceId: string | null
  /** The view's box was split by the regions before it and its largest piece kept. */
  split?: boolean
}

type Row = AutoSetupRowDraft<ScaleRegionRowPayload>

const fold = (text: string) => text.trim().toLowerCase()

/** "5 · WALL SECTION", "WALL SECTION", "5", or "View". */
export function viewRegionName(view: Pick<IndexedView, 'number' | 'title'>): string {
  const number = view.number?.trim()
  const title = view.title?.trim()
  return number && title ? `${number} · ${title}` : (title ?? number ?? 'View')
}

/** How notes name a view: "view 5", "WALL SECTION". */
const viewLabel = (view: IndexedView): string =>
  view.number?.trim() ? `view ${view.number.trim()}` : (view.title?.trim() ?? `view ${view.id}`)

/** The row key of a view: its page and detail number (else its reader id). */
export const viewRegionKey = (pageId: string, view: IndexedView): string =>
  `${pageId}:${view.number?.trim() || view.id}`

/** Down to the 0.01 mm grid, so an outline on the grid at the page's edge stays on the page. */
const floorToGrid = (mm: number) => Math.floor(mm * 100 + 1e-9) / 100

const pageRect = (page: PdfPage) => ({
  minX: 0,
  minY: 0,
  maxX: floorToGrid(page.widthMm),
  maxY: floorToGrid(page.heightMm),
})

/** The view's box on the page, or null when it lies off it. */
function boxOnPage(view: IndexedView, page: PdfPage): Point2[] | null {
  const rect = pageRect(page)
  const box = {
    minX: Math.max(rect.minX, view.boxMm.minX),
    minY: Math.max(rect.minY, view.boxMm.minY),
    maxX: Math.min(rect.maxX, view.boxMm.maxX),
    maxY: Math.min(rect.maxY, view.boxMm.maxY),
  }
  return box.maxX > box.minX && box.maxY > box.minY ? boxOutline(box) : null
}

const sameOutline = (a: readonly Point2[], b: readonly Point2[]): boolean =>
  a.length === b.length &&
  a.every((p) => b.some((q) => Math.abs(p.x - q.x) < 1e-3 && Math.abs(p.y - q.y) < 1e-3))

/** "5 · WALL SECTION (2)" when the name is taken among `taken` (folded). */
function uniqueName(name: string, taken: Set<string>): string {
  let out = name
  for (let n = 2; taken.has(fold(out)); n++) out = `${name} (${n})`
  taken.add(fold(out))
  return out
}

export const scaleRegionsStep = defineAutoSetupStep<undefined, ScaleRegionRowPayload>({
  kind: 'scale-regions',
  name: 'Scale regions',
  summary: (count) => (count === 1 ? '1 region' : `${count} regions`),
  dependsOn: 'page-scales',
  rows: ({ document, index, dataOf }) => {
    // The page scale each page has after the page scales step, `/VP` included.
    const scalesData = dataOf?.('page-scales') as PageScalesData | undefined
    const pages = new Map(document.pages.map((page) => [page.id, page]))
    const rows: Row[] = []
    for (const sheet of index.sheets ?? []) {
      const page = pages.get(sheet.pageId)
      if (!page || !sheet.views?.length || !pageLoaded(document, page.id)) continue
      const pageRatio = pageRatioAfterSetup(document, sheet, scalesData)
      const existing = pageRegions(document, page.id)
      const names = new Set<string>()
      const candidates: {
        view: IndexedView
        key: string
        name: string
        outline: Point2[]
        scale: NonNullable<ReturnType<typeof indexScaleOf>>
        match: PdfScaleRegionCalibration | null
      }[] = []
      for (const view of sheet.views) {
        if (UNSCALED_VIEW_KINDS.has(view.kind)) continue
        const scale = indexScaleOf(view.scale)
        if (!scale) continue
        if (pageRatio !== null && sameScaleRatio(scale.ratio, pageRatio)) continue
        const outline = boxOnPage(view, page)
        if (!outline) continue
        const key = viewRegionKey(page.id, view)
        const name = uniqueName(viewRegionName(view), names)
        const match =
          existing.find((region) => hasAutoSetupMark(region, 'scale-regions', key)) ??
          existing.find((region) => fold(region.region.name) === fold(name)) ??
          null
        candidates.push({ view, key, name, outline, scale, match })
      }
      if (!candidates.length) continue
      const matched = new Set(candidates.flatMap((c) => (c.match ? [c.match.id] : [])))
      const fixed: ClipObstacle[] = existing
        .filter((region) => !matched.has(region.id))
        .map((region) => ({ label: region.region.name, outline: region.region.outline }))
      const clipped = clipInReadingOrder(
        candidates.map((c) => ({ outline: c.outline, label: viewLabel(c.view) })),
        fixed,
        PDF_AUTO_SETUP.minClippedShare,
      )
      candidates.forEach((c, i) => {
        const clip = clipped[i]
        const current = c.match
          ? `${c.match.region.name} · ${calibrationScaleLabel(c.match)}`
          : null
        if (!clip.outline) {
          rows.push({
            key: c.key,
            kind: 'skipped',
            pageId: page.id,
            current,
            suggestion: null,
            note: `Overlaps ${clip.clippedBy.join(', ')}`,
            payload: { name: c.name, outline: null, scale: null, replaceId: null },
          })
          return
        }
        if (
          c.match &&
          sameScaleRatio(c.match.ratio, c.scale.ratio) &&
          sameOutline(c.match.region.outline, clip.outline)
        )
          return
        const kind = !c.match
          ? 'add'
          : hasAutoSetupMark(c.match, 'scale-regions')
            ? 'update'
            : 'replace'
        const low = c.view.confidence === 'low' || c.view.confidence === 'none'
        const notes = [
          clip.clippedBy.length ? `Clipped by ${clip.clippedBy.join(', ')}` : null,
          clip.split ? 'Largest piece kept' : null,
          low ? LOW_CONFIDENCE_NOTE : null,
        ].filter((note): note is string => !!note)
        rows.push({
          key: c.key,
          kind,
          pageId: page.id,
          current,
          suggestion: `${c.name} · ${c.scale.label}`,
          ...(notes.length ? { note: notes.join(' · ') } : {}),
          ...(low && kind !== 'replace' ? { ticked: false } : {}),
          payload: {
            name: c.name,
            outline: clip.outline,
            scale: matchScaleInput(c.scale, c.match?.format),
            replaceId: c.match?.id ?? null,
            split: clip.split,
          },
        })
      })
    }
    return rows
  },
  mutation: (rows) => (candidate, base) => {
    for (const row of rows) {
      const { name, outline, scale, replaceId } = row.payload
      if (!row.pageId) refuse('The page is not in the document.')
      if (!outline || !scale) continue
      if (replaceId)
        candidate.records.calibrations = candidate.records.calibrations.filter(
          (item) => item.id !== replaceId,
        )
      const others = pageRegions(candidate, row.pageId).map((region) => ({
        label: region.region.name,
        outline: region.region.outline,
      }))
      const clip = clipOutline(outline, others, PDF_AUTO_SETUP.minClippedShare)
      if (!clip.outline) continue
      let added: string | null = null
      addScaleRegionMutation(
        { pageId: row.pageId, name, outline: clip.outline, scale },
        { onAdded: (id) => (added = id) },
      )(candidate, base)
      const written = candidate.records.calibrations.find((item) => item.id === added)
      if (written) written.autoSetup = autoSetupMark('scale-regions', row.key)
    }
  },
})
