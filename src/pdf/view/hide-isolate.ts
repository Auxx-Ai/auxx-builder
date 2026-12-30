/**
 * Hide, dim and isolate in the PDF app: one hidden set per tab, session only (never saved, not
 * undoable, never exported or printed). Pure: the app keeps one `HideIsolateState` per tab
 * (presentation) and passes it through these functions; the page view reads the resolved
 * `HideIsolateView`.
 *
 * An entry names a markup, a condition (the takeoff objects of a measurement type, HI1), a category
 * value or a place (everything outside it), each **dimmed** or **hidden**. Commands add up (an
 * entry already there keeps the stronger mode); only Reset, the Show entries and Reveal Hidden's
 * unhide remove, and Isolate category, which replaces its set's category entries.
 *
 * The rule (`resolveMarkup`): a markup is hidden when an entry that names it hides it, else dimmed
 * when one dims it, else shown. Condition entries act on takeoff objects, category entries on
 * takeoff objects and on the zones of their set, so text, clouds and stamps follow the element
 * commands alone (HI11). A set's category entries name an object only when every value it has in
 * the set has an entry, and act as the weakest of those (`categoryEntryOn`). Hidden markups are not
 * drawn; dimmed ones draw grey at about 20 % and are not picked, snapped to or caught by a window
 * (HI9).
 *
 * **Drawing entries**: an entry can also name items of the PDF's own drawing on one page. Such an
 * entry is always `hide` (HS6: no dimming of the drawing), never names a markup (HI7), and
 * `./hidden-drawing.ts` holds what is done with it.
 *
 * Transient inputs (`HideIsolateInputs`) are the stage 2 hooks: Reveal Hidden (`reveal`), Focus
 * while active (`focusConditionId`: dims the other conditions without an entry, not counted, not
 * ended by Reset), and how category and place entries are matched (`markupValuesOf`,
 * `insidePlace`).
 */
import { zoneChoiceIn } from '../takeoff/zone-choices'
import type { DrawingPreset } from '../drawing/similar-types'
import type { Point2 } from '../../geometry/vec2'
import { markupBounds } from '../markups/geometry/hits'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { isTakeoffKind } from '../model/takeoff'
import { categoryKey, isZoneMarkup } from '../model/zone'

/** How an entry acts: dimmed (grey, not pickable) or hidden (not drawn). */
export type HideMode = 'dim' | 'hide'

/** One entry of a tab's hidden set. */
export type HiddenEntry =
  | { kind: 'markup'; markupId: string; mode: HideMode }
  /** Every takeoff object of a condition (a takeoff measurement type, HI1). */
  | { kind: 'condition'; conditionId: string; mode: HideMode }
  /**
   * The takeoff objects with value `value` of choice field `setId` (a former category set's id;
   * null: no value), read by `HideIsolateInputs.markupValuesOf` (without that input no object) and
   * named only as `categoryEntryOn` says, and every zone giving that field `value` (`zoneHasValue`,
   * F12; none for null).
   */
  | { kind: 'category'; setId: string; value: string | null; mode: HideMode }
  /**
   * A place: every markup outside `ring` (page mm on `pageId`; markups of other pages are outside)
   * is dimmed or hidden. `source` says what made it (a zone's id, or an Isolate window).
   */
  | {
      kind: 'place'
      placeId: string
      pageId: string
      ring: readonly Point2[]
      /**
       * Every loop of the place, even-odd (a zone's outlines and holes); absent: `ring` alone.
       * `ring` is then the largest of them.
       */
      loops?: readonly (readonly Point2[])[]
      source: { kind: 'zone'; zoneId: string } | { kind: 'window' }
      mode: HideMode
    }
  /**
   * A group of drawing items of page `pageId` hidden from the view: always hidden, never dimmed
   * (HS6). `paths` and `texts` index the page's `PageLinework.paths` and `.texts`; `ordinals` (made
   * by `hideableOrdinals`) and `opCount` are what the page's mask is built from, so a mask needs no
   * linework at hand: a file's ordinals are stable.
   */
  | {
      kind: 'drawing'
      pageId: string
      /** `SimilarGroup.id`: one entry per group of a page. */
      groupId: string
      /** As the user reads it: "64 dashed lines". */
      label: string
      paths: readonly number[]
      texts: readonly number[]
      ordinals: readonly number[]
      opCount: number
      mode: 'hide'
      /** Its eye is open: the group shows again and its row stays, to be hidden with one click. */
      off?: boolean
      /** The rule that made it or took it in: their rows are one. */
      ruleId?: string
    }

export type HiddenEntryKind = HiddenEntry['kind']

/** An entry's identity in the set: one per markup, condition, category value, place or group. */
export function hiddenEntryKey(entry: HiddenEntry): string {
  switch (entry.kind) {
    case 'markup':
      return `markup:${entry.markupId}`
    case 'condition':
      return `condition:${entry.conditionId}`
    case 'category':
      return `category:${entry.setId}:${entry.value ?? ''}`
    case 'place':
      return `place:${entry.placeId}`
    case 'drawing':
      return `drawing:${entry.pageId}:${entry.groupId}`
  }
}

/** The commands that add to the set (Reset empties it). */
export type HideIsolateCommand =
  | 'hide-element'
  | 'isolate-element'
  | 'hide-condition'
  | 'isolate-condition'

/** The four commands in menu order. */
export const HIDE_ISOLATE_COMMANDS: readonly HideIsolateCommand[] = [
  'hide-element',
  'isolate-element',
  'hide-condition',
  'isolate-condition',
]

/** A tab's hidden set. Treat as immutable: every change returns a new state. */
export interface HideIsolateState {
  /** In the order added; one per `hiddenEntryKey`. */
  entries: readonly HiddenEntry[]
  /**
   * The last isolate while its dimmed entries remain (HI10): the same command on the same targets
   * turns them hidden. Null after Reset, after that second press, or once none of them is dimmed.
   */
  isolate: {
    command: 'isolate-element' | 'isolate-condition'
    /** The isolated targets, sorted (markup ids, or condition ids). */
    kept: readonly string[]
    /** The entries it added or dimmed (`hiddenEntryKey`). */
    keys: readonly string[]
  } | null
  /** Presets applied to sheets; absent: none. Each page's items are entries as ever. */
  rules?: readonly HiddenDrawingRule[]
}

/** A preset applied to sheets: each sheet works out its own items, in the background. */
export interface HiddenDrawingRule {
  id: string
  preset: DrawingPreset
  /** As its row reads: "Hide dimensions". */
  label: string
  /** The sheets, or every sheet of the tab, those added later too. */
  pages: 'all' | readonly string[]
  /** The sheets answered, those with nothing to hide too. */
  done: readonly string[]
  /** Its eye is open: its entries show, and no more sheets are read. */
  off?: boolean
}

export const EMPTY_HIDE_ISOLATE: HideIsolateState = Object.freeze({
  entries: Object.freeze([]) as readonly HiddenEntry[],
  isolate: null,
})

/** Whether the set holds no entry (the bottom bar's button and the frame are off). */
export const hideIsolateEmpty = (state: HideIsolateState): boolean => state.entries.length === 0

/** Transient inputs of the rule, beside the set (the stage 2 packages' hooks). */
export interface HideIsolateInputs {
  /** Reveal Hidden: hidden and dimmed markups resolve `revealed` (drawn, pickable). */
  reveal?: boolean
  /**
   * Focus while active: the condition whose tool runs; the other conditions' takeoff objects that
   * resolve shown are dimmed (reason `focus`). Not an entry: not counted, not reset.
   */
  focusConditionId?: string | null
  /**
   * Every value a takeoff object has in category set `setId` (as the sidebar counts it), as the set
   * names it, the largest share first; a part without a value is null. Empty: the set does not
   * apply to it (TK28), so neither a value's entry nor (No value)'s reaches it.
   */
  markupValuesOf?(markup: PdfMarkup, setId: string): readonly (string | null)[]
  /** Whether `markup` lies inside a place entry; default: its bounds' centre in the ring. */
  insidePlace?(entry: HiddenEntry & { kind: 'place' }, markup: PdfMarkup): boolean
}

/**
 * What a markup is: `shown`, `dimmed` (grey, not pickable), `hidden` (not drawn) or `revealed`
 * (hidden or dimmed while Reveal Hidden is on: drawn tinted and pickable).
 */
export type MarkupVisibility = 'shown' | 'dimmed' | 'hidden' | 'revealed'

/** Why a markup is not shown: the entry that decided it, or Focus while active. */
export type HideReason = HiddenEntry | { kind: 'focus'; conditionId: string }

export interface ResolvedMarkup {
  visibility: MarkupVisibility
  /** The mode that applies (also under Reveal Hidden); null when shown. */
  mode: HideMode | null
  reason: HideReason | null
}

const SHOWN: ResolvedMarkup = Object.freeze({ visibility: 'shown', mode: null, reason: null })

/** The condition of a takeoff object (its type id), or null for every other markup (HI11). */
export function markupConditionId(markup: PdfMarkup): string | null {
  return isTakeoffKind(markup.kind) && 'typeId' in markup && typeof markup.typeId === 'string'
    ? markup.typeId
    : null
}

/** Whether `point` lies inside `ring` (even-odd). */
function inRing(point: Point2, ring: readonly Point2[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a.y > point.y !== b.y > point.y) {
      const x = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
      if (point.x < x) inside = !inside
    }
  }
  return inside
}

/**
 * The default of `HideIsolateInputs.insidePlace`: on the place's page, its bounds' centre inside
 * (even-odd over `loops`, else `ring`); a zone's place always holds the zone itself.
 */
export function markupInsidePlace(
  entry: HiddenEntry & { kind: 'place' },
  markup: PdfMarkup,
): boolean {
  if (markup.pageId !== entry.pageId) return false
  if (entry.source.kind === 'zone' && entry.source.zoneId === markup.id) return true
  const box = markupBounds(markup)
  const centre = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
  let inside = false
  for (const ring of entry.loops ?? [entry.ring]) if (inRing(centre, ring)) inside = !inside
  return inside
}

type CategoryEntry = HiddenEntry & { kind: 'category' }

/** The set's entries indexed for the rule. */
interface HideIsolateIndex {
  markups: ReadonlyMap<string, HiddenEntry>
  conditions: ReadonlyMap<string, HiddenEntry>
  categories: readonly CategoryEntry[]
  /** The category entries by set, then by value. */
  categorySets: ReadonlyMap<string, ReadonlyMap<string | null, CategoryEntry>>
  places: readonly (HiddenEntry & { kind: 'place' })[]
}

const indexCache = new WeakMap<HideIsolateState, HideIsolateIndex>()

function indexOf(state: HideIsolateState): HideIsolateIndex {
  const cached = indexCache.get(state)
  if (cached) return cached
  const markups = new Map<string, HiddenEntry>()
  const conditions = new Map<string, HiddenEntry>()
  const categories: CategoryEntry[] = []
  const categorySets = new Map<string, Map<string | null, CategoryEntry>>()
  const places: (HiddenEntry & { kind: 'place' })[] = []
  for (const entry of state.entries) {
    if (entry.kind === 'markup') markups.set(entry.markupId, entry)
    else if (entry.kind === 'condition') conditions.set(entry.conditionId, entry)
    else if (entry.kind === 'place') places.push(entry)
    else if (entry.kind === 'category') {
      categories.push(entry)
      let values = categorySets.get(entry.setId)
      if (!values) categorySets.set(entry.setId, (values = new Map()))
      values.set(entry.value, entry)
    }
  }
  const index = { markups, conditions, categories, categorySets, places }
  indexCache.set(state, index)
  return index
}

/**
 * Whether `zone` gives value `entry.value` of the entry's field (F12: its `zoneFields`). A zone has
 * no value to read: what it gives is its value, and (No value) never names one.
 */
const zoneHasValue = (zone: PdfZoneMarkup, entry: CategoryEntry) => {
  const own = zoneChoiceIn(zone, entry.setId)
  return own !== undefined && entry.value !== null && categoryKey(entry.value) === categoryKey(own)
}

/**
 * What one set's category entries (`entries`, by value) do to an object with `values` in that set:
 * nothing while a value has no entry, else the weakest of them (hide only if all hide, else dim).
 * So an object spanning values is hidden only with all of them, and an isolated value keeps it.
 */
function categoryEntryOn(
  entries: ReadonlyMap<string | null, CategoryEntry>,
  values: readonly (string | null)[],
): CategoryEntry | undefined {
  let weakest: CategoryEntry | undefined
  for (const value of values) {
    const entry = entries.get(value)
    if (!entry) return undefined
    if (!weakest || (weakest.mode === 'hide' && entry.mode === 'dim')) weakest = entry
  }
  return weakest
}

/** The stronger of two: hide wins over dim. */
const stronger = (a: HideMode | null, b: HideMode): HideMode => (a === 'hide' ? 'hide' : b)

/**
 * The rule for one markup: the strongest entry that names it (hide over dim, the first found of
 * equal ones; a set's category entries count as one, `categoryEntryOn`), then Focus while active,
 * then Reveal Hidden.
 */
export function resolveMarkup(
  state: HideIsolateState,
  markup: PdfMarkup,
  inputs: HideIsolateInputs = {},
): ResolvedMarkup {
  const conditionId = markupConditionId(markup)
  const focus = inputs.focusConditionId ?? null
  if (!state.entries.length && (!focus || !conditionId || conditionId === focus)) return SHOWN
  const best: { mode: HideMode | null; reason: HideReason | null } = { mode: null, reason: null }
  const consider = (entry: HiddenEntry | undefined) => {
    if (!entry || best.mode === 'hide') return
    if (best.mode === null || entry.mode === 'hide') {
      best.mode = stronger(best.mode, entry.mode)
      best.reason = entry
    }
  }
  if (state.entries.length) {
    const index = indexOf(state)
    consider(index.markups.get(markup.id))
    if (conditionId) consider(index.conditions.get(conditionId))
    if (conditionId && inputs.markupValuesOf)
      for (const [setId, entries] of index.categorySets)
        consider(categoryEntryOn(entries, inputs.markupValuesOf(markup, setId)))
    if (isZoneMarkup(markup))
      for (const entry of index.categories) if (zoneHasValue(markup, entry)) consider(entry)
    const inside = inputs.insidePlace ?? markupInsidePlace
    for (const entry of index.places) if (!inside(entry, markup)) consider(entry)
  }
  if (best.mode === null && focus && conditionId && conditionId !== focus) {
    best.mode = 'dim'
    best.reason = { kind: 'focus', conditionId: focus }
  }
  const { mode, reason } = best
  if (mode === null) return SHOWN
  return {
    visibility: inputs.reveal ? 'revealed' : mode === 'hide' ? 'hidden' : 'dimmed',
    mode,
    reason,
  }
}

/** A tab's markups as the page view reads them: what is not drawn, what is dimmed, and why. */
export interface HideIsolateView {
  /** Not drawn, picked or snapped to; they leave the selection. */
  hiddenIds: ReadonlySet<string>
  /** Drawn grey at about 20 %, not picked, snapped to or caught by a window. */
  dimmedIds: ReadonlySet<string>
  /** Hidden or dimmed but drawn and pickable under Reveal Hidden. */
  revealedIds: ReadonlySet<string>
  /** Hidden and dimmed together: what snapping leaves out (`PdfSnapContent.concealedIds`). */
  concealedIds: ReadonlySet<string>
  /** Why each markup above is not shown. */
  reasons: ReadonlyMap<string, HideReason>
}

const NO_IDS: ReadonlySet<string> = new Set()
export const EMPTY_HIDE_ISOLATE_VIEW: HideIsolateView = Object.freeze({
  hiddenIds: NO_IDS,
  dimmedIds: NO_IDS,
  revealedIds: NO_IDS,
  concealedIds: NO_IDS,
  reasons: new Map(),
})

const viewCache = new WeakMap<
  HideIsolateState,
  WeakMap<readonly PdfMarkup[], Map<string, HideIsolateView>>
>()

/**
 * The rule over a tab's markups, cached per state, markup list and the inputs' `reveal` and
 * `focusConditionId` (pass `inputsKey` when `markupValuesOf` or `insidePlace` read something
 * that changes on its own). The same object comes back while none of them changes.
 */
export function hideIsolateView(
  state: HideIsolateState,
  markups: readonly PdfMarkup[],
  inputs: HideIsolateInputs = {},
  inputsKey = '',
): HideIsolateView {
  if (!state.entries.length && !inputs.focusConditionId) return EMPTY_HIDE_ISOLATE_VIEW
  const key = `${inputs.reveal ? 'reveal' : ''}\u0000${inputs.focusConditionId ?? ''}\u0000${inputsKey}`
  let byMarkups = viewCache.get(state)
  if (!byMarkups) {
    byMarkups = new WeakMap()
    viewCache.set(state, byMarkups)
  }
  let byKey = byMarkups.get(markups)
  if (!byKey) {
    byKey = new Map()
    byMarkups.set(markups, byKey)
  }
  const cached = byKey.get(key)
  if (cached) return cached
  const hiddenIds = new Set<string>()
  const dimmedIds = new Set<string>()
  const revealedIds = new Set<string>()
  const reasons = new Map<string, HideReason>()
  for (const markup of markups) {
    const resolved = resolveMarkup(state, markup, inputs)
    if (resolved.visibility === 'shown') continue
    if (resolved.visibility === 'hidden') hiddenIds.add(markup.id)
    else if (resolved.visibility === 'dimmed') dimmedIds.add(markup.id)
    else revealedIds.add(markup.id)
    if (resolved.reason) reasons.set(markup.id, resolved.reason)
  }
  const view: HideIsolateView =
    hiddenIds.size || dimmedIds.size || revealedIds.size
      ? {
          hiddenIds,
          dimmedIds,
          revealedIds,
          concealedIds: new Set([...hiddenIds, ...dimmedIds]),
          reasons,
        }
      : EMPTY_HIDE_ISOLATE_VIEW
  byKey.set(key, view)
  return view
}

// ── Changing the set ─────────────────────────────────────────────────────────────────────────

/** The set with `entries` added: an entry already there takes the stronger mode (commands add up). */
export function addHiddenEntries(
  state: HideIsolateState,
  entries: readonly HiddenEntry[],
): HideIsolateState {
  if (!entries.length) return state
  const next = new Map(state.entries.map((entry) => [hiddenEntryKey(entry), entry]))
  let changed = false
  for (const entry of entries) {
    const key = hiddenEntryKey(entry)
    const old = next.get(key)
    if (old && (old.mode === 'hide' || old.mode === entry.mode)) continue
    next.set(key, old ? { ...old, mode: entry.mode } : entry)
    changed = true
  }
  return changed ? withEntries(state, [...next.values()]) : state
}

/** The set with its entries replaced; the isolate is kept while one of its entries is dimmed. */
function withEntries(state: HideIsolateState, entries: readonly HiddenEntry[]): HideIsolateState {
  if (!entries.length) return EMPTY_HIDE_ISOLATE
  const isolate = state.isolate
  const dimmed = new Set(
    entries.filter((entry) => entry.mode === 'dim').map((entry) => hiddenEntryKey(entry)),
  )
  return {
    ...state,
    entries,
    isolate: isolate && isolate.keys.some((key) => dimmed.has(key)) ? isolate : null,
  }
}

/** Whether the set hides or dims anything now: a drawing entry with its eye open does neither. */
export const hideIsolateHiding = (state: HideIsolateState): boolean =>
  state.entries.some((entry) => entry.kind !== 'drawing' || !entry.off)

/** The eye of drawing entry `key`: `off`, the group shows and its row stays. */
export function setDrawingEntryOff(
  state: HideIsolateState,
  key: string,
  off: boolean,
): HideIsolateState {
  const entries = state.entries.map((entry) =>
    entry.kind === 'drawing' && hiddenEntryKey(entry) === key && !entry.off !== !off
      ? { ...entry, off }
      : entry,
  )
  return entries.some((entry, i) => entry !== state.entries[i])
    ? withEntries(state, entries)
    : state
}

/** The set without the entries of `keys` (the Show entries; `HI-2`'s unhide). */
export function removeHiddenEntries(
  state: HideIsolateState,
  keys: Iterable<string>,
): HideIsolateState {
  const gone = new Set(keys)
  const entries = state.entries.filter((entry) => !gone.has(hiddenEntryKey(entry)))
  return entries.length === state.entries.length ? state : withEntries(state, entries)
}

/**
 * The bottom bar's Dim/Hide switch: entry `key` (or every entry, with null) set to `mode`. Drawing
 * entries stay hidden (HS6).
 */
export function setHiddenEntryMode(
  state: HideIsolateState,
  key: string | null,
  mode: HideMode,
): HideIsolateState {
  let changed = false
  const entries = state.entries.map((entry) => {
    if (entry.kind === 'drawing') return entry
    if ((key !== null && hiddenEntryKey(entry) !== key) || entry.mode === mode) return entry
    changed = true
    return { ...entry, mode }
  })
  return changed ? withEntries(state, entries) : state
}

/**
 * The mode every entry has (the bottom bar's switch for all), `mixed`, or null when no entry has a
 * choice: drawing entries have none (HS6).
 */
export function hideIsolateEntriesMode(state: HideIsolateState): HideMode | 'mixed' | null {
  const entries = state.entries.filter((entry) => entry.kind !== 'drawing')
  const first = entries[0]?.mode ?? null
  return entries.some((entry) => entry.mode !== first) ? 'mixed' : first
}

/** The Takeoff panel's switch and Hide selected (HI5): conditions `ids` hidden. */
export const hideConditions = (
  state: HideIsolateState,
  ids: Iterable<string>,
  mode: HideMode = 'hide',
): HideIsolateState =>
  addHiddenEntries(
    state,
    [...ids].map((conditionId) => ({ kind: 'condition', conditionId, mode })),
  )

/** The Takeoff panel's switch and Show selected (HI5), a Show entry: conditions `ids` shown. */
export const showConditions = (state: HideIsolateState, ids: Iterable<string>): HideIsolateState =>
  removeHiddenEntries(
    state,
    [...ids].map((conditionId) => hiddenEntryKey({ kind: 'condition', conditionId, mode: 'hide' })),
  )

/** What a three-state eye asks of what it stands for. */
export type EyeState = 'shown' | 'dimmed' | 'hidden'

/** A condition's eye, a folder's over its conditions, the menu's: conditions `ids` set to `state`. */
export function setConditionsEye(
  state: HideIsolateState,
  ids: readonly string[],
  eye: EyeState,
): HideIsolateState {
  if (eye === 'shown') return showConditions(state, ids)
  // Nothing goes from hidden to dimmed by adding, so what is there goes first.
  return eye === 'dimmed'
    ? hideConditions(showConditions(state, ids), ids, 'dim')
    : hideConditions(state, ids)
}

/** The Takeoff panel's Show all: every condition entry removed (markup entries stay). */
export const showAllConditions = (state: HideIsolateState): HideIsolateState =>
  removeHiddenEntries(
    state,
    state.entries.filter((entry) => entry.kind === 'condition').map(hiddenEntryKey),
  )

/**
 * Hide category (wired by `SG-16`): the takeoff objects with value `value` in set `setId` (null:
 * (No value)) hidden, unless another of their values has no entry (`categoryEntryOn`), and the
 * set's zones of that name.
 */
export const hideCategory = (
  state: HideIsolateState,
  setId: string,
  value: string | null,
  mode: HideMode = 'hide',
): HideIsolateState => addHiddenEntries(state, [{ kind: 'category', setId, value, mode }])

/**
 * Isolate category: the takeoff objects and zones of every other value of set `setId` (`values`,
 * (No value) as null) dimmed; text, clouds and stamps stay shown (HI11). It replaces the set's
 * category entries, those of hidden values too, so `value` shows whatever came before; the entries
 * of other sets and of other kinds stay.
 */
export function isolateCategory(
  state: HideIsolateState,
  setId: string,
  value: string | null,
  values: readonly (string | null)[],
): HideIsolateState {
  const kept = state.entries.filter((entry) => entry.kind !== 'category' || entry.setId !== setId)
  const others = values
    .filter((other) => other !== value)
    .map((other): HiddenEntry => ({ kind: 'category', setId, value: other, mode: 'dim' }))
  if (kept.length === state.entries.length && !others.length) return state
  return withEntries(state, [...kept, ...others])
}

/** A Categories eye, a Show entry: values `values` of set `setId` (null: (No value)) shown. */
export const showCategories = (
  state: HideIsolateState,
  setId: string,
  values: readonly (string | null)[],
): HideIsolateState =>
  removeHiddenEntries(
    state,
    values.map((value) => hiddenEntryKey({ kind: 'category', setId, value, mode: 'hide' })),
  )

/** A Categories eye: values `values` of set `setId` set to `eye`. */
export function setCategoriesEye(
  state: HideIsolateState,
  setId: string,
  values: readonly (string | null)[],
  eye: EyeState,
): HideIsolateState {
  const shown = showCategories(state, setId, values)
  if (eye === 'shown') return shown
  const entries = values.map(
    (value): HiddenEntry => ({
      kind: 'category',
      setId,
      value,
      mode: eye === 'dimmed' ? 'dim' : 'hide',
    }),
  )
  return addHiddenEntries(shown, entries)
}

/**
 * A Zones section eye: markups `ids` set to `eye`, one `markup` entry each, so a value's takeoff
 * objects are left alone and a zone drawn later starts shown.
 */
export function setMarkupsEye(
  state: HideIsolateState,
  ids: readonly string[],
  eye: EyeState,
): HideIsolateState {
  const shown = removeHiddenEntries(
    state,
    ids.map((markupId) => hiddenEntryKey({ kind: 'markup', markupId, mode: 'hide' })),
  )
  if (eye === 'shown') return shown
  const mode = eye === 'dimmed' ? 'dim' : 'hide'
  return addHiddenEntries(
    shown,
    ids.map((markupId): HiddenEntry => ({ kind: 'markup', markupId, mode })),
  )
}

/** The mode of markup `id`'s own entry in the set, or null when no markup entry names it. */
export function markupEntryMode(state: HideIsolateState, id: string): HideMode | null {
  return state.entries.length ? (indexOf(state).markups.get(id)?.mode ?? null) : null
}

/** The mode of value `value` of set `setId` in the set (a Categories eye), or null when shown. */
export function categoryMode(
  state: HideIsolateState,
  setId: string,
  value: string | null,
): HideMode | null {
  if (!state.entries.length) return null
  const key = hiddenEntryKey({ kind: 'category', setId, value, mode: 'hide' })
  return state.entries.find((entry) => hiddenEntryKey(entry) === key)?.mode ?? null
}

/** The mode of condition `id` in the set, or null when no condition entry names it. */
export function conditionMode(state: HideIsolateState, id: string): HideMode | null {
  return state.entries.length ? (indexOf(state).conditions.get(id)?.mode ?? null) : null
}

/** The condition entries in the order added: the panel's eyes, the bottom bar's Show entries. */
export function hiddenConditions(
  state: HideIsolateState,
): readonly { conditionId: string; mode: HideMode }[] {
  return state.entries.flatMap((entry) =>
    entry.kind === 'condition' ? [{ conditionId: entry.conditionId, mode: entry.mode }] : [],
  )
}

// ── The commands ─────────────────────────────────────────────────────────────────────────────

/** What a command reads besides the set. */
export interface HideIsolateCommandContext {
  /** The tab's markups (its document's). */
  markups: readonly PdfMarkup[]
  /** The conditions Isolate condition may dim (the app passes those with objects). */
  conditionIds: readonly string[]
  /** The tab's selected markup ids. */
  selection: readonly string[]
  /** The rule's transient inputs, as the tab draws (Isolate element dims what is shown). */
  inputs?: HideIsolateInputs
  /**
   * Markups of the set the tab does not hold (a project's sheets not loaded) that no entry names:
   * Isolate element dims them too, so they come in dimmed. Absent: none.
   */
  elsewhere?: readonly string[]
}

export const HIDE_ISOLATE_NO_SELECTION = 'Select markups first'
export const HIDE_ISOLATE_NO_TAKEOFF = 'Select takeoff objects first'
export const HIDE_ISOLATE_NOTHING = 'Nothing is hidden or dimmed'

/** The selection's markups and their conditions (takeoff objects only). */
export function hideIsolateTargets(
  markups: readonly PdfMarkup[],
  selection: readonly string[],
): { markupIds: string[]; conditionIds: string[] } {
  const wanted = new Set(selection)
  const markupIds: string[] = []
  const conditionIds = new Set<string>()
  for (const markup of markups) {
    if (!wanted.has(markup.id)) continue
    markupIds.push(markup.id)
    const condition = markupConditionId(markup)
    if (condition) conditionIds.add(condition)
  }
  return { markupIds, conditionIds: [...conditionIds] }
}

/** Why `command` cannot run on the selection now, or null. */
export function hideIsolateBlock(
  command: HideIsolateCommand,
  targets: { markupIds: readonly string[]; conditionIds: readonly string[] },
): string | null {
  if (command === 'hide-element' || command === 'isolate-element')
    return targets.markupIds.length ? null : HIDE_ISOLATE_NO_SELECTION
  return targets.conditionIds.length ? null : HIDE_ISOLATE_NO_TAKEOFF
}

const sortedKey = (ids: readonly string[]) => [...ids].sort().join('\u0000')

/**
 * Whether `command` (an isolate) would turn its dimmed entries hidden now (HI10): its isolate is
 * on for the same targets. The menus then read "Isolate element (hide the rest)".
 */
export function isolateHardens(
  state: HideIsolateState,
  command: HideIsolateCommand,
  targets: { markupIds: readonly string[]; conditionIds: readonly string[] },
): boolean {
  const isolate = state.isolate
  if (!isolate || isolate.command !== command) return false
  const kept = command === 'isolate-element' ? targets.markupIds : targets.conditionIds
  return sortedKey(kept) === sortedKey(isolate.kept)
}

/** What a command did: the next set, the selection left and a status message. */
export interface HideIsolateResult {
  state: HideIsolateState
  selection: string[]
  message: string
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Runs `command` on the selection; null when it has nothing to act on (`hideIsolateBlock`).
 *
 * - Hide element: the selected markups hidden.
 * - Isolate element: every other markup shown now dimmed; the selection stays.
 * - Hide condition: the selected takeoff objects' conditions hidden.
 * - Isolate condition: every other condition dimmed (text, clouds and stamps stay shown, HI11).
 *
 * An isolate pressed again on the same targets while on turns what it dimmed hidden (HI10).
 * Markups the next set hides leave the selection.
 */
export function applyHideIsolate(
  state: HideIsolateState,
  command: HideIsolateCommand,
  context: HideIsolateCommandContext,
): HideIsolateResult | null {
  const targets = hideIsolateTargets(context.markups, context.selection)
  if (hideIsolateBlock(command, targets)) return null
  let next: HideIsolateState
  let message: string
  if (
    (command === 'isolate-element' || command === 'isolate-condition') &&
    isolateHardens(state, command, targets) &&
    state.isolate
  ) {
    const keys = new Set(state.isolate.keys)
    const entries = state.entries.map((entry) =>
      keys.has(hiddenEntryKey(entry)) && entry.mode === 'dim'
        ? { ...entry, mode: 'hide' as const }
        : entry,
    )
    next = { entries, isolate: null }
    message =
      command === 'isolate-element'
        ? 'The other markups are hidden'
        : 'The other conditions are hidden'
  } else if (command === 'hide-element') {
    next = addHiddenEntries(
      state,
      targets.markupIds.map((markupId) => ({ kind: 'markup', markupId, mode: 'hide' })),
    )
    message = `${counted(targets.markupIds.length, 'markup', 'markups')} hidden`
  } else if (command === 'hide-condition') {
    next = hideConditions(state, targets.conditionIds)
    message = `${counted(targets.conditionIds.length, 'condition', 'conditions')} hidden`
  } else if (command === 'isolate-element') {
    // What is shown by the set itself: Focus while active and Reveal Hidden aside.
    const shownInputs = { ...context.inputs, focusConditionId: null, reveal: false }
    const kept = new Set(targets.markupIds)
    const entries: HiddenEntry[] = context.markups.flatMap((markup): HiddenEntry[] =>
      kept.has(markup.id) || resolveMarkup(state, markup, shownInputs).visibility !== 'shown'
        ? []
        : [{ kind: 'markup', markupId: markup.id, mode: 'dim' }],
    )
    for (const markupId of context.elsewhere ?? [])
      if (!kept.has(markupId)) entries.push({ kind: 'markup', markupId, mode: 'dim' })
    next = addHiddenEntries(state, entries)
    if (entries.length)
      next = {
        ...next,
        isolate: {
          command,
          kept: [...targets.markupIds].sort(),
          keys: entries.map(hiddenEntryKey),
        },
      }
    message = `${counted(entries.length, 'other markup', 'other markups')} dimmed`
  } else {
    const kept = new Set(targets.conditionIds)
    const entries: HiddenEntry[] = context.conditionIds.flatMap((conditionId): HiddenEntry[] =>
      kept.has(conditionId) || conditionMode(state, conditionId)
        ? []
        : [{ kind: 'condition', conditionId, mode: 'dim' }],
    )
    next = addHiddenEntries(state, entries)
    if (entries.length)
      next = {
        ...next,
        isolate: {
          command,
          kept: [...targets.conditionIds].sort(),
          keys: entries.map(hiddenEntryKey),
        },
      }
    message = `${counted(entries.length, 'other condition', 'other conditions')} dimmed`
  }
  const view = hideIsolateView(next, context.markups, { ...context.inputs, reveal: false })
  return {
    state: next,
    selection: context.selection.filter((id) => !view.hiddenIds.has(id)),
    message,
  }
}

// ── Counts and texts ─────────────────────────────────────────────────────────────────────────

/** What the bottom bar and the panels show of a tab's set. */
export interface HideIsolateSummary {
  /** Markups hidden or dimmed by the set (Focus while active and Reveal Hidden aside). */
  count: number
  /** Markup entries (markups hidden or dimmed one by one): "n hidden markups". */
  markupEntries: number
  /** Condition entries, in the order added. */
  conditions: readonly { conditionId: string; mode: HideMode }[]
}

/** The set's counts over the tab's markups (the entries alone: no Focus, no Reveal Hidden). */
export function hideIsolateSummary(
  state: HideIsolateState,
  markups: readonly PdfMarkup[],
  inputs: Pick<HideIsolateInputs, 'markupValuesOf' | 'insidePlace'> = {},
): HideIsolateSummary {
  if (!state.entries.length) return { count: 0, markupEntries: 0, conditions: [] }
  const view = hideIsolateView(state, markups, inputs)
  return {
    count: view.hiddenIds.size + view.dimmedIds.size,
    markupEntries: state.entries.filter((entry) => entry.kind === 'markup').length,
    conditions: hiddenConditions(state),
  }
}

export {
  HIDE_ISOLATE_LABEL,
  hiddenCountText,
  hideIsolateButtonText,
} from '../../ui/hide-isolate-text'

/** The menu's line for markups hidden one by one: "1 hidden markup", "3 hidden markups"; null for none. */
export const hiddenMarkupsText = (count: number) =>
  count > 0 ? `${count} hidden ${count === 1 ? 'markup' : 'markups'}` : null

/** The Takeoff panel's header and the Summary (HI7): "3 conditions hidden"; null for none. */
export const conditionsHiddenText = (count: number) =>
  count > 0 ? `${count} ${count === 1 ? 'condition' : 'conditions'} hidden` : null

/** A Show entry's accessible name: "Show Slab edge". */
export const showConditionLabel = (name: string) => `Show ${name}`

/** The command that makes entries of a kind dimmed, for the tooltip. */
const DIMMED_BY: Record<HiddenEntryKind | 'focus', string> = {
  markup: 'Isolate element',
  condition: 'Isolate condition',
  category: 'Isolate category',
  place: 'Isolate zone',
  drawing: 'Isolate element',
  focus: 'Focus',
}

/** The hover tooltip of a dimmed markup (HI9): "Dimmed by Isolate condition · RH to reveal". */
export function dimmedTooltip(reason: HideReason | null | undefined): string {
  const by = !reason
    ? 'Isolate'
    : reason.kind === 'place' && reason.source.kind === 'window'
      ? 'Isolate window'
      : DIMMED_BY[reason.kind]
  return `Dimmed by ${by} · RH to reveal`
}

/** The menus' labels; an isolate that would harden reads "(hide the rest)" (HI10). */
export const HIDE_ISOLATE_COMMAND_LABELS: Record<HideIsolateCommand, string> = {
  'hide-element': 'Hide element',
  'isolate-element': 'Isolate element',
  'hide-condition': 'Hide condition',
  'isolate-condition': 'Isolate condition',
}

export const hideIsolateCommandLabel = (command: HideIsolateCommand, hardens: boolean) =>
  `${HIDE_ISOLATE_COMMAND_LABELS[command]}${hardens ? ' (hide the rest)' : ''}`
