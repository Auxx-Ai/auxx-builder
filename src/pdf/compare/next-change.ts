/**
 * The frame of a change on a project's sheets tab ("Bulletin review" 2): the box a Changes tile row
 * or `]` / `[` frames (one stop per region row, in the tile's order, `./project-changes.ts` in the
 * app). Pure.
 */
import type { PdfBox } from '../../integrations/pdf'

export const NEXT_CHANGE = Object.freeze({
  /** A frame's margin around the change, page mm: the change is seen with what is around it. */
  frameMarginMm: 12,
})

/** One change to frame: the regions it covers (their keys) and their joint box, page mm. */
export interface ChangeStop {
  keys: readonly string[]
  boxMm: PdfBox
}

/** The box to frame for a change: its regions' box grown by the frame's margin. */
export const changeFrameBox = (stop: ChangeStop): PdfBox => ({
  minX: stop.boxMm.minX - NEXT_CHANGE.frameMarginMm,
  minY: stop.boxMm.minY - NEXT_CHANGE.frameMarginMm,
  maxX: stop.boxMm.maxX + NEXT_CHANGE.frameMarginMm,
  maxY: stop.boxMm.maxY + NEXT_CHANGE.frameMarginMm,
})
