/**
 * The drawing entries of the tabs' hidden sets in the app: each tab's masks, the current drawing
 * pick `HS-4` sets, `HH` and `HI` on it, the presets of HS7, Reveal Hidden's overlay and pick, and
 * the two notices. The rules are `../view/hidden-drawing.ts`; this holds the state and reads the
 * pages.
 *
 * A page's reading is the tab's linework cache's. Nothing here reads a page by itself on opening:
 * a command, a right-click or Reveal Hidden with entries on the page does.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PDF_HIDDEN_DRAWING } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { toast } from '../../ui/components/sonner'
import type { OverlayItem } from '../drawing-index/panel-model'
import { presetGroup, SIMILAR_REASON_TEXT } from '../drawing/similar'
import type { DrawingPreset } from '../drawing/similar-types'
import { prepareSimilarIndex } from '../jobs/similar-index'
import type { FillAreaHidden } from '../tools/fill/fill-area-source'
import type { HideSimilarPresetButton } from '../tools/hide-similar/hide-similar-tool'
import type { PageContent, PageContentOf } from '../store/types'
import { clearHiddenDrawn } from '../view/hidden-draw-state'
import {
  activeDrawingEntries,
  addDrawingEntry,
  applyDrawingRule,
  createHiddenDrawingMasks,
  DRAWING_HIDE_NO_CONTENT,
  DRAWING_HIDE_NO_ORDINALS,
  DRAWING_HIDE_NOTHING,
  DRAWING_PRESETS,
  drawingHiddenText,
  drawingHideBlock,
  type DrawingPick,
  type DrawingPresetInput,
  type DrawingPresetLookup,
  drawingShownText,
  groupEntry,
  type HiddenDrawingEntry,
  hiddenDrawingAt,
  hiddenDrawingEntries,
  hiddenDrawingInBox,
  type HiddenDrawingMasks,
  hiddenDrawingOverlayItems,
  type HiddenDrawingRow,
  hiddenDrawingRows,
  hiddenSegments,
  othersEntry,
  presetEntry,
  presetEntryKey,
  removeDrawingRule,
  setDrawingRuleOff,
  SNAPSHOT_HIDDEN_NOTICE,
} from '../view/hidden-drawing'
import {
  type HiddenDrawingRule,
  hiddenEntryKey,
  type HideIsolateState,
  removeHiddenEntries,
  setDrawingEntryOff,
} from '../view/hide-isolate'
import type { LineworkCache, SnapClassesRequest } from '../view/linework-cache'
import { sweepLineworkCache } from './measure-wiring'

const NO_RULES: readonly HiddenDrawingRule[] = []
const TOAST = { id: 'pdf-hide-isolate' }
const READING_PAGE = 'Reading the page…'

/** The matcher behind the seam (`DrawingPresetLookup`): no classes read, no answer. */
export const matcherPreset: DrawingPresetLookup = ({ classes, ...input }) => {
  if (!classes) return { group: null, reason: SIMILAR_REASON_TEXT['no-classes'] }
  const { group, reason, linesKept } = presetGroup({ ...input, classes })
  return {
    group,
    reason: reason ? SIMILAR_REASON_TEXT[reason] : null,
    ...(linesKept ? { linesKept } : {}),
  }
}

/**
 * A page's text runs, once per reading: the reader parses the text on each call, and the matcher
 * keeps its index for the same runs, so new ones would read the whole page again.
 */
const pageRuns = new WeakMap<PageLinework, Promise<readonly PdfTextRun[] | null>>()

export interface HiddenDrawingOptions {
  /** The active tab. */
  presentationId: string | null
  /** The active tab's current page. */
  currentPageId: string | null
  /** Read the canonical page when a preset is queried or invoked. */
  currentPage?(): string | null
  stateOf(presentationId: string): HideIsolateState
  update(presentationId: string, update: (state: HideIsolateState) => HideIsolateState): void
  /** The active tab's pages' content. */
  contentOf: PageContentOf
  /** The active tab's pages' linework (`watchedContentLinework`, so a reading redraws). */
  lineworkOf(pageId: string): { cache: LineworkCache; pageIndex: number } | null
  /** Reveal Hidden is on in the active tab. */
  reveal: boolean
  /** The snap classes request of a page (the project's edge rules). */
  snapRequestOf(pageId: string): SnapClassesRequest | undefined
  /** A layer of the tab's PDF layers shown or hidden; undefined: the file's default. */
  layerOn?(layerId: string): boolean | undefined
  /** Goes up when a page's linework arrives. */
  lineworkVersion: number
  /** The active tab's sheets in order: what a rule on every sheet goes through. */
  pageIds: readonly string[]
}

export interface HiddenDrawing {
  /** A tab's masks (null: no drawing entries): `hiddenOf` keeps its identity while they stay. */
  masksOf(presentationId: string): HiddenDrawingMasks | null
  /** The current drawing pick of the active tab: `HH` hides it, `HI` keeps it. */
  pick: DrawingPick | null
  /** Sets or clears the pick (its tool and card); a new tab starts with none. */
  setPick(pick: DrawingPick | null): void
  /** `HH` or `HI` on the pick, or on `given` (a row of the tool's card). */
  hidePick(command: 'hide-element' | 'isolate-element', given?: DrawingPick): Promise<void>
  /**
   * What the matcher reads of a page (`similarIndex`, `similarToPick`): its reading, classes and
   * text with the tab's mask and layers, or why the page cannot hide.
   */
  matchingPage(pageId: string): Promise<Omit<DrawingPresetInput, 'preset'> | { block: string }>
  /** A preset on a page. */
  runPreset(preset: DrawingPreset, pageId: string | null): Promise<void>
  /** Why a preset cannot run on a page, or null (also for a page not read yet). */
  presetReason(pageId: string | null): string | null
  /** The active tab's drawing entries, for the bottom bar; their eyes may be open. */
  entries: readonly HiddenDrawingEntry[]
  /** The rows of the bottom bar's Sheet lines: a rule's entries make one. */
  rows: readonly HiddenDrawingRow[]
  /** A row's eye: `off`, the group shows and the row stays. */
  setOff(key: string, off: boolean): void
  /** A row's ✕: the entry or the rule goes. */
  remove(key: string): void
  /** A preset's row on other sheets: every sheet with `all`. */
  applyTo(key: string, pages: 'all' | readonly string[]): void
  /** The action bar's preset buttons for the current page. */
  presetButtons(): readonly HideSimilarPresetButton[]
  /** A preset's button: runs it on the current page, or turns its row. */
  togglePreset(preset: DrawingPreset): void
  /** What Fill area and the Paint bucket leave out of a page's edges; null: it hides nothing. */
  edgesHidden(pageId: string): FillAreaHidden | null
  /** The hidden group picked under Reveal Hidden: Show takes it. */
  revealed: HiddenDrawingEntry | null
  /** A click under Reveal Hidden: picks the hidden group under it; true when one was taken. */
  revealPoint(pageId: string, point: Point2, mmPerPixel: number): boolean
  /** A right-click: reads the page for the menu's reasons, and picks as a click does. */
  contextAt(pageId: string, point: Point2, mmPerPixel: number): void
  /** Show on the group picked under Reveal Hidden. */
  showRevealed(): void
  /**
   * A hidden group's Show row under the pointer or keyboard (`on`) and when it leaves: the group is
   * drawn in the Reveal Hidden tint, on the overlay, with no tile drawn. Null clears it.
   */
  previewEntry(key: string | null, on: boolean): void
  /** Reveal Hidden's overlay of the active tab, by page, with the group of a Show row under it. */
  overlayFor(pageId: string | null): ReadonlyMap<string, OverlayItem[]>
  readOverlay(pageId: string | null): void
  /** Says so when a snapshot's area on a page holds hidden drawing items (HS5). */
  noteSnapshot(pageId: string, box: PdfBox): void
  /** Background matching is driven by a page-subscribed child, not the app shell. */
  sweepRules: readonly HiddenDrawingRule[]
  sweepSheet(pageId: string, preset: DrawingPreset): Promise<HiddenDrawingEntry | null | undefined>
}

/** Pick a rule's entry on the live page, falling back to its first available sheet. */
export function previewedDrawingEntry(
  entries: readonly HiddenDrawingEntry[],
  previewKey: string | null,
  pageId: string | null,
) {
  if (!previewKey) return null
  return (
    entries.find((entry) => hiddenEntryKey(entry) === previewKey) ??
    entries.find((entry) => entry.ruleId === previewKey && entry.pageId === pageId) ??
    entries.find((entry) => entry.ruleId === previewKey) ??
    null
  )
}

export function useHiddenDrawing(options: HiddenDrawingOptions): HiddenDrawing {
  const { presentationId, currentPageId, lineworkOf, contentOf, reveal, update, stateOf } = options
  const memos = useRef(new Map<string, ReturnType<typeof createHiddenDrawingMasks>>())
  const masksOf = (id: string): HiddenDrawingMasks | null => {
    let memo = memos.current.get(id)
    if (!memo) memos.current.set(id, (memo = createHiddenDrawingMasks()))
    return memo(stateOf(id))
  }
  const masks = presentationId ? masksOf(presentationId) : null
  const state = presentationId ? stateOf(presentationId) : null
  const entries = useMemo(() => (state ? hiddenDrawingEntries(state) : []), [state])
  const active = useMemo(() => activeDrawingEntries(entries), [entries])

  const [held, setHeld] = useState<(DrawingPick & { presentationId: string }) | null>(null)
  const pick = held?.presentationId === presentationId ? held : null
  const setPick = useCallback(
    (next: DrawingPick | null) =>
      setHeld(next && presentationId ? { ...next, presentationId } : null),
    [presentationId],
  )

  const read = async (
    pageId: string,
  ): Promise<
    { page: NonNullable<ReturnType<typeof lineworkOf>>; linework: PageLinework } | { block: string }
  > => {
    const page = lineworkOf(pageId)
    if (!page) return { block: DRAWING_HIDE_NO_CONTENT }
    const linework = await page.cache.linework(page.pageIndex).catch(() => null)
    if (!linework) return { block: DRAWING_HIDE_NO_ORDINALS }
    const block = drawingHideBlock(linework)
    return block ? { block } : { page, linework }
  }

  const hidePick: HiddenDrawing['hidePick'] = async (command, given = pick ?? undefined) => {
    if (!given || !presentationId) return
    const found = await read(given.pageId)
    if ('block' in found) return void toast.error(found.block, TOAST)
    const entry =
      command === 'hide-element'
        ? groupEntry(given, found.linework)
        : othersEntry(given, found.linework)
    if (!entry) return void toast.error(DRAWING_HIDE_NOTHING, TOAST)
    update(presentationId, (current) => addDrawingEntry(current, entry))
    setHeld(null)
    toast(drawingHiddenText(entry.label), TOAST)
  }

  const matchingPage: HiddenDrawing['matchingPage'] = async (pageId) => {
    const found = await read(pageId)
    return 'block' in found ? found : matchingOn(pageId, found.page, found.linework)
  }

  const matchingOn = async (
    pageId: string,
    { cache, pageIndex }: NonNullable<ReturnType<typeof lineworkOf>>,
    linework: PageLinework,
  ) => {
    let reading = pageRuns.get(linework)
    if (!reading) {
      const reader = contentOf(pageId)?.reader
      reading = reader
        ? reader.pageText(pageIndex).then(
            (text) => text.runs,
            () => null,
          )
        : Promise.resolve(null)
      pageRuns.set(linework, reading)
    }
    const [classes, runs] = await Promise.all([
      cache.loadSnapClasses(pageIndex, options.snapRequestOf(pageId)).catch(() => null),
      reading,
    ])
    // The matcher's slow step, in a worker: what asks next finds it read.
    if (classes) await prepareSimilarIndex({ linework, classes, ...(runs ? { runs } : {}) })
    return {
      linework,
      classes,
      ...(runs ? { runs } : {}),
      hidden: masks?.maskOf(pageId) ?? null,
      ...(options.layerOn ? { layerOn: options.layerOn } : {}),
    }
  }

  const runPreset: HiddenDrawing['runPreset'] = async (preset, pageId) => {
    if (!presentationId || !pageId) return
    toast.loading(READING_PAGE, TOAST)
    const page = await matchingPage(pageId)
    if ('block' in page) return void toast.error(page.block, TOAST)
    const outcome = presetEntry(pageId, { ...page, preset }, matcherPreset)
    if ('message' in outcome) return void toast(outcome.message, TOAST)
    const { entry, note } = outcome
    update(presentationId, (current) => addDrawingEntry(current, entry))
    toast(drawingHiddenText(entry.label), { ...TOAST, ...(note ? { description: note } : {}) })
  }

  const presetReason: HiddenDrawing['presetReason'] = (pageId) => {
    const page = pageId ? lineworkOf(pageId) : null
    if (!page) return DRAWING_HIDE_NO_CONTENT
    return drawingHideBlock(page.cache.peekLinework(page.pageIndex))
  }

  const rules = state?.rules ?? NO_RULES
  const rows = useMemo(
    () => hiddenDrawingRows(entries, rules, options.pageIds),
    [entries, rules, options.pageIds],
  )
  const isRule = (key: string) => rules.some((rule) => rule.id === key)

  const setOff: HiddenDrawing['setOff'] = (key, off) => {
    if (!presentationId) return
    const row = rows.find((candidate) => candidate.key === key)
    update(presentationId, (current) =>
      isRule(key) ? setDrawingRuleOff(current, key, off) : setDrawingEntryOff(current, key, off),
    )
    if (row) toast((off ? drawingShownText : drawingHiddenText)(row.label), TOAST)
  }

  const remove: HiddenDrawing['remove'] = (key) => {
    if (!presentationId) return
    update(presentationId, (current) =>
      isRule(key) ? removeDrawingRule(current, key) : removeHiddenEntries(current, [key]),
    )
  }

  const applyTo: HiddenDrawing['applyTo'] = (key, pages) => {
    const preset = rows.find((row) => row.key === key)?.preset
    const label = DRAWING_PRESETS.find((item) => item.preset === preset)?.label
    if (!presentationId || !preset || !label) return
    update(presentationId, (current) => applyDrawingRule(current, preset, label, pages))
  }

  const presetOn = (preset: DrawingPreset, pageId: string | null) =>
    pageId
      ? entries.find((entry) => hiddenEntryKey(entry) === presetEntryKey(pageId, preset))
      : undefined
  const presetButtons: HiddenDrawing['presetButtons'] = () => {
    const pageId = options.currentPage ? options.currentPage() : currentPageId
    const reason = presetReason(pageId)
    return DRAWING_PRESETS.map(({ preset, short }) => {
      const entry = presetOn(preset, pageId)
      return {
        preset,
        label: short,
        on: !!entry && !entry.off,
        ...(reason ? { disabledReason: reason } : {}),
      }
    })
  }
  const togglePreset: HiddenDrawing['togglePreset'] = (preset) => {
    const pageId = options.currentPage ? options.currentPage() : currentPageId
    const entry = presetOn(preset, pageId)
    if (entry) setOff(hiddenEntryKey(entry), !entry.off)
    else void runPreset(preset, pageId)
  }

  // Rules go through their sheets one at a time, in the background, nearest first. A sheet with no
  // content yet (a project's file not open) waits until the view moves.
  const sweepSheet = async (pageId: string, preset: DrawingPreset) => {
    const content = contentOf(pageId)
    if (!content) return undefined
    const page = { cache: sweepLineworkCache(content.reader), pageIndex: content.sourceIndex }
    const linework = await page.cache.linework(page.pageIndex)
    if (drawingHideBlock(linework)) return null
    const input = await matchingOn(pageId, page, linework)
    const outcome = presetEntry(pageId, { ...input, preset }, matcherPreset)
    return 'entry' in outcome ? outcome.entry : null
  }

  const edgesHidden: HiddenDrawing['edgesHidden'] = (pageId) => {
    const mask = masks?.maskOf(pageId)
    const page = lineworkOf(pageId)
    if (!mask || !page) return null
    return {
      key: mask.key,
      segments: async (target) =>
        hiddenSegments(mask, await page.cache.linework(page.pageIndex), target),
    }
  }

  // Reveal Hidden: the hidden group picked, by entry; gone with the entry or the reveal.
  const [revealedKey, setRevealedKey] = useState<string | null>(null)
  const revealed = (reveal && active.find((entry) => hiddenEntryKey(entry) === revealedKey)) || null

  const hiddenAt = (pageId: string, point: Point2, mmPerPixel: number) => {
    const page = lineworkOf(pageId)
    const linework = page?.cache.peekLinework(page.pageIndex)
    if (!reveal || !linework) return null
    const onPage = active.filter((entry) => entry.pageId === pageId)
    return hiddenDrawingAt(onPage, linework, point, PDF_HIDDEN_DRAWING.pickPx * mmPerPixel)
  }
  const revealPoint: HiddenDrawing['revealPoint'] = (pageId, point, mmPerPixel) => {
    if (!reveal || !active.length) return false
    const entry = hiddenAt(pageId, point, mmPerPixel)
    setRevealedKey(entry ? hiddenEntryKey(entry) : null)
    return !!entry
  }
  const contextAt: HiddenDrawing['contextAt'] = (pageId, point, mmPerPixel) => {
    const page = lineworkOf(pageId)
    if (page) void page.cache.linework(page.pageIndex).catch(() => {})
    revealPoint(pageId, point, mmPerPixel)
  }
  const showRevealed = () => {
    if (revealed) setOff(hiddenEntryKey(revealed), true)
  }

  // A Show row's group: drawn alone, or picked out among the tinted ones under Reveal Hidden.
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  const previewEntry = useCallback<HiddenDrawing['previewEntry']>((key, on) => {
    setPreviewKey((held) => (on ? key : key === null || held === key ? null : held))
  }, [])
  const previewedFor = (pageId: string | null) => previewedDrawingEntry(entries, previewKey, pageId)

  // A rule can reach every sheet: only the current page is read for its preview.
  const readOverlay = (pageId: string | null) => {
    const previewed = previewedFor(pageId)
    const tintPages = reveal ? (masks?.pageIds ?? null) : previewed ? [previewed.pageId] : null
    const target = previewed?.pageId ?? pageId
    const page = target && tintPages?.includes(target) ? lineworkOf(target) : null
    if (page) void page.cache.linework(page.pageIndex).catch(() => {})
  }
  const overlayFor = (pageId: string | null) => {
    const previewed = previewedFor(pageId)
    const tintPages = reveal ? (masks?.pageIds ?? null) : previewed ? [previewed.pageId] : null
    const out = new Map<string, OverlayItem[]>()
    for (const id of tintPages ?? []) {
      const page = lineworkOf(id)
      const linework = page?.cache.peekLinework(page.pageIndex)
      if (!linework) continue
      const onPage = entries.filter(
        (entry) => entry.pageId === id && ((reveal && !entry.off) || entry === previewed),
      )
      out.set(
        id,
        hiddenDrawingOverlayItems(onPage, linework, reveal ? (revealed ?? previewed) : null),
      )
    }
    return out
  }

  // A page's fact goes with its mask, in no tab left.
  const maskedPages = useRef(new Map<string, PageContent>())
  useEffect(() => {
    const now = new Set<string>()
    for (const [id, memo] of memos.current)
      for (const pageId of memo(stateOf(id))?.pageIds ?? []) now.add(pageId)
    for (const [pageId, content] of maskedPages.current) {
      if (now.has(pageId)) continue
      clearHiddenDrawn(content.fileKey, content.sourceIndex)
      maskedPages.current.delete(pageId)
    }
    for (const pageId of now) {
      const content = contentOf(pageId)
      if (content) maskedPages.current.set(pageId, content)
    }
  }, [masks])

  const noteSnapshot: HiddenDrawing['noteSnapshot'] = (pageId, box) => {
    const onPage = active.filter((entry) => entry.pageId === pageId)
    const page = onPage.length ? lineworkOf(pageId) : null
    if (!page) return
    void page.cache.linework(page.pageIndex).then(
      (linework) => {
        if (hiddenDrawingInBox(onPage, linework, box))
          toast.message(SNAPSHOT_HIDDEN_NOTICE, { id: 'pdf-snapshot-hidden' })
      },
      () => {},
    )
  }

  return {
    masksOf,
    pick,
    setPick,
    hidePick,
    matchingPage,
    runPreset,
    presetReason,
    entries,
    rows,
    setOff,
    remove,
    applyTo,
    presetButtons,
    togglePreset,
    edgesHidden,
    revealed,
    revealPoint,
    contextAt,
    showRevealed,
    previewEntry,
    overlayFor,
    readOverlay,
    noteSnapshot,
    sweepRules: rules,
    sweepSheet,
  }
}
