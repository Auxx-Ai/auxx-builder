import { useRef } from 'react'

/**
 * Flat coordinates a line draws: a number array, or a Float32Array (edges kept compact outside the
 * JS heap, `concatEdges`).
 */
export type LinePositions = readonly number[] | Float32Array

/** Element-wise equality of flat coordinate arrays. */
export function samePositions(a: LinePositions, b: LinePositions): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
  return true
}

/**
 * Keeps the previous array while its values are unchanged, so inline point literals do not
 * rebuild and re-upload line geometry on every render.
 */
export function useStablePositions<T extends LinePositions>(positions: T): T {
  const stable = useRef(positions)
  if (!samePositions(stable.current, positions)) stable.current = positions
  return stable.current
}
