/**
 * Reveal Hidden and new objects of a hidden condition, over the tab's hidden set of
 * `hide-isolate.ts`. Pure; session only, like the set.
 *
 * - **Reveal Hidden** (`RH`, the lightbulb) is a flag per tab passed to `hideIsolateView` as
 *   `reveal`: hidden and dimmed markups resolve `revealed` (drawn and pickable). Hidden ones draw
 *   tinted, dimmed ones at full opacity with a dashed outline (`revealedLooks`).
 * - **Shown anyway:** a markup created in this tab while a condition entry hides or dims it stays
 *   shown in the new-item colour (`withShownAnyway`) until the tab closes or the page reloads; the
 *   bottom bar's notice offers "Show all <name>". Only condition and category entries make an
 *   exception (the builder's "new item of a hidden category"): the markup's own entry, a place and
 *   Focus apply as usual.
 * - **Show** (the context menu while Reveal Hidden is on; an Issue or a Summary row of a hidden
 *   object): every entry that hides or dims the markups is removed (`showMarkupsEntries`), so a
 *   markup hidden through its condition shows its whole condition again, and one hidden through a
 *   category all its values in that set.
 */
import type { RevealedLook } from '../markups/render/revealed-drawing'
import type { PdfMarkup } from '../model/markup'
import {
  EMPTY_HIDE_ISOLATE_VIEW,
  type HiddenEntry,
  type HideIsolateInputs,
  type HideIsolateState,
  type HideIsolateView,
  type HideMode,
  type HideReason,
  hiddenEntryKey,
  markupConditionId,
  removeHiddenEntries,
  resolveMarkup,
} from './hide-isolate'

export type { RevealedLook }

/** A tab's Reveal Hidden flag and the markups it shows anyway (created this session). */
export interface RevealHiddenTab {
  on: boolean
  /** Markups created in this tab while a condition entry hid or dimmed them. */
  newIds: ReadonlySet<string>
}

const NO_IDS: ReadonlySet<string> = new Set()

export const EMPTY_REVEAL_HIDDEN: RevealHiddenTab = Object.freeze({ on: false, newIds: NO_IDS })

/** Whether `reason` lets a new markup stay shown: a condition or category entry, not its own. */
const exempting = (reason: HideReason | null | undefined): boolean =>
  reason?.kind === 'condition' || reason?.kind === 'category'

/** The entries alone: Reveal Hidden off, no Focus. */
const entriesOnly = (inputs: HideIsolateInputs): HideIsolateInputs => ({
  ...inputs,
  reveal: false,
  focusConditionId: null,
})

/**
 * Of markups just created in a tab, those its set would hide or dim through a condition (or
 * category) entry: they stay shown anyway in the new-item colour.
 */
export function newHiddenIds(
  state: HideIsolateState,
  created: readonly PdfMarkup[],
  inputs: HideIsolateInputs = {},
): string[] {
  if (!state.entries.length) return []
  const plain = entriesOnly(inputs)
  return created.flatMap((markup) =>
    exempting(resolveMarkup(state, markup, plain).reason) ? [markup.id] : [],
  )
}

/**
 * `newIds` without the markups that are gone or that no condition entry hides or dims any more (a
 * condition shown again, then hidden again, hides its objects as usual). The same set comes back
 * when nothing drops out.
 */
export function keptNewIds(
  state: HideIsolateState,
  markups: readonly PdfMarkup[],
  newIds: ReadonlySet<string>,
  inputs: HideIsolateInputs = {},
): ReadonlySet<string> {
  if (!newIds.size) return newIds
  if (!state.entries.length) return NO_IDS
  const plain = entriesOnly(inputs)
  const kept = new Set<string>()
  for (const markup of markups)
    if (newIds.has(markup.id) && exempting(resolveMarkup(state, markup, plain).reason))
      kept.add(markup.id)
  return kept.size === newIds.size ? newIds : kept
}

const shownAnywayCache = new WeakMap<
  HideIsolateView,
  WeakMap<ReadonlySet<string>, HideIsolateView>
>()

/**
 * `view` with the markups of `newIds` that a condition entry hides or dims moved to `revealedIds`
 * (drawn, pickable, snapped to). Cached per view and set: the same object while neither changes.
 */
export function withShownAnyway(
  view: HideIsolateView,
  newIds: ReadonlySet<string>,
): HideIsolateView {
  if (!newIds.size || view === EMPTY_HIDE_ISOLATE_VIEW) return view
  let byIds = shownAnywayCache.get(view)
  const cached = byIds?.get(newIds)
  if (cached) return cached
  const moved = [...newIds].filter(
    (id) => (view.hiddenIds.has(id) || view.dimmedIds.has(id)) && exempting(view.reasons.get(id)),
  )
  let next = view
  if (moved.length) {
    const gone = new Set(moved)
    const hiddenIds = new Set([...view.hiddenIds].filter((id) => !gone.has(id)))
    const dimmedIds = new Set([...view.dimmedIds].filter((id) => !gone.has(id)))
    next = {
      hiddenIds,
      dimmedIds,
      revealedIds: new Set([...view.revealedIds, ...moved]),
      concealedIds: new Set([...hiddenIds, ...dimmedIds]),
      reasons: view.reasons,
    }
  }
  if (!byIds) {
    byIds = new WeakMap()
    shownAnywayCache.set(view, byIds)
  }
  byIds.set(newIds, next)
  return next
}

/** The mode a reason applies: an entry's own, or dim for Focus. */
const reasonMode = (reason: HideReason | undefined): HideMode =>
  !reason || reason.kind === 'focus' ? 'dim' : reason.mode

const looksCache = new WeakMap<
  HideIsolateView,
  WeakMap<ReadonlySet<string>, ReadonlyMap<string, RevealedLook> | null>
>()

/**
 * How each revealed markup draws (`HideIsolateView.revealedIds`): `new` (shown anyway, the new-item
 * colour), `hidden` (tinted) or `dimmed` (full opacity, dashed outline). Null when none.
 */
export function revealedLooks(
  view: HideIsolateView,
  newIds: ReadonlySet<string> = NO_IDS,
): ReadonlyMap<string, RevealedLook> | null {
  if (!view.revealedIds.size) return null
  let byIds = looksCache.get(view)
  if (byIds?.has(newIds)) return byIds.get(newIds) ?? null
  const looks = new Map<string, RevealedLook>()
  for (const id of view.revealedIds)
    looks.set(
      id,
      newIds.has(id) ? 'new' : reasonMode(view.reasons.get(id)) === 'hide' ? 'hidden' : 'dimmed',
    )
  if (!byIds) {
    byIds = new WeakMap()
    looksCache.set(view, byIds)
  }
  byIds.set(newIds, looks)
  return looks
}

/**
 * The keys of every entry that hides or dims one of `markups` (not only the strongest: removing
 * them all shows the markup). A takeoff object's category entries go together: each of its values
 * in the set has one, and which of them is the reason says nothing. Focus is not an entry and stays.
 */
export function entriesHiding(
  state: HideIsolateState,
  markups: readonly PdfMarkup[],
  inputs: HideIsolateInputs = {},
): string[] {
  if (!state.entries.length) return []
  const plain = entriesOnly(inputs)
  const keys = new Set<string>()
  for (const markup of markups) {
    let current = state
    // Each round removes one entry, so this ends after at most every entry.
    for (let round = 0; round <= state.entries.length; round++) {
      const { reason } = resolveMarkup(current, markup, plain)
      if (!reason || reason.kind === 'focus') break
      const entry = reason as HiddenEntry
      const gone =
        entry.kind === 'category' && markupConditionId(markup) && plain.markupValuesOf
          ? plain
              .markupValuesOf(markup, entry.setId)
              .map((value) => hiddenEntryKey({ ...entry, value }))
          : [hiddenEntryKey(entry)]
      for (const key of gone) keys.add(key)
      current = removeHiddenEntries(current, gone)
    }
  }
  return [...keys]
}

/** Show: the set without every entry that hides or dims `markups`. */
export function showMarkupsEntries(
  state: HideIsolateState,
  markups: readonly PdfMarkup[],
  inputs: HideIsolateInputs = {},
): HideIsolateState {
  const keys = entriesHiding(state, markups, inputs)
  return keys.length ? removeHiddenEntries(state, keys) : state
}

/**
 * The bottom bar's notices: one per condition that hides or dims a markup shown anyway, in the
 * order of the markups, with that condition's mode.
 */
export function newObjectNotices(
  view: HideIsolateView,
  markups: readonly PdfMarkup[],
  newIds: ReadonlySet<string>,
): readonly { conditionId: string; mode: HideMode }[] {
  if (!newIds.size || !view.revealedIds.size) return []
  const notices = new Map<string, HideMode>()
  for (const markup of markups) {
    if (!newIds.has(markup.id) || !view.revealedIds.has(markup.id)) continue
    const reason = view.reasons.get(markup.id)
    const conditionId = markupConditionId(markup)
    if (reason?.kind !== 'condition' || !conditionId || notices.has(conditionId)) continue
    notices.set(conditionId, reason.mode)
  }
  return [...notices].map(([conditionId, mode]) => ({ conditionId, mode }))
}

// ── Texts ────────────────────────────────────────────────────────────────────────────────────

/** The lightbulb's accessible name and the frame's label, shared with the builder. */
export { REVEAL_HIDDEN_FRAME_LABEL, REVEAL_HIDDEN_LABEL } from '../../ui/hide-isolate-text'
/** Show's refusal: nothing selected that the set hides or dims. */
export const SHOW_HIDDEN_NO_SELECTION = 'Select hidden or dimmed markups first (RH reveals them)'

/** A name inside a sentence: "Slab edge" → "slab edge"; "PT slab" and "HVAC" keep their capitals. */
function inSentence(name: string): string {
  const first = name.split(/\s/, 1)[0] ?? ''
  return first.length > 1 && first.slice(1) === first.slice(1).toLowerCase()
    ? name.charAt(0).toLowerCase() + name.slice(1)
    : name
}

/** The English plural of a name's last word: "Slab edge" → "Slab edges", "Beam" → "Beams". */
export function conditionPlural(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return trimmed
  if (/(s|x|z|ch|sh)$/i.test(trimmed)) return `${trimmed}es`
  if (/[^aeiou]y$/i.test(trimmed)) return `${trimmed.slice(0, -1)}ies`
  return `${trimmed}s`
}

/** "New Slab edge is in a hidden condition" (dimmed: "in a dimmed condition"). */
export const newObjectNoticeText = (name: string, mode: HideMode) =>
  `New ${name} is in a ${mode === 'dim' ? 'dimmed' : 'hidden'} condition`

/** The notice's button: "Show all slab edges". */
export const showAllConditionText = (name: string) =>
  `Show all ${inSentence(conditionPlural(name))}`

/** Show's status message. */
export const shownAgainText = (count: number) =>
  `${count} ${count === 1 ? 'markup' : 'markups'} shown again`
