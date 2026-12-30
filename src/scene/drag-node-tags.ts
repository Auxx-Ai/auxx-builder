/**
 * The `userData` tags the instant drag layer (`drag-preview-layer.tsx`) reads under a drag
 * transform that is not a translation, and the merged-drawing tag it reads when finding nodes, kept
 * apart so the primitives and layers that set them (text, `ZoomScaled`, the geometry joins) do not
 * load the layer.
 */

/**
 * `userData` key of a text node (`AnnotationText`'s group). Under a drag transform that is not a
 * translation (Rotate, Mirror, Scale) its position follows while its glyphs only turn with their
 * baseline: never mirrored, scaled or turned upside down. Spread `dragTextTag`.
 */
export const DRAG_TEXT_KEY = 'dragText'
export const dragTextTag = { [DRAG_TEXT_KEY]: true } as const
/**
 * `userData` key of a `ZoomScaled` group (sized in CSS pixels): under a drag transform its position
 * follows and it turns and mirrors, but keeps its screen size under a scale. Spread
 * `dragZoomScaledTag`.
 */
export const DRAG_ZOOM_SCALED_KEY = 'dragZoomScaled'
export const dragZoomScaledTag = { [DRAG_ZOOM_SCALED_KEY]: true } as const

/**
 * The key of a node that draws part of record `id` merged with other records' drawing (a geometry
 * join's source group, whose solid its cell's batch draws, `geometry-join-layer.tsx`): the record
 * cannot move by its nodes, so a gesture moving it finds nothing (`missing`, the full path). A
 * kind that knows its record is drawn so answers otherwise (an outline, or null); this catches what
 * the document cannot tell, such as a view drawing a floor layer by layer (FLY-4 `layeredHosts`).
 */
export const DRAG_MERGED_KEY = 'dragMergedId'

/**
 * `userData` that marks a node as drawing record `id` merged with others (`DRAG_MERGED_KEY`); or
 * records `ids`, one drawing of several (a section's member cuts merged with its walls).
 */
export const dragMergedTag = (id: string | readonly string[]) =>
  ({ [DRAG_MERGED_KEY]: id }) as const

/**
 * The key of a merged drawing (`DRAG_MERGED_KEY`) the view takes its record out of once an instant
 * drag moves it (live-pointer-and-drags.md Part B 5: a joined wall, floor or roof lifted out of the
 * joins). The lift is a scene render after the gesture starts, while the gesture's moves arrive at
 * the start of R3F's frame, before that render (`scene-frame.ts`): the drag layer waits for the
 * lift instead of previewing in full. Spread `dragLiftsTag` beside `dragMergedTag`.
 */
export const DRAG_LIFTS_KEY = 'dragLifts'
export const dragLiftsTag = { [DRAG_LIFTS_KEY]: true } as const
