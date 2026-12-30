/**
 * The kind-free cores of the line tools that run on more than one store (tool unification,
 * TU-MOD-4): the saved design through `cad/trim.ts` and `actions/tools/offset-tool.ts`, and a
 * sketch session's working chains through `session-chain.ts`. Each core takes the line kinds of the
 * resolved picks and a small table for what differs per store: the class of a refusal (the model
 * throws `Error`, a session `SketchEditError`) and the item lock (a session has none).
 */
import { OFFSET_ZERO_REASON } from '../../actions/modify-reasons'
import { offsetDistanceAllowed } from '../../actions/offset-placement'
import type { FixedTrimPick, LineToolKind, TrimPartner } from './contracts'

/** What differs per store. */
export interface LineToolStore<S> {
  /** A refusal as the store's edits throw it. */
  error(message: string): Error
  /** Why the records `ids` may not change (item lock), or ''. */
  locked(store: S, ids: string[]): string
}

/** The hooks Trim/Extend's core reads from a line kind. */
export type TrimLineKind<S, P extends { kind: string }> = Pick<
  // biome-ignore lint/suspicious/noExplicitAny: the Offset target type plays no part in Trim
  LineToolKind<S, P, any>,
  'traits' | 'boundary' | 'moveEnds'
>

/** The hooks Offset's core reads from a line kind. */
export type OffsetLineKind<S, T extends { kind: string }> = Pick<
  // biome-ignore lint/suspicious/noExplicitAny: the pick type plays no part in a placement
  LineToolKind<S, any, T>,
  'lockIds' | 'offset'
>

/**
 * Which pick of a Trim/Extend pair moves (kind-free, from the kinds' traits): the first when its
 * kind trims against the second (its own kind, a fixed boundary, or any line), else the second
 * when its kind moves as the second pick; null when neither line can move.
 */
export function trimMover<K extends { traits: { trimsAgainst: string; movesAsSecond: boolean } }>(
  a: K | null,
  b: K | null,
): 'first' | 'second' | null {
  if (a && (b === null || b === a || a.traits.trimsAgainst === 'any')) return 'first'
  if (b?.traits.movesAsSecond) return 'second'
  return null
}

/**
 * Trim/Extend of two resolved picks (`aKind`, `bKind`: their line kinds, null for a fixed
 * boundary): the moving pick, its partner (a pick of its own kind, another kind's line as a fixed
 * boundary, or a fixed boundary), then the moving kind's `moveEnds`. `noMover` is the refusal when
 * neither pick can move.
 */
export function trimPair<S, P extends { kind: string }>(
  store: S,
  a: P | FixedTrimPick,
  aKind: TrimLineKind<S, P> | null,
  b: P | FixedTrimPick,
  bKind: TrimLineKind<S, P> | null,
  activeViewId: string | undefined,
  table: Pick<LineToolStore<S>, 'error'>,
  noMover: string,
): void {
  const mover = trimMover(aKind, bKind)
  const [moving, movingKind, other, otherKind] =
    mover === 'first' ? [a, aKind, b, bKind] : mover === 'second' ? [b, bKind, a, aKind] : []
  if (!moving || !movingKind || !other) throw table.error(noMover)
  // The partner: a pick of the moving line's own kind, another kind's line as a fixed boundary, or
  // a fixed boundary.
  let partner: TrimPartner<P>
  if (otherKind === movingKind) partner = { kind: 'same', pick: other as P }
  else if (otherKind) {
    if (!otherKind.boundary) throw table.error(noMover)
    partner = otherKind.boundary(store, other as P)
  } else partner = other as FixedTrimPick
  movingKind.moveEnds(store, moving as P, partner, activeViewId)
}

/**
 * Trim/Extend Single of two resolved picks: `moving` (the second pick) is trimmed or extended to
 * `boundary` (the first pick as a fixed line, which never changes), through the moving kind's
 * `moveEnds`, whatever the two kinds are. The boundary counts as running on past its ends.
 */
export function trimSingle<S, P extends { kind: string }>(
  store: S,
  boundary: FixedTrimPick,
  moving: P,
  movingKind: TrimLineKind<S, P>,
  activeViewId: string | undefined,
): void {
  movingKind.moveEnds(store, moving, boundary, activeViewId)
}

/**
 * One Offset placement on `target`: the zero-distance check, the item lock unless it is a copy,
 * then the kind's `offset`. Returns what the kind returns (the ids to select).
 */
export function offsetPlacementEdit<S, T extends { kind: string }>(
  store: S,
  kind: OffsetLineKind<S, T>,
  target: T,
  distanceMm: number,
  side: 1 | -1,
  copy: boolean,
  table: LineToolStore<S>,
): string[] {
  if (!offsetDistanceAllowed(distanceMm)) throw table.error(OFFSET_ZERO_REASON)
  // Offset as a move changes the target: refused on a locked one (item lock); a copy is allowed.
  if (!copy) {
    const locked = table.locked(store, kind.lockIds(target))
    if (locked) throw table.error(locked)
  }
  return kind.offset(store, target, distanceMm, side, copy)
}
