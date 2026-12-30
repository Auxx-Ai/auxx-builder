/**
 * A clip's references, read live (first built as Collect references): the callouts inside a region
 * of a page, each resolved to its view on the target sheet as Batch Link resolves it (LK8: the
 * sheet by its read number, else its page label, across the set's PDF members, LK3; the view by its
 * detail number, `viewOfRegionSource`). Nothing is saved: the References panel and the agent read
 * them again whenever they need them (the tab caches them, `references-cache.ts`).
 *
 * One level at a time (`readReferenceLevel`): a reference expands to the references inside its own
 * view, read when it is expanded (plan → section → detail). The depth is the tree's, not a setting.
 *
 * - A callout without a detail names the whole sheet, its title block left out.
 * - A callout keyed to a sheet of the project's register (`CalloutKey.sheetId`/`pageId`) goes to
 *   that page of that document directly (a sheet file read as `sf-<sha256>`), not found again by
 *   number; its target carries the `sheetId`, so a clip placed from it follows the sheet.
 * - A callout that cannot be resolved is listed with the reason.
 * - A callout inside the view it names (its own title) is left out.
 * - Several callouts naming the same view are one reference (its `calloutIds` holds them all).
 *
 * Pure: it reads what the app loaded (`CollectReading`) and says which documents it still needs
 * read (`unread`) or indexed (`unindexed`); the run (`references-run.ts`) loads or indexes those
 * and reads again.
 */
import { regionBounds } from '../../board/geometry'
import { regionContains } from '../../board/loops'
import type {
  BoardClip,
  BoardClipSource,
  BoardItem,
  BoardPagePoint,
  BoardRegion,
} from '../../board/model'
import type { IndexedCallout } from '../drawing-index/passes'
import { foldSheetNumber } from '../drawing/title-block'
import type { DrawingView } from '../drawing/views'
import { viewOfRegionSource } from '../links/link-regions'
import { elementContextRegion } from './board-recipes'
import { roundDecimals } from '../../units/numbers'

/** A page as the reading matches sheets against it. */
export interface CollectPage {
  id: string
  label: string
  /** The sheet number read in its title block, or null. */
  sheetNumber: string | null
  /** The whole page without its title block (a callout naming the sheet, not a view). */
  region: BoardRegion
}

/** A PDF as the reading reads it. */
export interface CollectDocument {
  pages: readonly CollectPage[]
  /** The page's current callouts; null when the page is not indexed for them. */
  callouts(pageId: string): readonly IndexedCallout[] | null
  /** The page's current views; null when they are not indexed. */
  views(pageId: string): readonly DrawingView[] | null
}

export interface CollectReading {
  /** A PDF: undefined while it is not read yet, null when it cannot be read. */
  document(documentId: string): CollectDocument | null | undefined
}

/** The adjustable limits of the references. */
export const BOARD_REFERENCES = Object.freeze({
  /** References one level lists at most. */
  maxPerLevel: 300,
  /** The deepest level the panel's tree and the agent's read go to (the clip's own is 1). */
  maxDepth: 6,
  /** Element boards: callouts this close to an occurrence are on it, page mm. */
  elementNearMm: 40,
})

/** Where a reference's callout is, in the page mm of the page that holds it. */
export interface BoardReferenceCallout {
  calloutId?: string
  reference: string
  documentId: string
  pageId: string
  point: BoardPagePoint
}

/**
 * A reference: a callout (or an Element board's occurrence) and the view or sheet it names, or
 * why it names none. Computed, never saved.
 */
export interface BoardReference {
  /** Stable while the board and the index stay as they are: its scope's key and its target. */
  key: string
  callout: BoardReferenceCallout
  /** Every callout of its scope naming this target (hover links), the first `callout`'s. */
  calloutIds: readonly string[]
  /** The view or sheet; absent with `unresolved`. */
  target?: BoardClipSource
  /** Why the callout names nothing. */
  unresolved?: string
  /**
   * An Element board's occurrence: where the element is on the target's page. Its own references
   * are the callouts near it, not those inside its region.
   */
  near?: BoardPagePoint
}

/** What a level is read inside: a region of a page, or the callouts near a point of it. */
export interface ReferenceScope {
  documentId: string
  pageId: string
  region: BoardRegion
  /** Read the callouts within `BOARD_REFERENCES.elementNearMm` of this point instead. */
  near?: BoardPagePoint
}

export interface ReferenceLevel {
  references: BoardReference[]
  /** PDFs a callout names that are not read yet. */
  unread: string[]
  /** PDFs read whose pages the reading needs are not indexed (callouts or views). */
  unindexed: string[]
}

/**
 * The element of an Element board: its mark and where it occurs. Its occurrences outside the
 * board's clips are listed (a window of the plan around each), each expanding to the callouts near
 * it.
 */
export interface CollectElement {
  mark: string
  occurrences: readonly { documentId: string; pageId: string; atMm: { x: number; y: number } }[]
}

const fold = (text: string | null | undefined) => foldSheetNumber((text ?? '').trim())
const foldDetail = (text: string | null | undefined) =>
  (text ?? '').trim().replace(/\s+/g, ' ').toUpperCase()

/** What a target is: document, page and view (or the whole sheet). */
export function referenceKey(source: Pick<BoardClipSource, 'documentId' | 'pageId' | 'viewRef'>) {
  return `${source.documentId}|${source.pageId}|${source.viewRef ? foldDetail(source.viewRef.detail) || `#${foldDetail(source.viewRef.title)}` : '*'}`
}

/** The scope a reference expands into: the clip showing it when placed, else its own target. */
export function scopeOf(source: BoardClipSource, near?: BoardPagePoint): ReferenceScope {
  return {
    documentId: source.documentId,
    pageId: source.pageId,
    region: source.region,
    ...(near ? { near } : {}),
  }
}

/** The clip of the board showing `target` already (its page, or its register sheet), or null. */
export function placedClipOf(
  items: readonly BoardItem[],
  target: BoardClipSource,
): BoardClip | null {
  const key = referenceKey(target)
  const center = (() => {
    const box = regionBounds(target.region)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  })()
  for (const item of items) {
    if (item.kind !== 'clip') continue
    const source = item.source
    // A clip of the same register sheet shows it, whichever revision it is on.
    const sameSheet = !!target.sheetId && source.sheetId === target.sheetId
    const samePage = source.documentId === target.documentId && source.pageId === target.pageId
    if (!samePage && !sameSheet) continue
    if (referenceKey({ ...source, documentId: target.documentId, pageId: target.pageId }) === key)
      return item
    // A view inside a clip of its page (a whole sheet placed) is on the board already.
    if (target.viewRef && regionContains(source.region, center)) return item
  }
  return null
}

/** The clip of the board showing an occurrence's place (`near`) on its page, or null. */
export function clipShowingPoint(
  items: readonly BoardItem[],
  documentId: string,
  pageId: string,
  point: BoardPagePoint,
): BoardClip | null {
  for (const item of items)
    if (
      item.kind === 'clip' &&
      item.source.documentId === documentId &&
      item.source.pageId === pageId &&
      regionContains(item.source.region, point)
    )
      return item
  return null
}

type Resolution =
  | { target: BoardClipSource }
  | { reason: string }
  /** The callout names its own view. */
  | { own: true }

interface Pending {
  unread: Set<string>
  unindexed: Set<string>
}

/** A page a callout names: its document, the page, the sheet text and the register's sheet. */
interface NamedPage {
  documentId: string
  page: CollectPage
  sheet: string
  sheetId?: string
}

/** The pages `callout` (on `documentId`) names, among the read documents. */
function namedPages(
  callout: IndexedCallout,
  documentId: string,
  reading: CollectReading,
  pending: Pending,
): NamedPage[] {
  const out: NamedPage[] = []
  for (const named of callout.targets) {
    const id = named.documentId ?? documentId
    const document = reading.document(id)
    if (document === undefined) {
      pending.unread.add(id)
      continue
    }
    if (!document) continue
    // A register key: the sheet's current revision page, named, not looked for again.
    const keyed = named.pageId ? document.pages.find((page) => page.id === named.pageId) : null
    if (keyed) {
      if (!out.some((item) => item.documentId === id && item.page.id === keyed.id))
        out.push({
          documentId: id,
          page: keyed,
          sheet: named.sheet,
          ...(named.sheetId ? { sheetId: named.sheetId } : {}),
        })
      continue
    }
    const wanted = fold(named.sheet)
    const bySheet = named.label
      ? []
      : document.pages.filter((page) => page.sheetNumber && fold(page.sheetNumber) === wanted)
    const found = bySheet.length
      ? bySheet
      : document.pages.filter((page) => page.label && fold(page.label) === wanted)
    for (const page of found)
      if (!out.some((item) => item.documentId === id && item.page.id === page.id))
        out.push({ documentId: id, page, sheet: named.sheet })
  }
  return out
}

/** The view or sheet `callout` names, or why not. */
function resolveCallout(
  callout: IndexedCallout,
  from: { documentId: string; pageId: string },
  reading: CollectReading,
  pending: Pending,
): Resolution {
  const sheetText = callout.sheet || callout.targets[0]?.sheet || callout.reference
  const pages = namedPages(callout, from.documentId, reading, pending)
  if (!pages.length)
    return {
      reason: callout.targets.some((named) => pending.unread.has(named.documentId ?? ''))
        ? `Sheet ${sheetText} is still being read.`
        : `Sheet ${sheetText} is not in this PDF or its project.`,
    }
  const own = pages.filter((item) => item.documentId === from.documentId)
  const single = pages.length === 1 ? pages[0] : own.length === 1 ? own[0] : null
  if (!single)
    return {
      reason: `${callout.reference} names several sheets (${pages.map((item) => item.page.sheetNumber ?? item.page.label).join(', ')}).`,
    }
  const { documentId, page } = single
  const onSheet = single.sheetId ? { sheetId: single.sheetId } : {}
  const sheet = page.sheetNumber ?? page.label ?? single.sheet
  if (!callout.detail) {
    // A sheet's own number (its title block's "A-101" on A-101) names itself.
    if (documentId === from.documentId && page.id === from.pageId) return { own: true }
    return { target: { ...onSheet, documentId, pageId: page.id, region: page.region } }
  }
  const document = reading.document(documentId)
  const views = document ? document.views(page.id) : null
  if (!views) {
    pending.unindexed.add(documentId)
    return { reason: `The views of sheet ${sheet} are not indexed.` }
  }
  const view = viewOfRegionSource(views, { detail: callout.detail })
  if (!view) return { reason: `No view ${callout.detail} on sheet ${sheet}.` }
  const box = view.boxMm
  const region: BoardRegion = {
    kind: 'box',
    box: { x: box.minX, y: box.minY, width: box.maxX - box.minX, height: box.maxY - box.minY },
  }
  // A view's own title ("5/A-501" under view 5 of A-501) names itself.
  if (
    documentId === from.documentId &&
    page.id === from.pageId &&
    regionContains(region, callout.hotspot.center)
  )
    return { own: true }
  const title = view.title?.trim()
  return {
    target: {
      ...onSheet,
      documentId,
      pageId: page.id,
      region,
      viewRef: {
        detail: view.number?.trim() || callout.detail,
        sheet,
        ...(title ? { title } : {}),
      },
    },
  }
}

/** Callouts in reading order: top to bottom, then left to right. */
const readingOrder = (a: IndexedCallout, b: IndexedCallout) =>
  b.hotspot.center.y - a.hotspot.center.y || a.hotspot.center.x - b.hotspot.center.x

/** A scope as a key part: document, page, region and the point read near. */
export function scopeKey(scope: ReferenceScope): string {
  return `${scope.documentId}|${scope.pageId}|${regionKey(scope.region)}${scope.near ? `|@${round(scope.near.x)},${round(scope.near.y)}` : ''}`
}

const round = (value: number) => roundDecimals(value, 2)

/** A short, stable key of a region (FNV-1a of its rounded points). */
export function regionKey(region: BoardRegion): string {
  const text = JSON.stringify(region, (_key, value) =>
    typeof value === 'number' ? round(value) : value,
  )
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `${region.kind}:${hash.toString(36)}`
}

/**
 * The references inside `scope` (one level): its callouts in reading order, each resolved.
 * `keyPrefix` makes the keys of a nested level unique in the tree.
 */
export function readReferenceLevel(input: {
  scope: ReferenceScope
  reading: CollectReading
  keyPrefix?: string
}): ReferenceLevel {
  const { scope, reading } = input
  const prefix = input.keyPrefix ?? scopeKey(scope)
  const pending: Pending = { unread: new Set(), unindexed: new Set() }
  const references: BoardReference[] = []
  const document = reading.document(scope.documentId)
  const done = () => ({
    references,
    unread: [...pending.unread],
    unindexed: [...pending.unindexed],
  })
  if (document === undefined) {
    pending.unread.add(scope.documentId)
    return done()
  }
  if (!document) return done()
  const callouts = document.callouts(scope.pageId)
  if (!callouts) {
    pending.unindexed.add(scope.documentId)
    return done()
  }
  const near = scope.near
  const inside = near
    ? callouts
        .map((callout) => ({
          callout,
          distance: Math.hypot(
            callout.hotspot.center.x - near.x,
            callout.hotspot.center.y - near.y,
          ),
        }))
        .filter((item) => item.distance <= BOARD_REFERENCES.elementNearMm)
        .sort((a, b) => a.distance - b.distance)
        .map((item) => item.callout)
    : callouts
        .filter((callout) => regionContains(scope.region, callout.hotspot.center))
        .sort(readingOrder)
  const byKey = new Map<string, BoardReference>()
  const from = { documentId: scope.documentId, pageId: scope.pageId }
  for (const callout of inside) {
    if (references.length >= BOARD_REFERENCES.maxPerLevel) break
    const resolution = resolveCallout(callout, from, reading, pending)
    if ('own' in resolution) continue
    const key =
      'reason' in resolution
        ? `${prefix}/!${foldDetail(callout.reference)}`
        : `${prefix}/${referenceKey(resolution.target)}`
    const known = byKey.get(key)
    if (known) {
      // Another callout naming the same view (or the same unresolved reference).
      known.calloutIds = [...known.calloutIds, callout.id]
      continue
    }
    const reference: BoardReference = {
      key,
      callout: {
        calloutId: callout.id,
        reference: callout.reference,
        documentId: from.documentId,
        pageId: from.pageId,
        point: { x: callout.hotspot.center.x, y: callout.hotspot.center.y },
      },
      calloutIds: [callout.id],
      ...('reason' in resolution
        ? { unresolved: resolution.reason }
        : { target: resolution.target }),
    }
    byKey.set(key, reference)
    references.push(reference)
  }
  return done()
}

/**
 * The Element board's occurrences: each occurrence of the element becomes a reference (the plan
 * around it, `elementContextRegion`), anchored at the element on `root` (the board's clip that
 * shows it, else `root`'s centre). Its own references are the callouts near it (`near`). One window
 * is listed once.
 */
export function readElementOccurrences(input: {
  element: CollectElement
  /** The clip the occurrences' connectors leave from, or null when the board has no clip. */
  root: Pick<BoardClip, 'id' | 'source'> | null
  reading: CollectReading
}): ReferenceLevel {
  const { element, root, reading } = input
  const pending: Pending = { unread: new Set(), unindexed: new Set() }
  const references: BoardReference[] = []
  const onRootPage = (o: { documentId: string; pageId: string }) =>
    !!root && o.documentId === root.source.documentId && o.pageId === root.source.pageId
  const anchor =
    element.occurrences.find((o) => onRootPage(o) && regionContains(root!.source.region, o.atMm))
      ?.atMm ??
    (() => {
      if (!root) return { x: 0, y: 0 }
      const box = regionBounds(root.source.region)
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })()
  const listed = new Set<string>()
  for (const occurrence of element.occurrences) {
    if (references.length >= BOARD_REFERENCES.maxPerLevel) break
    const at = occurrence.atMm
    // The element on the root clip is where the others are connected from.
    if (onRootPage(occurrence) && regionContains(root!.source.region, at)) continue
    const document = reading.document(occurrence.documentId)
    if (document === undefined) {
      pending.unread.add(occurrence.documentId)
      continue
    }
    if (!document) continue
    const page = document.pages.find((item) => item.id === occurrence.pageId)
    if (!page) continue
    const views = document.views(page.id)
    if (!views) pending.unindexed.add(occurrence.documentId)
    let view: DrawingView | null = null
    for (const candidate of views ?? []) {
      const box = candidate.boxMm
      if (at.x < box.minX || at.x > box.maxX || at.y < box.minY || at.y > box.maxY) continue
      if (
        !view ||
        (box.maxX - box.minX) * (box.maxY - box.minY) <
          (view.boxMm.maxX - view.boxMm.minX) * (view.boxMm.maxY - view.boxMm.minY)
      )
        view = candidate
    }
    const pageBox = regionBounds(page.region)
    const region = elementContextRegion({
      at,
      view: view?.boxMm ?? null,
      page: { widthMm: pageBox.x + pageBox.width, heightMm: pageBox.y + pageBox.height },
    })
    const box = regionBounds(region)
    const windowKey = `${occurrence.documentId}|${page.id}|${Math.round(box.x)}|${Math.round(box.y)}`
    if (listed.has(windowKey)) continue
    listed.add(windowKey)
    const sheet = page.sheetNumber ?? page.label
    references.push({
      key: `element:${foldDetail(element.mark)}/${windowKey}`,
      callout: {
        reference: `${element.mark} · ${sheet}`,
        documentId: root?.source.documentId ?? occurrence.documentId,
        pageId: root?.source.pageId ?? page.id,
        point: { x: anchor.x, y: anchor.y },
      },
      calloutIds: [],
      target: { documentId: occurrence.documentId, pageId: page.id, region },
      near: { x: at.x, y: at.y },
    })
  }
  return { references, unread: [...pending.unread], unindexed: [...pending.unindexed] }
}

/** A reference's short name: "5/A-501 · DETAIL TITLE", the sheet for a whole sheet. */
export function referenceName(reference: Pick<BoardReference, 'target' | 'callout'>): string {
  const ref = reference.target?.viewRef
  if (ref) {
    const number = ref.detail && ref.sheet ? `${ref.detail}/${ref.sheet}` : ref.detail || ref.sheet
    return [number, ref.title].filter(Boolean).join(' · ') || reference.callout.reference
  }
  return reference.callout.reference
}
