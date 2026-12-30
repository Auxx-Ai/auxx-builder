/**
 * Edit sketch on a clip, in place on the board: the PDF's region sketch session
 * (`src/pdf/measure/sketch/region-sketch.ts`, on `beginPdfSketch`) on a clip's outline and masks,
 * in the clip's page mm. The board's pointer is taken back through the clip's placement
 * (`boardToPage`) and handed to the session in the frame of a one-page stack of the source page
 * (unturned), so the session's snapping (`src/pdf/snap`: the page's markups and its linework, as
 * the strip tool's) and its pointer code run as they do on a page.
 *
 * Pure parts: the session's context for a clip (`clipSketchContext`), the board → session pointer
 * (`clipSketchPointer`) and the mapping page → board the canvas paints with (`clipSketchPageToBoard`).
 */
import { pageToBoard } from '../../../board/geometry'
import type { BoardClip, BoardPoint } from '../../../board/model'
import { type Affine2, applyAffine, invertAffine } from '../../../geometry/affine2'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfDocument } from '../../model/document'
import { findPdfPage } from '../../model/page-versions'
import type { PdfSnapContent } from '../../snap'
import {
  appMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolPointer,
} from '../../tools/common'
import {
  CONTINUOUS_PAGES,
  type PageSlot,
  type PageStack,
  pageToStack,
} from '../../view/page-layout'

/** Why Edit sketch does not open on a clip. */
export const CLIP_SKETCH_LOCKED = 'A locked clip cannot be edited. Unlock it first.'
export const CLIP_SKETCH_MISSING = 'The clip no longer exists.'
export const CLIP_SKETCH_LOADING = 'The clip’s PDF is still being read. Try again in a moment.'
export const CLIP_SKETCH_NO_PAGE = 'The clip’s page is no longer in its PDF.'

/** The faded rest of the source page around the edited clip (DB21). */
export const CLIP_SKETCH_LOOK = Object.freeze({ pageAlpha: 0.3 })

/** The source page alone in a stack of its own, unturned (the session's frame). */
export function clipSketchStack(document: PdfDocument, pageId: string): PageStack | null {
  const page = findPdfPage(document, pageId)
  if (!page) return null
  const slot: PageSlot = {
    pageId: page.id,
    index: 0,
    sourceIndex: page.sourceIndex,
    rotation: 0,
    pageSize: { widthMm: page.widthMm, heightMm: page.heightMm },
    widthMm: page.widthMm,
    heightMm: page.heightMm,
    left: 0,
    right: page.widthMm,
    top: page.heightMm,
    bottom: 0,
  }
  return {
    viewRotation: 0,
    arrangement: CONTINUOUS_PAGES,
    slots: [slot],
    byId: new Map([[slot.pageId, slot]]),
    rows: [
      { index: 0, first: 0, slots: [slot], left: 0, right: slot.right, top: slot.top, bottom: 0 },
    ],
    rowOf: new Map([[slot.pageId, 0]]),
    bounds: { minX: 0, maxX: slot.right, minY: 0, maxY: slot.top },
    windowed: false,
    folds: [],
  }
}

/** The session's context on a clip's source page; null while its page is missing. */
export function clipSketchContext(
  document: PdfDocument,
  pageId: string,
  content: PdfSnapContent | undefined,
  newId: () => string,
): PdfToolContext | null {
  const stack = clipSketchStack(document, pageId)
  if (!stack) return null
  return {
    document,
    stack,
    hiddenLayerIds: new Set(),
    ...(content ? { snapContent: content } : {}),
    styles: appMarkupStyleDefaults,
    newId,
  }
}

/** Page mm → board mm of a clip as placed now (its page turned by `pageRotationCw`). */
export const clipSketchPageToBoard = (clip: BoardClip, pageRotationCw: number): Affine2 =>
  pageToBoard(clip.source.region, clip.placement, pageRotationCw)

/** The page mm direction that runs right on screen: the board's axes are never turned. */
export const clipSketchScreenRight = (toBoard: Affine2): Point2 => ({
  x: toBoard[0],
  y: toBoard[2],
})

/**
 * A board pointer as the session's pointer: board mm → page mm through the clip's inverse
 * placement, then into the one-page stack; the pixel size in page mm.
 */
export function clipSketchPointer(
  toBoard: Affine2,
  stack: PageStack,
  board: BoardPoint,
  boardMmPerPixel: number,
  modifiers: { shift?: boolean; alt?: boolean; mod?: boolean } = {},
): PdfToolPointer {
  const page = applyAffine(invertAffine(toBoard), board)
  const slot = stack.slots[0]
  const zoom = Math.hypot(toBoard[0], toBoard[1]) || 1
  return {
    stack: slot ? pageToStack(slot, page) : page,
    mmPerPixel: boardMmPerPixel / zoom,
    ...(modifiers.shift ? { shift: true } : {}),
    ...(modifiers.alt ? { alt: true } : {}),
    ...(modifiers.mod ? { mod: true } : {}),
  }
}
