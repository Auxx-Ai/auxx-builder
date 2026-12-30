/**
 * The Hide/Isolate and Reveal Hidden texts both apps show: plain strings, so the PDF app's view
 * logic reads them without React.
 */

export const HIDE_ISOLATE_LABEL = 'Hide/Isolate'

/** "3 hidden": the count part of the button text. */
export const hiddenCountText = (count: number) => `${count} hidden`

/**
 * The button text: "Hide/Isolate", or "Hide/Isolate · 3 hidden" while something is hidden. `empty`
 * for a set that hides nothing countable (the PDF's sheet lines count apart).
 */
export const hideIsolateButtonText = (count: number, empty = count === 0) =>
  empty ? HIDE_ISOLATE_LABEL : `${HIDE_ISOLATE_LABEL} · ${hiddenCountText(count)}`

/** Accessible name of the Reveal Hidden toggle in the bottom bar. */
export const REVEAL_HIDDEN_LABEL = 'Reveal hidden'

/** The Reveal Hidden frame's label. */
export const REVEAL_HIDDEN_FRAME_LABEL = 'Reveal Hidden'
