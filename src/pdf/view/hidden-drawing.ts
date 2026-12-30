/**
 * Hiding the PDF's own drawing in the tab's hidden set: what makes a `drawing` entry of
 * `hide-isolate.ts`, what the tab's entries give the page view, snapping and Reveal Hidden, and why
 * a page cannot hide. Pure; session only, like the set.
 *
 * - **Entries** are made from a page's reading with ordinals (`hideableOrdinals`), which also takes
 *   a text chain whole and leaves paths that clip out. They keep the ordinals, so a page's mask
 *   needs no reading at hand. Commands add up: a group hidden again takes in what it did not hold.
 * - **Masks** (`createHiddenDrawingMasks`): the union of a page's entries, one `hiddenMaskOf` per
 *   page. The same `HiddenOf` comes back while the tab's drawing entries stay, whatever else its set
 *   does, so an unrelated change schedules nothing. An empty set gives null: no `hiddenOf` at all.
 * - **Isolate** (`HI`, `othersEntry`) hides the complement straight away (HS6: no dimming of the
 *   drawing). A chain holding a kept text stays whole, shown.
 * - **Presets** (HS7) go through `DrawingPresetLookup`: the matcher's `presetGroup` in the app.
 * - **Fill area and the Paint bucket** leave hidden items out of their edges (`hiddenSegments`).
 * - **Reveal Hidden** draws the entries' segments and text boxes as an overlay
 *   (`hiddenDrawingOverlayItems`, no second page render); `hiddenDrawingAt` picks among them.
 */
import { PDF_HIDDEN_DRAWING } from '../../config/pdf-policy'
import { clipSegmentToRect } from '../../geometry/clip-segment-rect'
import { type Point2, pointSegmentDistance } from '../../geometry/vec2'
import {
  hideableOrdinals,
  hiddenMaskOf,
  isHiddenOrdinal,
  type PdfHiddenMask,
} from '../../integrations/pdf/hidden-ops'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import type { OverlayItem } from '../drawing-index/panel-model'
import type { DrawingPreset, SimilarGroup } from '../drawing/similar-types'
import { PDF_REVEALED } from '../markups/render/revealed-drawing'
import {
  addHiddenEntries,
  EMPTY_HIDE_ISOLATE,
  type HiddenDrawingRule,
  type HiddenEntry,
  hiddenEntryKey,
  type HideIsolateState,
  removeHiddenEntries,
} from './hide-isolate'
import type { HiddenOf } from './tile-schedule'

/** A `drawing` entry of the hidden set. */
export type HiddenDrawingEntry = HiddenEntry & { kind: 'drawing' }

/**
 * The tab's current drawing pick (`HS-4` sets it): the group `HH` hides and `HI` keeps. Null: `HH`
 * and `HI` act on the selected markups as ever.
 */
export interface DrawingPick {
  pageId: string
  group: SimilarGroup
}

const isDrawing = (entry: HiddenEntry): entry is HiddenDrawingEntry => entry.kind === 'drawing'

/** The tab's drawing entries in the order added, those with their eye open too. */
export const hiddenDrawingEntries = (state: HideIsolateState): HiddenDrawingEntry[] =>
  state.entries.filter(isDrawing)

/** The entries that hide now: not those with their eye open. */
export const activeDrawingEntries = (
  entries: readonly HiddenDrawingEntry[],
): HiddenDrawingEntry[] => entries.filter((entry) => !entry.off)

// ── Why a page cannot hide ───────────────────────────────────────────────────────────────────

export const DRAWING_HIDE_NO_CONTENT = 'This page has no drawing to hide'
export const DRAWING_HIDE_SCAN = 'This page is a scan: it has no drawing items to hide'
export const DRAWING_HIDE_TOO_DENSE = 'This page is too dense to hide drawing items'
export const DRAWING_HIDE_NO_ORDINALS = 'This page’s drawing could not be read for hiding'
export const DRAWING_HIDE_NOTHING = 'None of these items can be hidden'
/** What a page says about itself: a menu keeps a disabled preset with one of these, not others. */
export const DRAWING_HIDE_REASONS: ReadonlySet<string> = new Set([
  DRAWING_HIDE_NO_CONTENT,
  DRAWING_HIDE_SCAN,
  DRAWING_HIDE_TOO_DENSE,
  DRAWING_HIDE_NO_ORDINALS,
])

/**
 * Why the page read as `linework` cannot hide drawing items, or null. Not read yet (null) is no
 * reason: a command reads the page and says so then, and no menu reads a page for its entries.
 */
export function drawingHideBlock(linework: PageLinework | null | undefined): string | null {
  if (!linework) return null
  if (linework.tooDense) return DRAWING_HIDE_TOO_DENSE
  if (linework.ordinalCount === undefined || !linework.paths?.ordinal)
    return DRAWING_HIDE_NO_ORDINALS
  return linework.paths.count === 0 && !linework.texts?.count ? DRAWING_HIDE_SCAN : null
}

// ── Entries ──────────────────────────────────────────────────────────────────────────────────

/** The entry of `group` on page `pageId`, or null when the page cannot hide any of it. */
function entryOf(
  pageId: string,
  group: Pick<SimilarGroup, 'id' | 'label' | 'paths' | 'texts'>,
  linework: PageLinework,
): HiddenDrawingEntry | null {
  const opCount = linework.ordinalCount
  if (opCount === undefined) return null
  const ordinals = hideableOrdinals(linework, { paths: group.paths, texts: group.texts })
  if (!ordinals.length) return null
  return {
    kind: 'drawing',
    pageId,
    groupId: group.id,
    label: group.label,
    paths: group.paths,
    texts: group.texts,
    ordinals,
    opCount,
    mode: 'hide',
  }
}

/** `HH`: the entry that hides the picked group. */
export const groupEntry = (pick: DrawingPick, linework: PageLinework): HiddenDrawingEntry | null =>
  entryOf(pick.pageId, pick.group, linework)

/** "Everything except 64 dashed lines". */
export const othersLabel = (label: string) => `Everything except ${label}`

/**
 * `HI`: the entry that hides everything else on the page. Text that flows on from a kept text stays
 * too: a chain is hidden whole or not at all, and hiding it would take the kept text with it.
 */
export function othersEntry(pick: DrawingPick, linework: PageLinework): HiddenDrawingEntry | null {
  const { group, pageId } = pick
  const keptPaths = new Set(group.paths)
  const paths: number[] = []
  for (let p = 0; p < (linework.paths?.count ?? 0); p++) if (!keptPaths.has(p)) paths.push(p)
  const items = linework.texts
  const keptChains = new Set(group.texts.map((text) => items?.chain[text]))
  const texts: number[] = []
  for (let t = 0; t < (items?.count ?? 0); t++) if (!keptChains.has(items?.chain[t])) texts.push(t)
  return entryOf(
    pageId,
    { id: `others:${group.id}`, label: othersLabel(group.label), paths, texts },
    linework,
  )
}

const merged = (a: readonly number[], b: readonly number[]) => [...new Set([...a, ...b])]

/** The set with `entry`: a group already there takes in what it did not hold (commands add up). */
export function addDrawingEntry(
  state: HideIsolateState,
  entry: HiddenDrawingEntry,
): HideIsolateState {
  const key = hiddenEntryKey(entry)
  const old = state.entries.find(
    (held): held is HiddenDrawingEntry => isDrawing(held) && hiddenEntryKey(held) === key,
  )
  if (!old) return addHiddenEntries(state, [entry])
  const ordinals = merged(old.ordinals, entry.ordinals)
  const sameRule = !entry.ruleId || entry.ruleId === old.ruleId
  if (ordinals.length === old.ordinals.length && !old.off && sameRule) return state
  const next: HiddenDrawingEntry = {
    ...old,
    paths: merged(old.paths, entry.paths),
    texts: merged(old.texts, entry.texts),
    ordinals,
    off: false,
    ...(entry.ruleId ? { ruleId: entry.ruleId } : {}),
  }
  return { ...state, entries: state.entries.map((held) => (held === old ? next : held)) }
}

// ── Presets (HS7) ────────────────────────────────────────────────────────────────────────────

/** What a preset is asked on a page (`presetGroup` of `../drawing/similar.ts` takes these). */
export interface DrawingPresetInput {
  linework: PageLinework
  /** The page's snap classes; null: they could not be read. */
  classes: Uint8Array | null
  /** The page's text runs, when read. */
  runs?: readonly PdfTextRun[]
  /** What the tab hides on the page now: left out of the answer. */
  hidden?: PdfHiddenMask | null
  layerOn?: (layerId: string) => boolean | undefined
  preset: DrawingPreset
}

/**
 * The seam to the matcher (injected, so these rules do not load it): the group a preset hides, null
 * when the page shows none, or why the page cannot answer.
 */
export type DrawingPresetLookup = (input: DrawingPresetInput) => {
  group: SimilarGroup | null
  reason: string | null
  /** Structure only kept the page's plain lines as well: the page should be told. */
  linesKept?: boolean
}

/** The presets in menu order, with their action ids (View and context Hide/Isolate submenus). */
export const DRAWING_PRESETS: readonly {
  preset: DrawingPreset
  actionId: string
  label: string
  /** What the page does not show, when it has none (`noPresetItemsText`). */
  none: string
  /** Its button in Hide similar's action bar. */
  short: string
}[] = [
  {
    preset: 'dimensions',
    actionId: 'hide-drawing-dimensions',
    label: 'Hide dimensions',
    none: 'dimensions',
    short: 'Dimensions',
  },
  {
    preset: 'grids',
    actionId: 'hide-drawing-grids',
    label: 'Hide grids',
    none: 'grids',
    short: 'Grids',
  },
  {
    preset: 'tags-text',
    actionId: 'hide-drawing-tags-text',
    label: 'Hide tags and text',
    none: 'tags or text',
    short: 'Tags and text',
  },
  {
    preset: 'hatch',
    actionId: 'hide-drawing-hatch',
    label: 'Hide hatch',
    none: 'hatch',
    short: 'Hatch',
  },
  {
    preset: 'structure-only',
    actionId: 'hide-drawing-structure-only',
    label: 'Structure only',
    none: 'other drawing items',
    short: 'Structure only',
  },
]

/** The presets' action ids in menu order. */
export const DRAWING_PRESET_ACTION_IDS: readonly string[] = DRAWING_PRESETS.map(
  (entry) => entry.actionId,
)

/** The preset of an action id (`DRAWING_PRESETS`), or null. */
export const drawingPresetOfAction = (actionId: string): DrawingPreset | null =>
  DRAWING_PRESETS.find((entry) => entry.actionId === actionId)?.preset ?? null

/** "No grids shown on this page". */
export const noPresetItemsText = (preset: DrawingPreset) =>
  `No ${DRAWING_PRESETS.find((entry) => entry.preset === preset)?.none ?? 'such items'} shown on this page`

/**
 * A preset on page `pageId`: the entry that hides what it finds with a `note` to go with it, or what
 * to tell the user (why the page cannot answer, or that it shows none).
 */
export function presetEntry(
  pageId: string,
  input: DrawingPresetInput,
  lookup: DrawingPresetLookup,
): { entry: HiddenDrawingEntry; note?: string } | { message: string } {
  const { group, reason, linesKept } = lookup(input)
  if (reason) return { message: reason }
  const entry = group ? entryOf(pageId, group, input.linework) : null
  if (!entry) return { message: noPresetItemsText(input.preset) }
  return linesKept ? { entry, note: DRAWING_LINES_KEPT_NOTE } : { entry }
}

/** The key of a preset's entry on a page. */
export const presetEntryKey = (pageId: string, preset: DrawingPreset) =>
  `drawing:${pageId}:preset:${preset}`

/** The preset that made an entry, or null. */
export const presetOfEntry = (entry: Pick<HiddenDrawingEntry, 'groupId'>): DrawingPreset | null =>
  DRAWING_PRESETS.find((item) => entry.groupId === `preset:${item.preset}`)?.preset ?? null

// ── Rules ───────────────────────────────────────────────────────────────────────────

const ruleId = (preset: DrawingPreset) => `rule:${preset}`
const ruleTakes = (rule: HiddenDrawingRule, pageId: string) =>
  rule.pages === 'all' || rule.pages.includes(pageId)

/**
 * The set with `preset` applied to `pages`, one rule per preset: applied again it takes in the new
 * sheets. Entries of the preset already on those sheets join the rule.
 */
export function applyDrawingRule(
  state: HideIsolateState,
  preset: DrawingPreset,
  label: string,
  pages: 'all' | readonly string[],
): HideIsolateState {
  const id = ruleId(preset)
  const old = state.rules?.find((rule) => rule.id === id)
  const joinedPages =
    pages === 'all' || old?.pages === 'all'
      ? 'all'
      : [...new Set([...(old?.pages ?? []), ...pages])]
  const rule: HiddenDrawingRule = { id, preset, label, pages: joinedPages, done: old?.done ?? [] }
  const held = state.entries.filter(
    (entry): entry is HiddenDrawingEntry =>
      isDrawing(entry) && presetOfEntry(entry) === preset && ruleTakes(rule, entry.pageId),
  )
  const joined = new Set<HiddenEntry>(held)
  return {
    ...state,
    entries: state.entries.map((entry) => (joined.has(entry) ? { ...entry, ruleId: id } : entry)),
    rules: [
      ...(state.rules ?? []).filter((other) => other !== old),
      { ...rule, done: [...new Set([...rule.done, ...held.map((entry) => entry.pageId)])] },
    ],
  }
}

/** A sheet answered for a rule: its entry, if it has something to hide. A rule gone takes nothing. */
export function ruleSheetDone(
  state: HideIsolateState,
  id: string,
  pageId: string,
  entry: HiddenDrawingEntry | null,
): HideIsolateState {
  const rule = state.rules?.find((item) => item.id === id)
  if (!rule) return state
  const withEntry = entry
    ? addDrawingEntry(state, { ...entry, ruleId: id, ...(rule.off ? { off: true } : {}) })
    : state
  const done = { ...rule, done: [...rule.done, pageId] }
  return {
    ...withEntry,
    rules: (state.rules ?? []).map((item) => (item === rule ? done : item)),
  }
}

/** The next sheet to read for a rule, nearest `currentPageId` first, or null. */
export function nextRuleSheet(
  rules: readonly HiddenDrawingRule[],
  pageIds: readonly string[],
  currentPageId: string | null,
  unread: ReadonlySet<string>,
): { rule: HiddenDrawingRule; pageId: string } | null {
  const current = currentPageId ? pageIds.indexOf(currentPageId) : -1
  const from = current < 0 ? 0 : current
  const near = [...pageIds.keys()].sort((a, b) => Math.abs(a - from) - Math.abs(b - from))
  for (const rule of rules) {
    if (rule.off) continue
    for (const i of near) {
      const pageId = pageIds[i]
      if (ruleTakes(rule, pageId) && !rule.done.includes(pageId) && !unread.has(pageId))
        return { rule, pageId }
    }
  }
  return null
}

/** A rule's eye: every sheet's entry, and no more sheets read while it is open. */
export function setDrawingRuleOff(
  state: HideIsolateState,
  id: string,
  off: boolean,
): HideIsolateState {
  return {
    ...state,
    entries: state.entries.map((entry) =>
      isDrawing(entry) && entry.ruleId === id ? { ...entry, off } : entry,
    ),
    rules: state.rules?.map((rule) => (rule.id === id ? { ...rule, off } : rule)),
  }
}

/** A rule's ✕: the rule and what it hides. */
export function removeDrawingRule(state: HideIsolateState, id: string): HideIsolateState {
  const rules = state.rules?.filter((rule) => rule.id !== id)
  const gone = hiddenDrawingEntries(state)
    .filter((entry) => entry.ruleId === id)
    .map(hiddenEntryKey)
  const next = removeHiddenEntries(state, gone)
  return next === EMPTY_HIDE_ISOLATE ? next : { ...next, rules }
}

/** A row of the menu's Sheet lines: an entry on its sheet, or a rule over its sheets. */
export interface HiddenDrawingRow {
  key: string
  label: string
  /** The entry's sheet; a rule has `sheets` instead. */
  pageId?: string
  /** A rule's: "12 of 35 sheets", with "…" while it reads. */
  sheets?: string
  off: boolean
  /** A preset's row can be applied to sheets. */
  preset: DrawingPreset | null
}

/** The rows of the tab's sheet lines: a rule's entries make one. */
export function hiddenDrawingRows(
  entries: readonly HiddenDrawingEntry[],
  rules: readonly HiddenDrawingRule[],
  pageIds: readonly string[],
): HiddenDrawingRow[] {
  const ruleRows = rules.map((rule): HiddenDrawingRow => {
    const total = rule.pages === 'all' ? pageIds.length : rule.pages.length
    const held = entries.filter((entry) => entry.ruleId === rule.id).length
    const reading = rule.done.length < total && !rule.off
    return {
      key: rule.id,
      label: rule.label,
      sheets: `${held} of ${total} ${total === 1 ? 'sheet' : 'sheets'}${reading ? '…' : ''}`,
      off: !!rule.off,
      preset: rule.preset,
    }
  })
  const single = entries
    .filter((entry) => !entry.ruleId)
    .map(
      (entry): HiddenDrawingRow => ({
        key: hiddenEntryKey(entry),
        label: entry.label,
        pageId: entry.pageId,
        off: !!entry.off,
        preset: presetOfEntry(entry),
      }),
    )
  return [...ruleRows, ...single]
}

// ── Masks ────────────────────────────────────────────────────────────────────────────────────

/** A tab's drawing entries as the page view and snapping read them. */
export interface HiddenDrawingMasks {
  /** For `PdfPageView`: its identity stays while the entries stay. */
  hiddenOf: HiddenOf
  /** The mask of a page, null when it hides nothing. */
  maskOf(pageId: string): PdfHiddenMask | null
  /** Drawing items hidden over the pages: the bottom bar's count, an item in two entries once. */
  count: number
  /** The pages with entries. */
  pageIds: readonly string[]
}

/** The mask of `entries`, all of one page: their union (the same mask in any order). */
function maskOfEntries(entries: readonly HiddenDrawingEntry[]): PdfHiddenMask | null {
  const opCount = entries[0]?.opCount
  if (opCount === undefined) return null
  return hiddenMaskOf(
    entries.flatMap((entry) => entry.ordinals),
    opCount,
  )
}

/**
 * The tab's masks from its set, kept between calls: one memo per tab. Null while no entry is a
 * drawing entry; the same object while the drawing entries are the same ones.
 */
export function createHiddenDrawingMasks(): (state: HideIsolateState) => HiddenDrawingMasks | null {
  let held: { entries: readonly HiddenDrawingEntry[]; masks: HiddenDrawingMasks } | null = null
  return (state) => {
    const entries = activeDrawingEntries(hiddenDrawingEntries(state))
    if (!entries.length) {
      held = null
      return null
    }
    if (
      held?.entries.length === entries.length &&
      held.entries.every((entry, i) => entry === entries[i])
    )
      return held.masks
    const byPage = new Map<string, HiddenDrawingEntry[]>()
    for (const entry of entries) {
      const page = byPage.get(entry.pageId)
      if (page) page.push(entry)
      else byPage.set(entry.pageId, [entry])
    }
    const pageMasks = new Map<string, PdfHiddenMask | null>()
    let count = 0
    for (const [pageId, page] of byPage) {
      const mask = maskOfEntries(page)
      pageMasks.set(pageId, mask)
      count += mask?.hiddenCount ?? 0
    }
    const maskOf = (pageId: string) => pageMasks.get(pageId) ?? null
    const masks: HiddenDrawingMasks = {
      hiddenOf: (_content, pageId) => maskOf(pageId),
      maskOf,
      count,
      pageIds: [...byPage.keys()],
    }
    held = { entries, masks }
    return masks
  }
}

/**
 * The segments `mask` hides, as numbered in `target`: what Fill area and the Paint bucket leave out
 * of their edges. `reading` is the tab's reading with ordinals; `target` is the drawing analysis's,
 * the page content without annotations, so its segments must be the first of `reading`'s. Null when
 * they are not: never guess, as the count guard does not.
 */
export function hiddenSegments(
  mask: PdfHiddenMask,
  reading: PageLinework,
  target: PageLinework,
): number[] | null {
  const paths = reading.paths
  const count = target.segmentCount
  if (!paths?.ordinal || reading.ordinalCount !== mask.opCount) return null
  if (count > reading.segmentCount) return null
  for (let k = 0; k < 4 * count; k++) if (reading.coords[k] !== target.coords[k]) return null
  const out: number[] = []
  for (let p = 0; p < paths.count; p++) {
    if (!isHiddenOrdinal(mask, paths.ordinal[p])) continue
    const first = paths.firstSegment[p]
    const end = Math.min(first + paths.segmentCount[p], count)
    for (let s = first; s < end; s++) out.push(s)
  }
  return out
}

// ── Reveal Hidden and what lies where ────────────────────────────────────────────────────────

/** The segments of an entry's paths, as `visit(s)`. */
function forEachSegment(
  entry: HiddenDrawingEntry,
  linework: PageLinework,
  visit: (segment: number) => void,
) {
  const paths = linework.paths
  if (!paths) return
  for (const p of entry.paths) {
    if ((paths.ordinal?.[p] ?? -1) < 0) continue
    const first = paths.firstSegment[p]
    for (let s = first; s < first + paths.segmentCount[p]; s++) visit(s)
  }
}

/** The text boxes of an entry, as `visit(minX, minY, maxX, maxY)`; a chain is hidden whole. */
function forEachTextBox(
  entry: HiddenDrawingEntry,
  linework: PageLinework,
  visit: (minX: number, minY: number, maxX: number, maxY: number) => void,
) {
  const texts = linework.texts
  if (!texts) return
  const hidden = new Set(entry.ordinals)
  for (let t = 0; t < texts.count; t++) {
    if (!hidden.has(texts.ordinal[t])) continue
    const b = texts.boxes
    visit(b[4 * t], b[4 * t + 1], b[4 * t + 2], b[4 * t + 3])
  }
}

/** The overlay item's id of an entry. */
export const hiddenDrawingOverlayId = (entry: HiddenDrawingEntry) =>
  `hidden-drawing:${hiddenEntryKey(entry)}`

/**
 * What Reveal Hidden draws for `entries` of one page: each entry's segments and text boxes as an
 * overlay in the hidden tint (`picked` in the picked one), read from the page's linework: the page
 * itself is not drawn again.
 */
export function hiddenDrawingOverlayItems(
  entries: readonly HiddenDrawingEntry[],
  linework: PageLinework,
  picked: HiddenDrawingEntry | null = null,
): OverlayItem[] {
  const c = linework.coords
  return entries.map((entry) => {
    const linesMm: NonNullable<OverlayItem['linesMm']> = []
    forEachSegment(entry, linework, (s) => {
      linesMm.push({
        a: { x: c[4 * s], y: c[4 * s + 1] },
        b: { x: c[4 * s + 2], y: c[4 * s + 3] },
      })
    })
    forEachTextBox(entry, linework, (minX, minY, maxX, maxY) => {
      const corners = [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
      ]
      for (let i = 0; i < 4; i++) linesMm.push({ a: corners[i], b: corners[(i + 1) % 4] })
    })
    return {
      id: hiddenDrawingOverlayId(entry),
      kind: 'edges',
      tab: 'issues',
      label: entry.label,
      boxMm: null,
      atMm: null,
      rejected: false,
      linesMm,
      tint: entry === picked ? PDF_HIDDEN_DRAWING.pickedTint : PDF_REVEALED.tint,
    }
  })
}

/**
 * The entry of `entries` (one page's) with an item nearest `point` within `radiusMm`, or null: what
 * a click or a right-click takes under Reveal Hidden. A later entry wins a tie.
 */
export function hiddenDrawingAt(
  entries: readonly HiddenDrawingEntry[],
  linework: PageLinework,
  point: Point2,
  radiusMm: number,
): HiddenDrawingEntry | null {
  const c = linework.coords
  let best: HiddenDrawingEntry | null = null
  let nearest = radiusMm
  for (const entry of entries) {
    const consider = (distance: number) => {
      if (distance > nearest) return
      nearest = distance
      best = entry
    }
    forEachSegment(entry, linework, (s) =>
      consider(
        pointSegmentDistance(
          point,
          { x: c[4 * s], y: c[4 * s + 1] },
          { x: c[4 * s + 2], y: c[4 * s + 3] },
        ),
      ),
    )
    forEachTextBox(entry, linework, (minX, minY, maxX, maxY) =>
      consider(
        Math.hypot(
          Math.max(minX - point.x, 0, point.x - maxX),
          Math.max(minY - point.y, 0, point.y - maxY),
        ),
      ),
    )
  }
  return best
}

/** Whether an item of `entries` (one page's) lies in `box`: a snapshot of it shows them (HS5). */
export function hiddenDrawingInBox(
  entries: readonly HiddenDrawingEntry[],
  linework: PageLinework,
  box: PdfBox,
): boolean {
  const c = linework.coords
  const rect = { minXMm: box.minX, minYMm: box.minY, maxXMm: box.maxX, maxYMm: box.maxY }
  let found = false
  for (const entry of entries) {
    forEachSegment(entry, linework, (s) => {
      if (found) return
      const a = { x: c[4 * s], y: c[4 * s + 1] }
      const b = { x: c[4 * s + 2], y: c[4 * s + 3] }
      found = clipSegmentToRect(a, b, rect) !== null
    })
    forEachTextBox(entry, linework, (minX, minY, maxX, maxY) => {
      if (minX <= box.maxX && maxX >= box.minX && minY <= box.maxY && maxY >= box.minY) found = true
    })
    if (found) return true
  }
  return false
}

// ── Texts ────────────────────────────────────────────────────────────────────────────────────

/** A hide's status message: "64 dashed lines hidden". */
export const drawingHiddenText = (label: string) => `${label} hidden`

/** Under Structure only's message, on a page whose classes name too little as structure. */
export const DRAWING_LINES_KEPT_NOTE = 'This sheet draws walls as plain lines, so lines were kept'

/** A row's eye opened, or Show under Reveal Hidden. */
export const drawingShownText = (label: string) => `${label} shown again`

/** The bottom bar's line while a page's drawing could not be hidden (the count guard). */
export const HIDDEN_DRAWN_WHOLE_TEXT =
  'Drawing items are not hidden on this page: its drawing did not match, so it is drawn whole'

/** The notice of a snapshot over hidden drawing items (HS5). */
export const SNAPSHOT_HIDDEN_NOTICE =
  'This snapshot shows hidden drawing items: a snapshot cuts the whole page.'
