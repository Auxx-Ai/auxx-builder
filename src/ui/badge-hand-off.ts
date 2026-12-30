/**
 * The measurement badge hand-off: a key typed on the canvas is offered to the badge that
 * accepts it (`src/ui/measurement-badge-inputs.tsx` listens for this event and cancels it when
 * a badge opens with the text).
 */
export const BADGE_TYPE_EVENT = 'wall-length-type'

/**
 * Offers `text` to the open measurement badge. True when a badge took it (the listener
 * cancelled the event); false when nothing took it or there is no canvas.
 */
export function typeIntoBadge(canvas: EventTarget | null | undefined, text: string): boolean {
  const open = new CustomEvent(BADGE_TYPE_EVENT, {
    detail: { text },
    cancelable: true,
  })
  canvas?.dispatchEvent(open)
  return open.defaultPrevented
}

/** Tab handed to the badges by a host that routes it itself: the first badge opens, or the last. */
export const BADGE_TAB_EVENT = 'measurement-tab'

/** Opens a badge as Tab on the canvas does. True when one opened. */
export function tabIntoBadge(canvas: EventTarget | null | undefined, reverse: boolean): boolean {
  const open = new CustomEvent(BADGE_TAB_EVENT, { detail: { reverse }, cancelable: true })
  canvas?.dispatchEvent(open)
  return open.defaultPrevented
}

/**
 * Opens one measurement badge for typing (a double-click on an elevation annotation opens its
 * value): the first editable badge whose id starts with `prefix`.
 */
export const BADGE_EDIT_EVENT = 'measurement-edit'

/** Opens the editable badge whose id starts with `prefix`. True when one opened. */
export function openBadge(canvas: EventTarget | null | undefined, prefix: string): boolean {
  const open = new CustomEvent(BADGE_EDIT_EVENT, { detail: { prefix }, cancelable: true })
  canvas?.dispatchEvent(open)
  return open.defaultPrevented
}

/** The key fields the glyph rule reads (a `KeyboardEvent`'s). */
export interface GlyphKey {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

/**
 * The badge a plain letter typed on the canvas opens: the first editable badge whose one-letter
 * `glyph` is that letter (`H`: a height), so the letter on a badge is the key that opens it while
 * its tool runs. No Ctrl, Meta, Alt or Shift (Caps Lock still matches). Undefined when no badge
 * takes it.
 */
export function glyphKeyBadge<M extends { glyph?: string; readOnly?: boolean }>(
  eligible: readonly M[],
  key: GlyphKey,
): M | undefined {
  if (key.ctrlKey || key.metaKey || key.altKey || key.shiftKey) return undefined
  if (!/^[a-z]$/i.test(key.key)) return undefined
  const letter = key.key.toUpperCase()
  return eligible.find(
    (m) => !m.readOnly && !!m.glyph && /^[A-Z]$/.test(m.glyph) && m.glyph === letter,
  )
}
