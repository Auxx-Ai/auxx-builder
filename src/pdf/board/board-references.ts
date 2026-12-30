/**
 * Connectors made from the drawing index's callouts.
 *
 * When a referenced view is placed on a board, a connector runs from the callout that names it, in
 * a clip already on the board, to the new clip (`referenceConnectors`, pure). A callout "3/A-501"
 * names a clip made from view 3 of sheet A-501 (its `viewRef`), else a clip of the whole of sheet
 * A-501; a callout without a detail names a clip of that sheet. The match is the same the other
 * way: a clip placed after the views it references connects to them.
 *
 * The callouts come from the drawing index as Batch Link reads them (`appBatchLinkIndex`): the
 * stored, current callouts of each page, matched against the set's sheet numbers (LK3). A page not
 * indexed has none; nothing is indexed from here.
 *
 * The References panel knows its callout already and calls `calloutConnector`; any other placement
 * of clips calls `withReferenceConnectors` (one undo step with the clips) or `connectPlacedClips`
 * (its own step).
 */
import { newConnector, type BoardCalloutSpot } from '../../board/connectors'
import type { BoardDocument } from '../../board/document'
import { regionContains } from '../../board/loops'
import type { BoardClip, BoardConnector, BoardItem, BoardPagePoint } from '../../board/model'
import { subscribeDrawingIndex } from '../drawing-index/cache'
import type { CalloutReading } from '../drawing-index/callout-reading'
import type { IndexedCallout } from '../drawing-index/passes'
import { foldSheetNumber } from '../drawing/title-block'
import type { BatchLinkIndex } from '../batch-link/index-source'
import type { PdfDocument } from '../model/document'
import type { BoardStore } from './board-store'
import { addItems } from './edits'

/** What the matching reads of each clip's page. */
export interface BoardReferenceReading {
  /** The page's current callouts; null when the page is not indexed for them. */
  callouts(documentId: string, pageId: string): readonly IndexedCallout[] | null
  /** The sheet number read on the page, or null. */
  sheetNumber(documentId: string, pageId: string): string | null
}

/** A reading over each document's `CalloutReading` by document id. */
export function referenceReadingOf(
  readings: ReadonlyMap<string, CalloutReading>,
): BoardReferenceReading {
  return {
    callouts: (documentId, pageId) => readings.get(documentId)?.callouts.get(pageId) ?? null,
    sheetNumber: (documentId, pageId) => readings.get(documentId)?.sheetNumbers.get(pageId) ?? null,
  }
}

const fold = (text: string) => foldSheetNumber(text.trim())

/** Whether page point `p` lies inside the clip's region. */
const inRegion = (clip: BoardClip, p: BoardPagePoint) => regionContains(clip.source.region, p)

/** The callouts of `clip`'s page inside its region (their hotspot's centre). */
export function calloutsInClip(clip: BoardClip, reading: BoardReferenceReading): IndexedCallout[] {
  return (reading.callouts(clip.source.documentId, clip.source.pageId) ?? []).filter((callout) =>
    inRegion(clip, callout.hotspot.center),
  )
}

/** The Connector tool's spots of a clip: its callouts inside its region. */
export const calloutSpotsOf = (
  clip: BoardClip,
  reading: BoardReferenceReading,
): BoardCalloutSpot[] =>
  calloutsInClip(clip, reading).map((callout) => ({
    id: callout.id,
    reference: callout.reference,
    center: { ...callout.hotspot.center },
    widthMm: callout.hotspot.widthMm,
    heightMm: callout.hotspot.heightMm,
    rotationDeg: callout.hotspot.rotationDeg,
  }))

/**
 * The clips of `clips` a callout on `documentId`'s page names: view clips of its detail on its
 * sheet first, else clips of the whole sheet (no `viewRef`) whose page reads that sheet number. A
 * callout keyed to a register sheet (`sheetId`) names the clips of that sheet, whichever revision
 * they show.
 */
export function clipsNamedBy(
  callout: IndexedCallout,
  documentId: string,
  clips: readonly BoardClip[],
  reading: BoardReferenceReading,
): BoardClip[] {
  const views: BoardClip[] = []
  const sheets: BoardClip[] = []
  for (const target of callout.targets) {
    const targetDocument = target.documentId ?? documentId
    const sheet = fold(target.sheet)
    for (const clip of clips) {
      // A register key names the sheet: a clip of any of its revisions shows it.
      const onSheet = !!target.sheetId && clip.source.sheetId === target.sheetId
      if (!onSheet && clip.source.documentId !== targetDocument) continue
      const ref = clip.source.viewRef
      if (ref) {
        if (
          callout.detail &&
          fold(ref.detail) === fold(callout.detail) &&
          (onSheet || fold(ref.sheet) === sheet) &&
          !views.includes(clip)
        )
          views.push(clip)
        continue
      }
      const number = onSheet
        ? null
        : reading.sheetNumber(clip.source.documentId, clip.source.pageId)
      if ((onSheet || (number && fold(number) === sheet)) && !sheets.includes(clip))
        sheets.push(clip)
    }
  }
  return views.length ? views : sheets
}

/** An automatic connector from a callout in `sourceItemId` to `targetItemId`'s nearest side. */
export const calloutConnector = (input: {
  sourceItemId: string
  callout: { calloutId?: string; reference: string; point: BoardPagePoint }
  targetItemId: string
  id?: string
}): BoardConnector =>
  newConnector(
    {
      kind: 'callout',
      itemId: input.sourceItemId,
      ...(input.callout.calloutId ? { calloutId: input.callout.calloutId } : {}),
      reference: input.callout.reference,
      point: { ...input.callout.point },
    },
    { kind: 'side', itemId: input.targetItemId },
    { id: input.id, automatic: true },
  )

/** Whether `items` already hold a connector of this callout to this target. */
function connected(
  items: readonly BoardItem[],
  sourceId: string,
  callout: IndexedCallout,
  targetId: string,
): boolean {
  return items.some(
    (item) =>
      item.kind === 'connector' &&
      item.from.itemId === sourceId &&
      item.to.itemId === targetId &&
      item.from.kind === 'callout' &&
      (item.from.calloutId === callout.id || fold(item.from.reference) === fold(callout.reference)),
  )
}

/**
 * The connectors to add for the clips of `newIds` among `items` (DB9): from each callout of a clip
 * to the clips it names, where the callout's clip or the named clip is new and no such connector
 * is there yet. A callout naming its own clip connects nothing.
 */
export function referenceConnectors(
  items: readonly BoardItem[],
  newIds: readonly string[],
  reading: BoardReferenceReading,
): BoardConnector[] {
  const fresh = new Set(newIds)
  const clips = items.filter((item): item is BoardClip => item.kind === 'clip')
  const added: BoardConnector[] = []
  for (const source of clips) {
    for (const callout of calloutsInClip(source, reading)) {
      const named = clipsNamedBy(callout, source.source.documentId, clips, reading)
      for (const target of named) {
        if (target.id === source.id) continue
        if (!fresh.has(source.id) && !fresh.has(target.id)) continue
        if (connected([...items, ...added], source.id, callout, target.id)) continue
        added.push(
          calloutConnector({
            sourceItemId: source.id,
            callout: {
              calloutId: callout.id,
              reference: callout.reference,
              point: callout.hotspot.center,
            },
            targetItemId: target.id,
          }),
        )
      }
    }
  }
  return added
}

/**
 * The drawing index's callouts of a board's PDFs, read once per document and again when the
 * index's store changes. `get` answers at once (null while it reads); `read` waits.
 */
export class BoardReferenceCache {
  private readonly readings = new Map<string, Promise<CalloutReading | null>>()
  private readonly ready = new Map<string, CalloutReading | null>()
  private readonly unsubscribe: () => void

  constructor(
    /** A library PDF (live when open), or null. */
    private readonly documentOf: (documentId: string) => Promise<PdfDocument | null>,
    private readonly index: () => Pick<BatchLinkIndex, 'available' | 'read'>,
    /** A reading arrived (draw again). */
    private readonly changed: () => void,
  ) {
    this.unsubscribe = subscribeDrawingIndex(() => this.invalidate())
  }

  private load(documentId: string): Promise<CalloutReading | null> {
    const held = this.readings.get(documentId)
    if (held) return held
    const reading = (async () => {
      const document = await this.documentOf(documentId).catch(() => null)
      if (!document) return null
      return this.index()
        .read(document)
        .catch(() => null)
    })()
    this.readings.set(documentId, reading)
    void reading.then((value) => {
      if (this.readings.get(documentId) !== reading) return
      this.ready.set(documentId, value)
      this.changed()
    })
    return reading
  }

  /** `documentId`'s reading as read so far (null while it reads or when it has none). */
  get(documentId: string): CalloutReading | null {
    if (!this.readings.has(documentId)) void this.load(documentId)
    return this.ready.get(documentId) ?? null
  }

  /** The readings of `documentIds`, read now where not read yet. */
  async read(documentIds: Iterable<string>): Promise<BoardReferenceReading> {
    const ids = [...new Set(documentIds)]
    const values = await Promise.all(ids.map((id) => this.load(id)))
    const map = new Map<string, CalloutReading>()
    ids.forEach((id, i) => {
      const value = values[i]
      if (value) map.set(id, value)
    })
    return referenceReadingOf(map)
  }

  /** The reading over what is read so far (the canvas's callout spots). */
  current(): BoardReferenceReading {
    const map = new Map<string, CalloutReading>()
    for (const [id, value] of this.ready) if (value) map.set(id, value)
    return {
      callouts: (documentId, pageId) => {
        if (!this.readings.has(documentId)) void this.load(documentId)
        return map.get(documentId)?.callouts.get(pageId) ?? null
      },
      sheetNumber: (documentId, pageId) => map.get(documentId)?.sheetNumbers.get(pageId) ?? null,
    }
  }

  /** Everything is read again (the index's store changed). */
  invalidate() {
    this.readings.clear()
    this.changed()
  }

  dispose() {
    this.unsubscribe()
  }
}

/** The PDFs the clips of `items` show. */
export const clipDocumentIds = (items: readonly BoardItem[]): string[] => [
  ...new Set(items.flatMap((item) => (item.kind === 'clip' ? [item.source.documentId] : []))),
]

/**
 * `clips` with the connectors their placement makes (DB9), for one undo step:
 * `store.run(addItems(await withReferenceConnectors(board, clips, cache)))`.
 */
export async function withReferenceConnectors(
  board: Pick<BoardDocument, 'items'>,
  clips: readonly BoardClip[],
  cache: Pick<BoardReferenceCache, 'read'>,
): Promise<BoardItem[]> {
  const items = [...board.items, ...clips]
  const reading = await cache.read(clipDocumentIds(items))
  return [
    ...clips,
    ...referenceConnectors(
      items,
      clips.map((clip) => clip.id),
      reading,
    ),
  ]
}

/**
 * Connects the clips of `clipIds`, already on the board, to the callouts that name them and to the
 * views they name (DB9), as one undo step "Connect references"; the number of connectors added.
 */
export async function connectPlacedClips(
  store: Pick<BoardStore, 'document' | 'run'>,
  clipIds: readonly string[],
  cache: Pick<BoardReferenceCache, 'read'>,
): Promise<number> {
  const reading = await cache.read(clipDocumentIds(store.document.items))
  const connectors = referenceConnectors(store.document.items, clipIds, reading)
  if (!connectors.length) return 0
  return store.run(addItems(connectors), 'Connect references').ok ? connectors.length : 0
}
