/**
 * The References panel's live list: the selection's references, read as the selection changes, with
 * nothing saved and no undo step.
 *
 * - One clip selected: its references; several: one group per clip. Nothing selected (panel open):
 *   one row per clip with its count of references not placed, and on an Element board the
 *   element's occurrences (DB15).
 * - The selected clip's level is read even with the panel closed, from what the drawing index has
 *   (the bar's References (n) and the toggle show its count). With the panel open, PDFs not indexed
 *   yet are indexed in the background, the progress line saying so, and the rows fill in.
 * - Each level is cached in the tab per scope (`ReferenceLevelCache`); a clip shown again shows its
 *   list at once and is read again only when stale or incomplete.
 * - A row expands into the references inside its view, read when expanded.
 * - Place, Place all and drag place through `placeFromReferences` (one undo step each).
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { BoardDocument } from '../../board/document'
import type { BoardClip } from '../../board/model'
import type { usePlatform } from '../../platform/platform-context'
import { appBatchLinkIndex } from '../batch-link/index-source'
import { drawingIndexStore, subscribeDrawingIndex } from '../drawing-index/cache'
import { drawingIndexService } from '../drawing-index/service-lending'
import type { PdfSelectionStore } from '../interaction/selection'
import { expandNodesFromDepth, withExpandChange } from '../../ui/lib/expand/levels'
import { useExpandScope } from '../../ui/lib/expand/scope'
import { placeBeside } from './board-clip'
import type { BoardStore } from './board-store'
import { ReferenceLevelCache } from './references-cache'
import {
  type BoardReference,
  type CollectElement,
  type ReferenceLevel,
  type ReferenceScope,
  readElementOccurrences,
  readReferenceLevel,
  scopeKey,
  scopeOf,
} from './references-read'
import {
  arrangeReferencePlacements,
  type ReferencePlacement,
  referencePlacementOf,
} from './references-place'
import {
  boardCollectElement,
  indexTitleBlocks,
  type ReferenceProgress,
  ReferenceReader,
} from './references-run'
import {
  notPlacedReferences,
  type ReferenceRow,
  referenceTree,
  rowsOfCallout,
} from './references-states'
import { placeFromReferences } from './use-board-drop'
import type { BoardSources } from './use-board-sources'

/** How long the drawing index stays quiet before the cached levels are read again, ms. */
const INDEX_SETTLE_MS = 1200

/** A group of the panel: one clip's references, or the occurrences of an Element board. */
export interface ReferenceGroup {
  id: string
  title: string
  /** The clip the group's callouts are on (Place all arranges around it); null: occurrences. */
  clipId: string | null
  /** Null while its level is read the first time. */
  rows: ReferenceRow[] | null
  /** References of the group's own level not placed (null while read). */
  notPlaced: number | null
}

/** Nothing selected: a clip and its count of references not placed. */
export interface ReferenceClipSummary {
  clipId: string
  name: string
  notPlaced: number | null
}

/** A callout to highlight on the canvas: on clip `clipId`, at `point` of its page. */
export interface ReferenceHighlight {
  clipId: string
  point: { x: number; y: number }
  /** Hovered (a lighter ring) or the row clicked (preview). */
  kind: 'hover' | 'preview'
}

export interface BoardReferenceListInput {
  store: BoardStore
  selection: PdfSelectionStore
  ids: readonly string[]
  sources: BoardSources
  library: ReturnType<typeof usePlatform>['library']
  open: boolean
  /** Brings a clip on the board into view (On the board's click). */
  onReveal(clip: BoardClip): void
}

const clipName = (clip: BoardClip) =>
  clip.name || clip.source.viewRef?.title || clip.source.viewRef?.detail || 'Clip'

export function useBoardReferenceList(input: BoardReferenceListInput) {
  const { store, ids, sources, library, open } = input
  const latest = useRef(input)
  latest.current = input
  const board = store.document
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const [progress, setProgress] = useState<ReferenceProgress | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [preview, setPreview] = useState<string | null>(null)
  const [hoveredRow, setHoveredRow] = useState<string | null>(null)
  const [hoveredCallout, setHoveredCallout] = useState<{
    clipId: string
    calloutId: string
  } | null>(null)

  const cache = useMemo(() => new ReferenceLevelCache(), [])
  const reader = useMemo(
    () =>
      new ReferenceReader({
        readDocument: sources.readDocument,
        index: appBatchLinkIndex(),
        titleBlocks: (document) => indexTitleBlocks(document, drawingIndexStore()),
        async idle(documentId, name, onProgress) {
          const index = appBatchLinkIndex()
          const update = () => {
            const at = index.progress(documentId)
            if (at) onProgress?.({ message: `Indexing ${name}…`, done: at.done, total: at.total })
          }
          const unsubscribe = index.subscribe(update)
          update()
          try {
            await drawingIndexService()?.idle(documentId)
          } finally {
            unsubscribe()
          }
        },
      }),
    [sources.readDocument],
  )
  // The drawing index changed (another PDF indexed, a page read again): every level is stale,
  // shown as it is and read again once the index settles.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = subscribeDrawingIndex(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        reader.forget()
        cache.invalidate()
        bump()
      }, INDEX_SETTLE_MS)
    })
    return () => {
      if (timer) clearTimeout(timer)
      unsubscribe()
    }
  }, [reader, cache])

  // An Element board's element (DB15), read once per subject while the panel is open.
  const subject = board.subject
  const elementKey = subject?.kind === 'element' ? `${subject.elementId ?? ''}|${subject.mark}` : ''
  const [element, setElement] = useState<{ key: string; element: CollectElement | null } | null>(
    null,
  )
  useEffect(() => {
    if (!open || !elementKey || element?.key === elementKey) return
    let live = true
    const current = latest.current.store.document
    const firstClip = current.items.find((item): item is BoardClip => item.kind === 'clip') ?? null
    void boardCollectElement(current, firstClip, {
      library,
      readDocument: sources.readDocument,
      store: drawingIndexStore(),
      readRegister: sources.sources.readRegister,
    }).then((read) => {
      if (live) setElement({ key: elementKey, element: read })
    })
    return () => {
      live = false
    }
  }, [open, elementKey, element?.key, library, sources.readDocument, sources.sources])
  const [occurrences, setOccurrences] = useState<{
    key: string
    generation: number
    level: ReferenceLevel
  } | null>(null)

  const clips = board.items.filter((item): item is BoardClip => item.kind === 'clip')
  const selectedClips = clips.filter((clip) => ids.includes(clip.id))
  const nothingSelected = ids.length === 0
  const occurrenceRoot =
    element?.element && element.key === elementKey
      ? (clips.find((clip) =>
          element.element!.occurrences.some(
            (o) => o.documentId === clip.source.documentId && o.pageId === clip.source.pageId,
          ),
        ) ??
        clips[0] ??
        null)
      : null

  // The rows shown now, built from the cache (`levelOf` answers null while a level is read).
  const levelOf = (scope: ReferenceScope) => cache.peek(scope)?.level.references ?? null
  const groupOfClip = (clip: BoardClip): ReferenceGroup => {
    const references = levelOf(scopeOf(clip.source))
    return {
      id: clip.id,
      title: clipName(clip),
      clipId: clip.id,
      rows: references
        ? referenceTree({
            items: board.items,
            references,
            parentClipId: clip.id,
            rootSource: clip.source,
            rootId: clip.id,
            expanded,
            levelOf,
          })
        : null,
      notPlaced: references ? notPlacedReferences(board.items, references).length : null,
    }
  }
  const groups: ReferenceGroup[] = selectedClips.map(groupOfClip)
  const occurrenceKey = element?.element ? `${elementKey}|${occurrenceRoot?.id ?? ''}` : null
  if (nothingSelected && element?.element && occurrenceKey) {
    const level = occurrences?.key === occurrenceKey ? occurrences.level : null
    groups.push({
      id: 'occurrences',
      title: `Occurrences of ${element.element.mark}`,
      clipId: null,
      rows: level
        ? referenceTree({
            items: board.items,
            references: level.references,
            parentClipId: occurrenceRoot?.id ?? null,
            rootId: 'occurrences',
            expanded,
            levelOf,
          })
        : null,
      notPlaced: level ? notPlacedReferences(board.items, level.references).length : null,
    })
  }
  const summary: ReferenceClipSummary[] = nothingSelected
    ? clips.map((clip) => {
        const references = levelOf(scopeOf(clip.source))
        return {
          clipId: clip.id,
          name: clipName(clip),
          notPlaced: references ? notPlacedReferences(board.items, references).length : null,
        }
      })
    : []
  const rows = groups.flatMap((group) => group.rows ?? [])
  const rowById = new Map(rows.map((row) => [row.id, row]))

  // What to read: the selected clips always (the count), the rest while the panel is open.
  const wanted: ReferenceScope[] = []
  for (const clip of selectedClips) wanted.push(scopeOf(clip.source))
  if (open) {
    if (nothingSelected) for (const clip of clips) wanted.push(scopeOf(clip.source))
    for (const row of rows) if (row.expanded && row.expand) wanted.push(row.expand)
  }

  // One read at a time, in the order wanted; each (scope, generation, indexing) tried once.
  const tried = useRef(new Map<string, string>())
  const busy = useRef(false)
  const queue = useRef<{ scope: ReferenceScope; index: boolean }[]>([])
  const pump = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      while (queue.current.length) {
        const { scope, index } = queue.current.shift()!
        await reader
          .run((reading) => readReferenceLevel({ scope, reading }), {
            index,
            onLevel(level) {
              cache.set(scope, level, false)
              bump()
            },
            onProgress: setProgress,
          })
          .then(
            (outcome) => {
              cache.set(scope, outcome.level, outcome.complete)
              bump()
            },
            () => undefined,
          )
      }
    } finally {
      busy.current = false
    }
  }, [reader, cache])
  const wantedKey = wanted.map(scopeKey).join('\n')
  useEffect(() => {
    let added = false
    for (const scope of wanted) {
      if (!cache.needsRead(scope)) continue
      const key = scopeKey(scope)
      const attempt = `${cache.generation}|${open ? 'index' : 'stored'}`
      if (tried.current.get(key) === attempt) continue
      tried.current.set(key, attempt)
      queue.current.push({ scope, index: open })
      added = true
    }
    if (added) void pump()
    // `wanted` is read through its key.
  }, [wantedKey, open, cache.generation, pump, cache])

  // The occurrences of an Element board (nothing selected, panel open).
  const showOccurrences = open && nothingSelected && !!element?.element && !!occurrenceKey
  useEffect(() => {
    if (!showOccurrences || !element?.element || !occurrenceKey) return
    if (occurrences?.key === occurrenceKey && occurrences.generation === cache.generation) return
    let live = true
    const read = element.element
    const root = occurrenceRoot
    void reader
      .run((reading) => readElementOccurrences({ element: read, root, reading }), {
        index: true,
        onProgress: setProgress,
        onLevel(level) {
          if (live) setOccurrences({ key: occurrenceKey, generation: cache.generation, level })
        },
      })
      .then((outcome) => {
        if (live)
          setOccurrences({ key: occurrenceKey, generation: cache.generation, level: outcome.level })
      })
    return () => {
      live = false
    }
    // The root follows the key.
  }, [showOccurrences, occurrenceKey, cache.generation, reader])

  // Hover and preview: the callout highlighted on the canvas, the rows highlighted in the panel.
  const highlightOf = (rowId: string | null, kind: ReferenceHighlight['kind']) => {
    const row = rowId ? rowById.get(rowId) : null
    return row?.parentClipId
      ? { clipId: row.parentClipId, point: row.reference.callout.point, kind }
      : null
  }
  const highlight: ReferenceHighlight | null =
    highlightOf(hoveredRow, 'hover') ?? highlightOf(preview, 'preview')
  const highlightedRows = new Set(
    hoveredCallout ? rowsOfCallout(rows, hoveredCallout.clipId, hoveredCallout.calloutId) : [],
  )
  // A preview of a row no longer listed (another clip selected, placed) goes.
  const previewRow = preview ? (rowById.get(preview) ?? null) : null
  useEffect(() => {
    if (preview && !rowById.has(preview)) setPreview(null)
  })

  // Placing (BA18).
  const place = async (placements: readonly ReferencePlacement[], label: string) => {
    const { store, selection, sources } = latest.current
    await placeFromReferences(store, selection, sources, placements, label, { select: false })
  }
  const placementsOf = (row: ReferenceRow): ReferencePlacement[] => {
    const current = latest.current.store.document
    const reference = row.reference
    if (!reference.target) return []
    if (row.parentClipId)
      return arrangeReferencePlacements(
        current,
        row.parentClipId,
        [reference],
        latest.current.sources.rotationOf,
      )
    const placement = referencePlacementOf(
      current,
      reference,
      null,
      placeBeside(current as BoardDocument, reference.target),
    )
    return placement ? [placement] : []
  }
  const placeRow = (rowId: string) => {
    const row = rowById.get(rowId)
    if (!row || row.state.kind !== 'not-placed') return
    setPreview(null)
    void place(placementsOf(row), 'Place reference')
  }
  /** Place all (Arrange references): the clip's own references not placed, around it. */
  const placeAll = (clipId: string) => {
    const current = latest.current.store.document
    const clip = current.items.find(
      (item): item is BoardClip => item.kind === 'clip' && item.id === clipId,
    )
    const references = clip ? levelOf(scopeOf(clip.source)) : null
    if (!clip || !references) return
    const placements = arrangeReferencePlacements(
      current,
      clip.id,
      notPlacedReferences(current.items, references),
      latest.current.sources.rotationOf,
    )
    if (placements.length) void place(placements, 'Arrange references')
  }
  /** A row clicked: On the board selects and reveals its clip; otherwise the preview. */
  const activate = (rowId: string) => {
    const row = rowById.get(rowId)
    if (!row) return
    if (row.state.kind === 'placed') {
      const clipId = row.state.clipId
      const clip = latest.current.store.document.items.find(
        (item): item is BoardClip => item.kind === 'clip' && item.id === clipId,
      )
      if (!clip) return
      setPreview(null)
      latest.current.selection.select([clip.id])
      latest.current.onReveal(clip)
      return
    }
    setPreview((current) => (current === rowId ? null : rowId))
  }
  // The expand and collapse keys: every reference row shown, nested by its depth.
  const expandScope = useExpandScope({
    nodes: () =>
      expandNodesFromDepth(
        rows.map((row) => ({
          id: row.id,
          depth: row.depth,
          hasChildren: !!row.expand,
          open: row.expanded,
        })),
      ),
    apply: (change) => setExpanded((current) => withExpandChange(current, 'open', change)),
  })
  const toggle = (rowId: string) =>
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(rowId)) next.delete(rowId)
      else next.add(rowId)
      return next
    })

  /** The reference of a row dragged onto the board, with the clip its callout is on. */
  const referenceOf = (
    rowId: string,
  ): { reference: BoardReference; parentClipId: string | null } | null => {
    const row = rowById.get(rowId)
    return row && row.state.kind === 'not-placed'
      ? { reference: row.reference, parentClipId: row.parentClipId }
      : null
  }
  const referenceOfRef = useRef(referenceOf)
  referenceOfRef.current = referenceOf

  const single = selectedClips.length === 1 ? groups[0] : null
  return {
    groups,
    summary,
    progress: open ? progress : null,
    /** The single selected clip's references not placed (the bar and the toggle), or null. */
    count: single?.notPlaced ?? null,
    nothingSelected,
    highlight,
    highlightedRows,
    preview: previewRow,
    activate,
    toggle,
    expandScope,
    place: placeRow,
    placeAll,
    hoverRow: setHoveredRow,
    hoverCallout: setHoveredCallout,
    /** Stable: the drop's lookup of a dragged row. */
    referenceOf: useCallback((rowId: string) => referenceOfRef.current(rowId), []),
    selectClip: (clipId: string) => latest.current.selection.select([clipId]),
  }
}

export type BoardReferenceList = ReturnType<typeof useBoardReferenceList>
