/**
 * The hover peek of a collapsed edge badge, as a pure step: which edge peeks, and whether it is
 * waiting out its linger. A peek stays a moment after the hover ends, because moving from the
 * canvas onto it reports no edge; without that it would be gone before the pointer arrives. Never
 * an input to the placement pass.
 */

/** How long a peek stays after the hover ends, ms. */
export const EDGE_BADGE_PEEK_LINGER_MS = 200

export interface EdgeBadgePeek {
  /** The edge peeking (`badgeEdgeId`), or null. */
  edge: string | null
  /** The canvas still reports that edge under the pointer. */
  hovered: boolean
  /** The pointer is on the peek itself. */
  onPeek: boolean
}

export const NO_EDGE_BADGE_PEEK: EdgeBadgePeek = Object.freeze({
  edge: null,
  hovered: false,
  onPeek: false,
})

export type EdgeBadgePeekEvent =
  /** The edge with a tick under the pointer, or null. */
  | { type: 'hover'; edge: string | null }
  /** The pointer went onto or off the peek. */
  | { type: 'enter' }
  | { type: 'leave' }
  /** The linger ran out. */
  | { type: 'expire' }
  /** The peek stopped showing (the view moves, a press travelled, its badge left): no leave will come. */
  | { type: 'hide' }

/** The peek after `event`. Returns `state` itself where nothing changes. */
export function stepEdgeBadgePeek(state: EdgeBadgePeek, event: EdgeBadgePeekEvent): EdgeBadgePeek {
  switch (event.type) {
    case 'hover':
      if (event.edge !== null) {
        return state.edge === event.edge && state.hovered
          ? state
          : { edge: event.edge, hovered: true, onPeek: false }
      }
      return state.hovered ? { ...state, hovered: false } : state
    case 'enter':
      return state.edge !== null && !state.onPeek ? { ...state, onPeek: true } : state
    case 'leave':
      return state.onPeek ? { ...state, onPeek: false } : state
    case 'expire':
      return edgeBadgePeekLingers(state) ? NO_EDGE_BADGE_PEEK : state
    case 'hide':
      if (state.hovered) return state.onPeek ? { ...state, onPeek: false } : state
      return state.edge === null ? state : NO_EDGE_BADGE_PEEK
  }
}

/** Whether the linger runs: a peek with neither the hover nor the pointer holding it. */
export const edgeBadgePeekLingers = (state: EdgeBadgePeek): boolean =>
  state.edge !== null && !state.hovered && !state.onPeek
