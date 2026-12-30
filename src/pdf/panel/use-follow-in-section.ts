/**
 * When and how a sidebar section follows something being read or selected (takeoff follow selection
 * plan): while docked, a new `key` calls `reveal(key)` one frame later in the tile's own window.
 * How the section finds its row is the caller's. Docking or moving to another window reveals the
 * current key again, as Pages always has.
 */
import { useEffect, useRef } from 'react'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { useSplitSections } from '../../ui/components/split-sections'

/**
 * Follows `key` in a section. `reveal` and `enabled` are read through refs: a new function never
 * fires it, and turning `enabled` on does not either, so a toggle does not move the list by itself;
 * it follows from the next change of `key`.
 */
export function useFollowInSection(
  key: string | null | undefined,
  reveal: (key: string) => void,
  enabled = true,
): void {
  const tile = useTileWindow()
  const split = !!useSplitSections()
  const revealRef = useRef(reveal)
  revealRef.current = reveal
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  useEffect(() => {
    if (!split || !key || !enabledRef.current) return
    const win = tile.window
    const frame = win.requestAnimationFrame(() => revealRef.current(key))
    return () => win.cancelAnimationFrame(frame)
  }, [split, key, tile])
}
