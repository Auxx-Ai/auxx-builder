/**
 * Moving several selected tabs together (tab multi-select). Pure: each app composes the set's move
 * from its own single-tab reducer steps (`step`), so its rules (a sheet never active, the tile
 * count, return tiles, a running command keeping its tab) apply to every tab of the set.
 */
import type {
  TabEdgeDrop,
  TabSetMove,
  TabSplit,
  WorkspaceState,
  WorkspaceWindowOpening,
} from './contracts'

/** One single-tab move, as the app's own reducer carries it out. */
export type TabStep =
  | { type: 'move'; presentationId: string; tileId: string; before: string | null }
  | { type: 'split'; presentationId: string; split: TabSplit }
  | { type: 'drop'; presentationId: string; drop: TabEdgeDrop }
  | { type: 'open-window'; presentationId: string; window: WorkspaceWindowOpening }
  | { type: 'move-to-window'; presentationId: string; windowId: string | null }

/**
 * The tab a set's move leads with (TMSQ8): the tile's shown tab where it is in the set, else
 * `pressed` (the dragged tab) where it is in the set, else the set's first tab.
 */
export function tabSetLead(
  displayedPresentationId: string,
  presentationIds: readonly string[],
  pressed?: string,
): string {
  if (presentationIds.includes(displayedPresentationId)) return displayedPresentationId
  if (pressed !== undefined && presentationIds.includes(pressed)) return pressed
  return presentationIds[0]
}

/**
 * The state with tabs `presentationIds` moved together by `move`: `lead` first by its own step,
 * then the others into the lead's tile beside it, keeping the order of `presentationIds`; that tile
 * shows `lead` and `activePresentationId` stays what it was, unless it was the tab that tile showed
 * (then `lead`, which is shown in its place). All or nothing: the state as it was
 * where the lead's step changes nothing or any tab does not end in the lead's tile.
 */
export function moveTabSet<S extends WorkspaceState<unknown>>(
  state: S,
  presentationIds: readonly string[],
  lead: string,
  move: TabSetMove,
  step: (state: S, step: TabStep) => S,
): S {
  if (!presentationIds.includes(lead) || !tileOf(state, lead)) return state
  const inSet = new Set(presentationIds)
  let next = step(state, leadStep(state, inSet, lead, move))
  // A reorder within the target tile where the lead is in its place already changes nothing.
  const inPlace = next === state && move.kind === 'tile' && tileOf(state, lead)?.id === move.tileId
  if (next === state && !inPlace) return state
  const target = tileOf(next, lead)
  if (!target) return state
  const leadAt = target.presentationIds.indexOf(lead)
  const after = target.presentationIds.slice(leadAt + 1).find((id) => !inSet.has(id)) ?? null
  const leadIndex = presentationIds.indexOf(lead)
  for (const [index, id] of presentationIds.entries()) {
    if (id === lead) continue
    const tile = tileOf(next, lead)
    if (!tile) return state
    next = step(next, {
      type: 'move',
      presentationId: id,
      tileId: tile.id,
      before: index < leadIndex ? lead : after,
    })
    // All or nothing: a tab the app keeps where it is (a running command's) refuses the set.
    if (tileOf(next, id)?.id !== tileOf(next, lead)?.id) return state
  }
  const tileId = tileOf(next, lead)!.id
  const tiles = next.tiles.map((tile) =>
    tile.id === tileId && tile.displayedPresentationId !== lead
      ? { ...tile, displayedPresentationId: lead }
      : tile,
  )
  // The active tab stays, unless the tile showing it received the set and shows the lead now.
  const activeShown = tiles.some(
    (tile) => tile.displayedPresentationId === state.activePresentationId,
  )
  return { ...next, tiles, activePresentationId: activeShown ? state.activePresentationId : lead }
}

const tileOf = (state: WorkspaceState<unknown>, presentationId: string) =>
  state.tiles.find((tile) => tile.presentationIds.includes(presentationId))

/** The lead's own step: into the target tile before the first tab there not in the set. */
function leadStep(
  state: WorkspaceState<unknown>,
  inSet: ReadonlySet<string>,
  lead: string,
  move: TabSetMove,
): TabStep {
  switch (move.kind) {
    case 'tile': {
      const order = state.tiles.find((tile) => tile.id === move.tileId)?.presentationIds ?? []
      const from = move.before ? order.indexOf(move.before) : -1
      const before = from < 0 ? null : (order.slice(from).find((id) => !inSet.has(id)) ?? null)
      return { type: 'move', presentationId: lead, tileId: move.tileId, before }
    }
    case 'split':
      return { type: 'split', presentationId: lead, split: move.split }
    case 'drop':
      return { type: 'drop', presentationId: lead, drop: move.drop }
    case 'window':
      return { type: 'open-window', presentationId: lead, window: move.window }
    case 'to-window':
      return { type: 'move-to-window', presentationId: lead, windowId: move.windowId }
  }
}
