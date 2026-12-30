/**
 * What a proposal of chains changes, for Offset's dashed preview in both apps' sketch sessions.
 * Pure; compares by geometry, since a gap (SOF11) gives pieces of a chain new ids and a new start
 * while their lines stay where they are.
 */
import { chainSegments, type CurveSegment, type SketchChain } from '../../../geometry/sketch'

const segmentKey = ({ start, end, curve }: CurveSegment): string =>
  JSON.stringify([start.x, start.y, end.x, end.y, curve ?? null], (_, value) =>
    // To a millionth of a millimetre, so a number's noise doesn't read as a change.
    typeof value === 'number' ? Math.round(value * 1e6) : value,
  )

/**
 * The segments of `after` that `before` doesn't hold: new, moved or stretched. Counted, so a copy
 * landing exactly on a line still shows.
 */
export function changedSegments(
  before: readonly SketchChain[],
  after: readonly SketchChain[],
): CurveSegment[] {
  const held = new Map<string, number>()
  for (const chain of before)
    for (const segment of chainSegments(chain)) {
      const key = segmentKey(segment)
      held.set(key, (held.get(key) ?? 0) + 1)
    }
  return after.flatMap((chain) =>
    chainSegments(chain).filter((segment) => {
      const key = segmentKey(segment)
      const count = held.get(key) ?? 0
      if (count) held.set(key, count - 1)
      return !count
    }),
  )
}
