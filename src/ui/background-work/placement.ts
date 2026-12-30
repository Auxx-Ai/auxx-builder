/**
 * Where the background work card rests (FLT4, FLT10): a corner or fractions of its room, saved per
 * person in this browser, as the Agent's float (`auxx:agent-float:<person>`). Bottom right by default.
 */
import type { FloatingPlacement } from '../floating-panel-placement'

const placementKey = (personId: string) => `auxx:background-work-float:${personId}`

export const BACKGROUND_WORK_DEFAULT_PLACEMENT: FloatingPlacement = Object.freeze({
  corner: 'br',
  position: null,
})

const CORNERS: readonly unknown[] = ['tl', 'tr', 'bl', 'br']

export function savedBackgroundPlacement(personId: string): FloatingPlacement {
  try {
    const raw = globalThis.localStorage?.getItem(placementKey(personId))
    if (!raw) return BACKGROUND_WORK_DEFAULT_PLACEMENT
    const value = JSON.parse(raw) as Partial<FloatingPlacement>
    if (CORNERS.includes(value.corner)) return { corner: value.corner ?? null, position: null }
    const position = value.position
    if (typeof position?.x === 'number' && typeof position.y === 'number')
      return { corner: null, position: { x: position.x, y: position.y } }
  } catch {
    // Unreadable: the default.
  }
  return BACKGROUND_WORK_DEFAULT_PLACEMENT
}

export function saveBackgroundPlacement(personId: string, placement: FloatingPlacement): void {
  try {
    globalThis.localStorage?.setItem(placementKey(personId), JSON.stringify(placement))
  } catch {
    // Not saved: the session goes on.
  }
}

export const sameBackgroundPlacement = (a: FloatingPlacement, b: FloatingPlacement): boolean =>
  a.corner === b.corner && a.position?.x === b.position?.x && a.position?.y === b.position?.y
