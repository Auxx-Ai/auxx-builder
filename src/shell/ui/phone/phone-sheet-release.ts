/** Where a dragged phone sheet goes when the finger lifts (PT3). Offsets and speeds in px and px/s. */
export type PhoneSheetRelease = 'close' | 'half' | 'tall'

/** A drag this long decides by itself; a faster flick decides at any length. */
const FAR_PX = 90
const FLICK_PX_S = 350
/** A sheet dragged from tall past this closes at once instead of stopping at half. */
const TALL_CLOSE_PX = 320
/** A shorter move is a tremble, however fast. */
const MIN_PX = 12

export function phoneSheetRelease({
  offset,
  velocity,
  tall,
}: {
  /** Positive: toward the sheet's edge (down, or right on its side). */
  offset: number
  velocity: number
  tall: boolean
}): PhoneSheetRelease {
  const rest = tall ? 'tall' : 'half'
  if (Math.abs(offset) < MIN_PX) return rest
  // A flick back at the end of the drag calls it off.
  const flick = Math.abs(velocity) >= FLICK_PX_S ? Math.sign(velocity) : 0
  const direction = flick || (Math.abs(offset) >= FAR_PX ? Math.sign(offset) : 0)
  if (direction > 0) return tall && offset < TALL_CLOSE_PX ? 'half' : 'close'
  if (direction < 0) return offset < 0 ? 'tall' : rest
  return rest
}
