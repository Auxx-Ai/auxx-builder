/**
 * The state of a Hide similar run above the tool's pure gestures: the page read for matching (off
 * the main thread, `prepareSimilarIndex`), the chips, the matches left out, the card's open group,
 * and the tab's drawing pick, which `HH` and `HI` act on while the tool has a group. `hitAt`
 * answers a hover at once and sets no state.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PDF_HIDE_SIMILAR } from '../../../config/pdf-policy'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfHiddenMask } from '../../../integrations/pdf/hidden-ops'
import type { HiddenDrawing } from '../../app/use-hidden-drawing'
import type { PdfPageStore } from '../../workspace/page-store'
import {
  SIMILAR_REASON_TEXT,
  type SimilarHit,
  type SimilarIndex,
  type SimilarRefine,
  similarIndex,
  similarToPick,
} from '../../drawing/similar'
import type { SimilarGroup } from '../../drawing/similar-types'
import {
  groupsTogether,
  hideSimilarAnswer,
  hideSimilarIsClick,
  type HideSimilarAnswer,
  type HideSimilarLeft,
  hitHidden,
  hitInGroup,
  sameHit,
  type SimilarHighlightItems,
  similarHighlightItems,
} from './hide-similar-model'
import type { HideSimilarGesture, PdfHideSimilarToolState } from './hide-similar-tool'

type LayerOn = (layerId: string) => boolean | undefined
type PageReading = { index: SimilarIndex; layerOn?: LayerOn } | { block: string }
const PAGES_KEPT = 8

export interface HideSimilarOptions {
  /** The tool's state; null while it does not run. */
  state: PdfHideSimilarToolState | null
  presentationId: string | null
  currentPageId: string | null
  pageStore?: PdfPageStore
  hiddenDrawing: HiddenDrawing
  /** Ends the gesture: the tool goes back to waiting for one. */
  clear(): void
}

export interface HideSimilarSession {
  gesture: HideSimilarGesture | null
  /** The page is being read for this gesture. */
  reading: boolean
  /** Why the page cannot be matched. */
  block: string | null
  answer: HideSimilarAnswer | null
  /** The group `HH` and `HI` act on: a click's, the open row's, or a window's together. */
  current: SimilarGroup | null
  /** A window's open row. */
  open: SimilarGroup | null
  refine: SimilarRefine
  /** Matches taken out by hand. */
  left: number
  setChip(chip: keyof SimilarRefine, on: boolean): void
  openRow(group: SimilarGroup | null): void
  /** A row or a button under the pointer shows what it covers in place of the current group. */
  previewRow(group: SimilarGroup | null): void
  /** Takes every match left out back. */
  takeBack(): void
  /** What the overlay draws for the current group. */
  highlight: SimilarHighlightItems | null
  /** What a click at this point would take; reads nothing and sets no state. */
  hitAt(pageId: string, point: Point2, mmPerPixel: number): SimilarHighlightItems | null
}

const NO_REFINE: SimilarRefine = {}
const NOTHING_LEFT: readonly HideSimilarLeft[] = []

export function useHideSimilar(options: HideSimilarOptions): HideSimilarSession {
  const { state, presentationId, currentPageId, hiddenDrawing } = options
  const running = !!state
  const gesture = state?.gesture ?? null
  const latest = useRef(options)
  latest.current = options

  const maskOf = useCallback((pageId: string): PdfHiddenMask | null => {
    const { presentationId: id, hiddenDrawing: drawing } = latest.current
    return (id && drawing.masksOf(id)?.maskOf(pageId)) || null
  }, [])

  // A page read once per run: `matchingPage` reads and prepares it, the first time in a worker.
  const pages = useRef(new Map<string, PageReading>())
  const reads = useRef(new Map<string, Promise<PageReading>>())
  const ensure = useCallback((pageId: string): Promise<PageReading> => {
    const known = pages.current.get(pageId)
    if (known) return Promise.resolve(known)
    const running = reads.current.get(pageId)
    if (running) return running
    const reading = latest.current.hiddenDrawing
      .matchingPage(pageId)
      .then((page): PageReading => {
        if ('block' in page) return { block: page.block }
        const { linework, classes, runs, layerOn } = page
        if (!classes) return { block: SIMILAR_REASON_TEXT['no-classes'] }
        const index = similarIndex({ linework, classes, ...(runs ? { runs } : {}) })
        if (index.reason) return { block: SIMILAR_REASON_TEXT[index.reason] }
        if (pages.current.size >= PAGES_KEPT) pages.current.clear()
        const read = { index, ...(layerOn ? { layerOn } : {}) }
        pages.current.set(pageId, read)
        return read
      })
      .catch((error: unknown) => ({
        block: error instanceof Error ? error.message : 'This page could not be read.',
      }))
      .finally(() => reads.current.delete(pageId))
    reads.current.set(pageId, reading)
    return reading
  }, [])

  // Read before the first pick: a hover and a click then answer at once.
  useEffect(() => {
    if (!running) return
    const { pageStore } = latest.current
    const read = () => {
      const pageId = pageStore && presentationId ? pageStore.getPage(presentationId) : currentPageId
      if (pageId) void ensure(pageId)
    }
    read()
    return pageStore && presentationId ? pageStore.subscribe(presentationId, read) : undefined
  }, [running, currentPageId, presentationId, options.pageStore, ensure])
  useEffect(() => {
    if (running) return
    pages.current.clear()
  }, [running])

  // A gesture: its page, its first item, and new chips.
  const [found, setFound] = useState<{
    gestureId: string
    reading: PageReading
    anchor: SimilarHit | null
  } | null>(null)
  const [refine, setRefine] = useState<SimilarRefine>(NO_REFINE)
  const [left, setLeft] = useState<readonly HideSimilarLeft[]>(NOTHING_LEFT)
  const [openKey, setOpenKey] = useState<HideSimilarLeft | null>(null)
  const [preview, setPreview] = useState<SimilarGroup | null>(null)
  const gestureId = gesture?.id ?? null
  useEffect(() => {
    setRefine(NO_REFINE)
    setLeft(NOTHING_LEFT)
    setOpenKey(null)
    setPreview(null)
    if (!gesture) return setFound(null)
    let gone = false
    void ensure(gesture.pageId).then((reading) => {
      if (gone) return
      const hit =
        gesture.point && 'index' in reading
          ? similarToPick({
              index: reading.index,
              point: gesture.point,
              reachMm: gesture.reachMm,
              hidden: maskOf(gesture.pageId),
              ...(reading.layerOn ? { layerOn: reading.layerOn } : {}),
            }).hit
          : null
      setFound({ gestureId: gesture.id, reading, anchor: hit })
    })
    return () => {
      gone = true
    }
  }, [gestureId, ensure, maskOf])

  const reading = gesture && found?.gestureId === gesture.id ? found.reading : null
  const index = reading && 'index' in reading ? reading.index : null
  const hidden = gesture ? maskOf(gesture.pageId) : null
  const hiddenItem =
    !!index &&
    !!found?.anchor &&
    !!gesture &&
    hideSimilarIsClick(gesture) &&
    hitHidden(index.linework, found.anchor, hidden)

  const layerOn = reading && 'layerOn' in reading ? reading.layerOn : undefined
  const answer = useMemo(() => {
    if (!gesture || !index || hiddenItem) return null
    return hideSimilarAnswer({
      index,
      gesture,
      refine,
      left,
      hidden,
      ...(layerOn ? { layerOn } : {}),
    })
  }, [gesture, index, hiddenItem, refine, left, hidden])

  // What the click found is gone: Hide took it, whichever way it was asked.
  useEffect(() => {
    if (hiddenItem) latest.current.clear()
  }, [hiddenItem])
  // A window's groups all hidden: the card has nothing left to show.
  const hadGroups = useRef<string | null>(null)
  if (answer?.groups.length) hadGroups.current = gestureId
  const emptied = !!answer && !answer.groups.length && !left.length
  useEffect(() => {
    if (emptied && hadGroups.current === gestureId) latest.current.clear()
  }, [emptied, gestureId])

  // The open row, followed through chips by an item of it: their ids change with the chips.
  const groups = answer?.groups
  const open = useMemo(() => {
    if (!openKey || !groups) return null
    return groups.find((group) => hitInGroup(openKey, group)) ?? null
  }, [openKey, groups])
  const current = useMemo(() => open ?? (groups ? groupsTogether(groups) : null), [open, groups])

  // The switch for `HH` and `HI`: on while there is a group, off when the tool ends or a tab changes.
  const pick = hiddenDrawing.pick
  useEffect(() => {
    if (!running) {
      if (pick) hiddenDrawing.setPick(null)
      return
    }
    const pageId = gesture?.pageId
    if (current && pageId) {
      if (pick?.group !== current) hiddenDrawing.setPick({ pageId, group: current })
    } else if (pick) hiddenDrawing.setPick(null)
  }, [running, gesture?.pageId, current, pick, hiddenDrawing.setPick])

  useEffect(() => {
    if (latest.current.state?.gesture) latest.current.clear()
    pages.current.clear()
  }, [presentationId])

  // Shift-click: a match of the group leaves it, a match left out comes back.
  const toggle = state?.toggle ?? null
  const seenToggle = useRef<number | null>(null)
  useEffect(() => {
    if (!toggle || seenToggle.current === toggle.serial) return
    seenToggle.current = toggle.serial
    if (!index || !gesture || toggle.pageId !== gesture.pageId) return
    const { hit } = similarToPick({
      index,
      point: toggle.point,
      reachMm: toggle.reachMm,
      hidden: maskOf(toggle.pageId),
      ...(layerOn ? { layerOn } : {}),
    })
    if (!hit) return
    const out = left.some((held) => sameHit(held, hit))
    if (out) setLeft(left.filter((held) => !sameHit(held, hit)))
    else if (answer?.groups.some((group) => hitInGroup(hit, group)))
      setLeft([...left, { paths: hit.paths, texts: hit.texts }])
  }, [toggle, index, gesture, left, answer, maskOf])

  // A window's list highlights a row, or all it would take under Hide and Isolate: every group at
  // once would cover the sheet (Ryan p17: 28 groups).
  const shown = preview ?? open ?? (gesture?.point ? current : null)
  const highlight = useMemo(
    () =>
      shown && index && gesture
        ? similarHighlightItems(gesture.pageId, index.linework, shown.paths, shown.texts)
        : null,
    [shown, index, gesture?.pageId],
  )

  const hitAt = useCallback<HideSimilarSession['hitAt']>(
    (pageId, point, mmPerPixel) => {
      const known = pages.current.get(pageId)
      if (!known) {
        void ensure(pageId)
        return null
      }
      if (!('index' in known)) return null
      const { hit } = similarToPick({
        index: known.index,
        point,
        reachMm: PDF_HIDE_SIMILAR.pickPx * mmPerPixel,
        hidden: maskOf(pageId),
        ...(known.layerOn ? { layerOn: known.layerOn } : {}),
      })
      return hit && similarHighlightItems(pageId, known.index.linework, hit.paths, hit.texts)
    },
    [ensure, maskOf],
  )

  return {
    gesture,
    reading: !!gesture && !reading,
    block: reading && 'block' in reading ? reading.block : null,
    answer,
    current,
    open,
    refine,
    left: left.length,
    setChip: (chip, on) => setRefine((held) => ({ ...held, [chip]: on })),
    openRow: (group) =>
      setOpenKey(group ? { paths: group.paths.slice(0, 1), texts: group.texts.slice(0, 1) } : null),
    previewRow: setPreview,
    takeBack: () => setLeft(NOTHING_LEFT),
    highlight,
    hitAt,
  }
}
