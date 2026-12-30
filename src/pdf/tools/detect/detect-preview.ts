/**
 * What Detect's shared layer draws and says: the route's and helper's drafts, the running line as a
 * take would leave it, the ghost's crosshair, the preview while ⌘/Ctrl is held and the bar's
 * prompt.
 */
import { PDF_DETECT_FOLLOW } from '../../../config/pdf-policy'
import type { Point2 } from '../../../geometry/vec2'
import type { SketchVertex } from '../../../model/sketch'
import type { PdfSketchState } from '../../measure/sketch/sketch-session'
import { stackToPageMm } from '../../view/page-layout'
import { markupFromDraft, type PdfToolContext, type PdfToolPreview, toolPageOf } from '../common'
import { loopPreviewDrafts } from '../measure/chain/loop-preview'
import { type DetectRoute, type DetectView, liveGhost, liveRoute } from './detect-host'
import { detectLoopPreview } from './detect-take'

/** Id of the route's strong highlight in the preview, and of the look-ahead's faint one. */
export const PDF_ROUTE_DRAFT = 'pdf-tool-route'
export const PDF_LOOK_AHEAD_DRAFT = 'pdf-tool-look-ahead'
/** Id of the ghost cursor's crosshair in the preview (DF30), its two strokes `-h` and `-v`. */
export const PDF_GHOST_DRAFT = 'pdf-tool-ghost'

/**
 * What the bar says while a route shows (DF13): a click, and a ⌘/Ctrl-click with a look-ahead; on
 * an Area or Perimeter, which of them closes the outline (DF11).
 */
export function detectPrompt<S>(view: DetectView<S>, state: S): string | null {
  const route = liveRoute(view, state)
  if (route?.helper) {
    if (!route.near || !route.ahead) return null
    const said =
      route.closes === 'ahead'
        ? 'Tab or ⌘/Ctrl-click closes the outline along the faint line.'
        : route.closes === 'open-end'
          ? 'Tab or ⌘/Ctrl-click joins the open end along the faint line.'
          : 'Tab takes the faint line; ⌘/Ctrl-click takes it on to the end.'
    // DF31, DF39: with the key held, what the ⌘/Ctrl-click adds.
    const preview = detectLoopPreview(view, state)
    return preview ? `${said} ${preview.text}` : said
  }
  if (!route || route.points.length < 2) return null
  if (!route.near) return 'Click places a point at the end of the highlighted line and one here.'
  if (route.closes === 'route') return 'Click closes the outline along the highlighted line.'
  if (route.closes === 'ahead')
    return 'Click takes the highlighted line to here; Tab or ⌘/Ctrl-click closes the outline along the faint line.'
  return route.ahead
    ? 'Click takes the highlighted line to here; Tab takes it on along the faint line, ⌘/Ctrl-click on to the end.'
    : 'Click takes the highlighted line to here.'
}

/** The route that draws now: a swept one (Sweep), or the helper line alone; null: none. */
export function detectShownRoute<S>(view: DetectView<S>, state: S): DetectRoute | null {
  const live = liveRoute(view, state)
  return live && (live.points.length || (live.near && live.ahead)) ? live : null
}

/**
 * The route's strong highlight, or the look-ahead's faint one (DF2), as a markup draft so it draws
 * at the session's line floor.
 */
const routeDraft = <S>(
  view: DetectView<S>,
  state: S,
  route: DetectRoute,
  points: Point2[],
  ahead = false,
  closed = false,
) =>
  markupFromDraft(
    {
      kind: closed ? 'polygon' : 'polyline',
      pageId: route.pageId,
      style: {
        ...view.style(state),
        strokeColor: PDF_DETECT_FOLLOW.routeColor,
        lineWidthMm: PDF_DETECT_FOLLOW.routeWidthMm,
        opacity: ahead ? PDF_DETECT_FOLLOW.aheadOpacity : 1,
        ...(closed ? { fillColor: null } : {}),
      },
      geometry: { points },
    },
    { id: ahead ? PDF_LOOK_AHEAD_DRAFT : PDF_ROUTE_DRAFT, author: '', now: '' },
  )

/**
 * The route's highlights (DF2): the route strong, the look-ahead faint past the cursor. An outline
 * the route closes shows whole and strong, one the look-ahead closes whole and faint (DF11).
 */
export function routeDrafts<S>(
  view: DetectView<S>,
  state: S,
  route: DetectRoute,
  placed: readonly Point2[],
): PdfToolPreview['drafts'] {
  const at = placed.map(({ x, y }) => ({ x, y }))
  if (route.closes === 'route')
    return [routeDraft(view, state, route, [...at, ...route.points.slice(1, -1)], false, true)]
  const ahead = route.near ? route.ahead?.points : undefined
  const faint = ahead
    ? route.closes === 'ahead'
      ? routeDraft(
          view,
          state,
          route,
          [...at, ...route.points.slice(1), ...ahead.slice(1, -1)],
          true,
          true,
        )
      : routeDraft(view, state, route, ahead, true)
    : null
  return [
    ...(faint ? [faint] : []),
    ...(route.points.length >= 2 ? [routeDraft(view, state, route, route.points)] : []),
  ]
}

/**
 * The running line as a click would leave it (`takenRoute`), for the preview: the route's points
 * placed, the rubber band from the route's end, to the cursor only off the route's line; a route
 * that closes the outline runs the rubber band to its first point.
 */
export function routeDrawn(
  vertices: readonly SketchVertex[],
  live: Point2 | null,
  route: DetectRoute,
): { vertices: SketchVertex[]; live: Point2 | null } {
  const points = route.points.slice(1)
  // The helper alone: the running line as it is (DF19).
  if (!points.length) return { vertices: [...vertices], live }
  const end = points[points.length - 1]
  const added = route.closes === 'route' ? points.slice(0, -1) : points
  return {
    vertices: [
      ...vertices,
      ...added.map((point, index) => ({ id: `pdf-route-${index}`, x: point.x, y: point.y })),
    ],
    live: route.near || route.closes === 'route' ? end : live,
  }
}

/** The session with the route drawn (`routeDrawn`). */
export function withRouteDrawn(sketch: PdfSketchState, route: DetectRoute): PdfSketchState {
  const tool = sketch.machine.toolState
  if (tool?.tool !== 'chain') return sketch
  const drawn = routeDrawn(tool.vertices, tool.live, route)
  return { ...sketch, machine: { ...sketch.machine, toolState: { ...tool, ...drawn } } }
}

/**
 * A host's preview with what goes over everything of Detect's: while the key is held, what a
 * ⌘/Ctrl-click would take (DF31, DF39); and the ghost's crosshair where it is, in the helper's colour, a fixed size on
 * screen (DF30).
 */
export function detectOverlays<S>(
  view: DetectView<S>,
  state: S,
  run: PdfToolPreview,
  context: PdfToolContext,
): PdfToolPreview {
  const style = view.style(state)
  const loop = detectLoopPreview(view, state)
  const preview = loop
    ? { ...run, drafts: [...run.drafts, ...loopPreviewDrafts(loop, style)] }
    : run
  const ghost = liveGhost(view, state)
  const placed = ghost && context.stack.byId.get(ghost.pageId)
  const { pointer } = view.detection(state)
  if (!ghost || !placed || !pointer) return preview
  const slot = toolPageOf(placed).slot
  const at = stackToPageMm(slot, ghost.shown)
  const arm = PDF_DETECT_FOLLOW.ghostArmPx * pointer.mmPerPixel
  const stroke = (id: string, a: Point2, b: Point2) =>
    markupFromDraft(
      {
        kind: 'polyline',
        pageId: ghost.pageId,
        style: {
          ...style,
          strokeColor: PDF_DETECT_FOLLOW.routeColor,
          lineWidthMm: 1.5 * pointer.mmPerPixel,
          opacity: 1,
        },
        geometry: { points: [a, b] },
      },
      { id, author: '', now: '' },
    )
  return {
    ...preview,
    drafts: [
      ...preview.drafts,
      stroke(`${PDF_GHOST_DRAFT}-h`, { x: at.x - arm, y: at.y }, { x: at.x + arm, y: at.y }),
      stroke(`${PDF_GHOST_DRAFT}-v`, { x: at.x, y: at.y - arm }, { x: at.x, y: at.y + arm }),
    ],
  }
}

/**
 * A sketch-session host's preview with everything of Detect's: `draw` makes the session's own
 * preview (`pdfSketchPreview`) from the session it is given, the route drawn into it.
 */
export function detectSessionPreview<S>(
  view: DetectView<S>,
  state: S,
  sketch: PdfSketchState,
  context: PdfToolContext,
  draw: (sketch: PdfSketchState) => PdfToolPreview | null,
): PdfToolPreview | null {
  const route = detectShownRoute(view, state)
  const preview = draw(route ? withRouteDrawn(sketch, route) : sketch)
  if (!preview) return preview
  const placed = view.line(state)?.vertices ?? []
  return detectOverlays(
    view,
    state,
    route
      ? { ...preview, drafts: [...preview.drafts, ...routeDrafts(view, state, route, placed)] }
      : preview,
    context,
  )
}
