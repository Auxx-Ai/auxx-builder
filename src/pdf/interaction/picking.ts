/**
 * Picking and marquee over a page view's stack (PDF-2 brief, P2-g): pure functions from stack mm
 * (the page view's frame) to the markup geometry's page-mm tests (`markups/geometry/hits`).
 *
 * - **Pick:** the pages near the cursor whose reach (the page and its markups, which may run past
 *   its edge: decision 6) holds it are asked for candidates; all are ordered with `orderedCandidates` (edges and boxes before fills, then the
 *   topmost, then the nearest). With `onLabel`, drawn labels pick their markups, past that reach too.
 *   With `selected`, a selected markup's edge goes before other markups' edges.
 * - **Marquee:** every page whose reach the rectangle overlaps is asked with the rectangle in its page mm;
 *   ids come back in page order, each page's in draw order. Window: wholly inside; crossing:
 *   touching (the markup geometry's rules).
 *
 * - **Skip**: with `skip`, markups of a group turned off (and locked ones while Allow selecting
 *   locked markups is off) and guide lines while the Guide lines group is off are Tab-only
 *   candidates (`cycleOnly`: hover and click pass through them) and left out of the marquee.
 *
 * - **A Length's string** (reversing pdf-dimension-strings.md DS1): `withLengthStringCandidates`
 *   makes a Linear dimension that has neighbors pick its whole string: the string candidate takes
 *   the segment's place (its key, clickable as the segment was) and the segment follows it as a
 *   Tab-only candidate whose key ends in `#segment`. Both keep the segment's `itemId`, so the
 *   marker never reaches a selection.
 *
 * The PDF's own annotations are part of the page images and are never picked.
 */
import { orderedCandidates } from '../../editor/cursor-candidates'
import type { PdfBox, PdfPoint } from '../../integrations/pdf'
import {
  type MarkupCandidate,
  type MarkupLabelTest,
  markupBounds,
  markupHitsAt,
  markupsInMarquee,
} from '../markups/geometry/hits'
import {
  markupPopupNote,
  notePopupGeometry,
  notePopupPartAt,
  popupOpen,
} from '../markups/geometry/note-popup'
import { MARKUP_GEOMETRY } from '../markups/geometry/policy'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { measureLengthString } from '../tools/measure/dimension/geometry'
import { type PdfPickSkip, skipsGroup, skipsMarkup } from './pick-groups'
import {
  guideLineCandidatesOnPage,
  guideLinesInMarquee,
  type PickableGuideLines,
} from '../guide-lines/picking'
import {
  type PageFrameOf,
  type PageSlot,
  type PageStack,
  pageBoxToStack,
  pageIndexAt,
  pageToStack,
  stackToPageMm,
  stackToScreen,
  type ViewportSize,
  screenToStack,
} from '../view/page-layout'
import type { PdfCamera } from '../workspace/contracts'

/** The markups a view can pick: the document's, by page, with hidden layers left out. */
export interface PickableMarkups {
  /** Markups grouped by `pageId` (`markupsByPage`). */
  byPage: ReadonlyMap<string, readonly PdfMarkup[]>
  hiddenLayerIds?: ReadonlySet<string>
  /**
   * The guide lines shown: picked after the markups; absent: none.
   */
  guideLines?: PickableGuideLines | null
  /**
   * What the Select tool skips: Tab-only candidates, left out of the marquee. Absent or null:
   * nothing (tools that pick markups for themselves, PSO7).
   */
  skip?: PdfPickSkip | null
  /**
   * The open note popups are shown (View › Show note popups): a point on one picks its note (or
   * text markup) before every markup (`popup` candidates). Absent: not picked (tools that pick
   * markups for themselves).
   */
  notePopups?: boolean
  /**
   * A point on a markup's drawn label picks the markup, as far as it was moved. Absent: labels are
   * not picked (tools that pick markups for themselves).
   */
  onLabel?: MarkupLabelTest
  /**
   * What is selected, read at the pick: a selected markup's edge goes before other markups' edges
   * (`selectedEdgesFirst`). Absent: draw order alone.
   */
  selected?: { has(id: string): boolean } | null
}

/** Behind edges and boxes (0), before labels (`hits.ts`) and guide lines (0.5). */
const UNSELECTED_EDGE_PRIORITY = 0.25

const isMarkupEdge = (hit: MarkupCandidate) =>
  hit.hit === 'edge' && hit.priority === 0 && !hit.insideBox

/**
 * Where a selected markup's edge lies under the cursor, other markups' edges step behind it, so a shared
 * edge stays with the selection. Priorities rather than a new order, as `pickAt` sorts again. Boxes stay
 * at 0, with a count's or note's own strokes inside its box: one drawn over the selected edge still wins.
 * A skipped selected markup takes nothing, and the others stay candidates for Tab.
 */
function selectedEdgesFirst(
  hits: readonly MarkupCandidate[],
  selected: PickableMarkups['selected'],
): readonly MarkupCandidate[] {
  if (!selected) return hits
  const isSelectedEdge = (hit: MarkupCandidate) =>
    isMarkupEdge(hit) && !hit.cycleOnly && selected.has(hit.itemId)
  if (!hits.some(isSelectedEdge)) return hits
  return hits.map((hit) =>
    isMarkupEdge(hit) && !isSelectedEdge(hit)
      ? { ...hit, priority: UNSELECTED_EDGE_PRIORITY }
      : hit,
  )
}

/** The page's markups with an open popup, in saved order (kept per markups array). */
const openPopupsCache = new WeakMap<readonly PdfMarkup[], PdfMarkup[]>()
function withOpenPopups(markups: readonly PdfMarkup[]): PdfMarkup[] {
  let list = openPopupsCache.get(markups)
  if (!list) {
    list = markups.filter(popupOpen)
    openPopupsCache.set(markups, list)
  }
  return list
}

/**
 * Candidates on the open popups of `markups` (page mm `cursor`): one per popup under it, its
 * note's id, before every markup (`priority` −1), the popup drawn last first.
 */
export function notePopupCandidatesAt(
  page: { id: string; markups: readonly PdfMarkup[]; hiddenLayerIds?: ReadonlySet<string> },
  cursor: PdfPoint,
  toleranceMm: number,
): MarkupCandidate[] {
  const hits: MarkupCandidate[] = []
  const list = withOpenPopups(page.markups)
  for (let index = 0; index < list.length; index++) {
    const markup = list[index]
    if (markup.pageId !== page.id || page.hiddenLayerIds?.has(markup.layerId)) continue
    const note = markupPopupNote(markup)
    if (!note) continue
    if (!notePopupPartAt(notePopupGeometry(note.popup.box, null), cursor, toleranceMm)) continue
    hits.push({
      kind: 'item',
      key: markup.id,
      itemId: markup.id,
      pageId: page.id,
      hit: 'box',
      popup: true,
      depth: -1 - index,
      priority: -1,
      proximity: 0,
      point: { x: cursor.x, y: cursor.y },
    })
  }
  return hits
}

/** The ids of `markups` the skip leaves out; null when it leaves out none. */
function skippedIds(
  markups: readonly PdfMarkup[],
  skip: PdfPickSkip | null | undefined,
): ReadonlySet<string> | null {
  if (!skip) return null
  let ids: Set<string> | null = null
  for (const markup of markups)
    if (skipsMarkup(skip, markup)) {
      ids ??= new Set()
      ids.add(markup.id)
    }
  return ids
}

/** The candidates with those of `skipped` (and every one when `all`) made Tab-only. */
function tabOnly<T extends { itemId: string; cycleOnly?: true }>(
  candidates: T[],
  skipped: ReadonlySet<string> | null,
  all = false,
): T[] {
  if (!all && !skipped) return candidates
  return candidates.map((candidate) =>
    all || skipped?.has(candidate.itemId) ? { ...candidate, cycleOnly: true as const } : candidate,
  )
}

/** The document's markups grouped by page, in saved order. */
export function markupsByPage(markups: readonly PdfMarkup[]): Map<string, PdfMarkup[]> {
  const out = new Map<string, PdfMarkup[]>()
  for (const markup of markups) {
    const list = out.get(markup.pageId)
    if (list) list.push(markup)
    else out.set(markup.pageId, [markup])
  }
  return out
}

/** A box in stack mm on page `slot` as a box in its page mm (quarter turns keep it a box). */
export function stackBoxToPage(slot: PageSlot, box: PdfBox): PdfBox {
  const a = stackToPageMm(slot, { x: box.minX, y: box.minY })
  const b = stackToPageMm(slot, { x: box.maxX, y: box.maxY })
  return {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
  }
}

const overlaps = (a: PdfBox, b: PdfBox) =>
  a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY

const reachCache = new WeakMap<readonly PdfMarkup[], PdfBox>()

/** The page and everything its markups draw (past its edge too), page mm. */
function pageReach(slot: PageSlot, markups: readonly PdfMarkup[]): PdfBox {
  const cached = reachCache.get(markups)
  if (cached) return cached
  const reach = { minX: 0, minY: 0, maxX: slot.pageSize.widthMm, maxY: slot.pageSize.heightMm }
  for (const markup of markups) {
    const bounds = markupBounds(markup)
    reach.minX = Math.min(reach.minX, bounds.minX)
    reach.minY = Math.min(reach.minY, bounds.minY)
    reach.maxX = Math.max(reach.maxX, bounds.maxX)
    reach.maxY = Math.max(reach.maxY, bounds.maxY)
  }
  reachCache.set(markups, reach)
  return reach
}

/**
 * Ordered candidates of the markups under `point` (stack mm) on every page near it; `mmPerPixel`
 * is stack (= page) mm per CSS pixel.
 */
export function markupCandidatesAt(
  stack: PageStack,
  pickable: PickableMarkups,
  point: PdfPoint,
  mmPerPixel: number,
): MarkupCandidate[] {
  const index = pageIndexAt(stack, point)
  if (index < 0) return []
  const margin = MARKUP_GEOMETRY.pickTolerancePx * mmPerPixel
  const hits: MarkupCandidate[] = []
  const guides = pickable.guideLines?.byPage ?? null
  const guidesSkipped = skipsGroup(pickable.skip, 'guide-lines')
  for (const slot of stack.slots.slice(Math.max(0, index - 2), index + 3)) {
    const lines = guides?.get(slot.pageId)
    if (lines?.length)
      hits.push(
        ...tabOnly(
          guideLineCandidatesOnPage(
            { id: slot.pageId, ...slot.pageSize },
            lines,
            stackToPageMm(slot, point),
            margin,
            mmPerPixel,
          ),
          null,
          guidesSkipped,
        ),
      )
    const markups = pickable.byPage.get(slot.pageId)
    if (!markups?.length) continue
    const cursor = stackToPageMm(slot, point)
    // Open popups first: they draw over every markup and may lie past the markups' reach.
    if (pickable.notePopups)
      hits.push(
        ...tabOnly(
          notePopupCandidatesAt(
            { id: slot.pageId, markups, hiddenLayerIds: pickable.hiddenLayerIds },
            cursor,
            margin,
          ),
          skippedIds(markups, pickable.skip),
        ),
      )
    const reach = pageReach(slot, markups)
    if (
      !pickable.onLabel &&
      (cursor.x < reach.minX - margin ||
        cursor.x > reach.maxX + margin ||
        cursor.y < reach.minY - margin ||
        cursor.y > reach.maxY + margin)
    )
      continue
    hits.push(
      ...tabOnly(
        markupHitsAt(
          { id: slot.pageId, markups, hiddenLayerIds: pickable.hiddenLayerIds },
          cursor,
          mmPerPixel,
          pickable.onLabel,
        ),
        skippedIds(markups, pickable.skip),
      ),
    )
  }
  return orderedCandidates([...selectedEdgesFirst(hits, pickable.selected)]) as MarkupCandidate[]
}

/** The click candidate of a whole Length string: `lengthString` holds the ids it selects. */
export type LengthStringCandidate = MarkupCandidate & { lengthString: readonly string[] }

/** The key suffix of a string's one segment, the Tab-only candidate behind its string. */
const LENGTH_SEGMENT_MARKER = '#segment'

/** Whether a candidate key is that of a string's one segment (Tab reached the segment). */
export const isLengthSegmentKey = (key: string | null | undefined): boolean =>
  !!key && key.endsWith(LENGTH_SEGMENT_MARKER)

/** Per canvas, the segment Tab made current behind its string (`#segment`), if any. */
const cycledSegments = new WeakMap<HTMLCanvasElement, string>()

/** Notes the candidate Tab made current on `canvas` (the pick provider's `cycled`). */
export function noteCycledLengthSegment(
  canvas: HTMLCanvasElement,
  id: string | null,
  key: string | undefined,
): void {
  if (id && isLengthSegmentKey(key)) cycledSegments.set(canvas, id)
  else cycledSegments.delete(canvas)
}

/**
 * The Length whose one segment Tab made current on `canvas` (not its string): a click there takes
 * that segment alone. Null otherwise.
 */
export const cycledLengthSegmentOn = (canvas: HTMLCanvasElement): string | null =>
  cycledSegments.get(canvas) ?? null

/** The candidate's whole string; null for any other candidate. */
export const lengthStringOfCandidate = (candidate: object): readonly string[] | null =>
  (candidate as Partial<LengthStringCandidate>).lengthString ?? null

/** The walked strings of a page's Lengths, kept per markups array (hover asks on every move). */
const lengthStringsCache = new WeakMap<readonly PdfMarkup[], Map<string, readonly string[]>>()
function lengthStringOnPage(markups: readonly PdfMarkup[], id: string): readonly string[] {
  let strings = lengthStringsCache.get(markups)
  if (!strings) lengthStringsCache.set(markups, (strings = new Map()))
  let ids = strings.get(id)
  if (!ids) {
    // The walk reads `records.markups` alone; these are the page's own.
    const page = { records: { markups } } as unknown as Pick<PdfDocument, 'records'>
    ids = measureLengthString(page, id)?.ids ?? []
    strings.set(id, ids)
  }
  return ids
}

/**
 * The whole string a click on the Length `id` of `pageId` selects (DL5): its segments a pick can
 * reach (not on a hidden layer, not skipped), the clicked one first, so its grips are the ones
 * shown. Null when `id` is no Length, `takesString` refuses it, or fewer than two are reachable.
 */
export function reachableLengthString(
  pickable: Pick<PickableMarkups, 'byPage' | 'hiddenLayerIds' | 'skip'>,
  pageId: string,
  id: string,
  takesString: (id: string) => boolean,
): readonly string[] | null {
  const markups = pickable.byPage.get(pageId)
  if (!markups?.length) return null
  const markup = markups.find((entry) => entry.id === id)
  if (markup?.kind !== 'measure-length' || !takesString(markup.id)) return null
  const reachable = lengthStringOnPage(markups, markup.id).filter((member) => {
    const entry = markups.find((other) => other.id === member)
    return (
      !!entry &&
      !pickable.hiddenLayerIds?.has(entry.layerId) &&
      !(pickable.skip && skipsMarkup(pickable.skip, entry))
    )
  })
  if (reachable.length < 2) return null
  // A skipped clicked segment (reached by Tab) is left out with the others the pick skips.
  return reachable.includes(id) ? [id, ...reachable.filter((member) => member !== id)] : reachable
}

/**
 * `candidates` with each Length that `takesString` accepts and whose string has two or more
 * segments a pick can reach replaced by its whole string (clickable when the segment was, under the
 * segment's key) and, right after it, the segment itself as a Tab-only candidate (`#segment`).
 * `pickAt` keeps that order: the two tie, and the segment's key sorts after.
 */
export function withLengthStringCandidates(
  candidates: readonly MarkupCandidate[],
  pickable: PickableMarkups,
  takesString: (id: string) => boolean,
): MarkupCandidate[] {
  const out: MarkupCandidate[] = []
  for (const candidate of candidates) {
    const string = candidate.popup
      ? null
      : reachableLengthString(pickable, candidate.pageId, candidate.itemId, takesString)
    if (!string) {
      out.push(candidate)
      continue
    }
    out.push({ ...candidate, lengthString: string } as LengthStringCandidate, {
      ...candidate,
      key: `${candidate.key}${LENGTH_SEGMENT_MARKER}`,
      cycleOnly: true,
    })
  }
  return out
}

/** Ids a marquee (stack mm) selects over every page it overlaps, in page then draw order. */
export function markupsInStackMarquee(
  stack: PageStack,
  pickable: PickableMarkups,
  rect: PdfBox,
  mode: 'window' | 'crossing',
): string[] {
  const ids: string[] = []
  const guides = skipsGroup(pickable.skip, 'guide-lines')
    ? null
    : (pickable.guideLines?.byPage ?? null)
  for (const slot of stack.slots) {
    const lines = guides?.get(slot.pageId)
    if (lines?.length)
      ids.push(...guideLinesInMarquee(slot.pageSize, lines, stackBoxToPage(slot, rect), mode))
    const markups = pickable.byPage.get(slot.pageId)
    if (!markups?.length) continue
    if (!overlaps(pageBoxToStack(slot, pageReach(slot, markups)), rect)) continue
    const inside = markupsInMarquee(
      { id: slot.pageId, markups, hiddenLayerIds: pickable.hiddenLayerIds },
      stackBoxToPage(slot, rect),
      mode,
    )
    const skipped = skippedIds(markups, pickable.skip)
    ids.push(...(skipped ? inside.filter((id) => !skipped.has(id)) : inside))
  }
  return ids
}

/** A rectangle in pane pixels (origin top-left), as the pick registry's marquee passes it. */
export interface PaneRect {
  left: number
  top: number
  right: number
  bottom: number
  crossing: boolean
}

/** A pane-pixel rectangle in stack mm. */
export function paneRectToStack(camera: PdfCamera, viewport: ViewportSize, rect: PaneRect): PdfBox {
  const a = screenToStack(camera, viewport, { x: rect.left, y: rect.top })
  const b = screenToStack(camera, viewport, { x: rect.right, y: rect.bottom })
  return {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
  }
}

/** The marquee from a press at `start` to `end` (pane px): crossing when dragged to the left. */
export function marqueeRect(start: PdfPoint, end: PdfPoint): PaneRect {
  return {
    left: Math.min(start.x, end.x),
    right: Math.max(start.x, end.x),
    top: Math.min(start.y, end.y),
    bottom: Math.max(start.y, end.y),
    crossing: end.x < start.x,
  }
}

/** The word a marquee shows. */
export const marqueeLabel = (crossing: boolean): string => (crossing ? 'Crossing' : 'Window')

/**
 * A marquee held in page mm on the page `slot` as pane pixels, for the camera now (a page turns by
 * quarter turns, so the rectangle stays square to the pane). `crossing` is the caller's.
 */
export function pageMarqueeRect(
  slot: PageFrameOf,
  camera: PdfCamera,
  viewport: ViewportSize,
  marquee: { from: PdfPoint; to: PdfPoint; crossing: boolean },
): PaneRect {
  const a = stackToScreen(camera, viewport, pageToStack(slot, marquee.from))
  const b = stackToScreen(camera, viewport, pageToStack(slot, marquee.to))
  return {
    left: Math.min(a.x, b.x),
    right: Math.max(a.x, b.x),
    top: Math.min(a.y, b.y),
    bottom: Math.max(a.y, b.y),
    crossing: marquee.crossing,
  }
}

/** The page under a stack point and the point in its page mm; null off every page. */
export function pagePointAt(
  stack: PageStack,
  point: PdfPoint,
): { pageId: string; point: PdfPoint } | null {
  const slot = stack.slots[pageIndexAt(stack, point)]
  if (
    !slot ||
    point.x < slot.left ||
    point.x > slot.right ||
    point.y < slot.bottom ||
    point.y > slot.top
  )
    return null
  return { pageId: slot.pageId, point: stackToPageMm(slot, point) }
}
