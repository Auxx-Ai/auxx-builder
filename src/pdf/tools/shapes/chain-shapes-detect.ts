/**
 * Detect on the Polyline and Cloud markup tools: Detect's shared layer (`../detect/`) in front of
 * `reduceChainShape`, which stays as it is.
 *
 * Only `./index.ts` uses this, for those two kinds (DF38): Line and Arrow, and the tools that call
 * the chain shapes' reducer themselves (Calibrate, Scale region, Link region, Snapshot, Fill area,
 * whose Boundary pen is a polyline there too) have no Detect, no helper and Tab and ⌘/Ctrl-click as
 * before. Apart from `./chain-shapes.ts` because the layer loads the sketch session, which the
 * headless runner must not, and it loads that file through the link tool.
 */
import { hasTyped } from '../../../editor/sketch/tool-types'
import type { PdfToolContext, PdfToolEvent, PdfToolPreview, PdfToolStep } from '../common'
import {
  rememberedDetection,
  clickRunDetectHost,
  type DetectHost,
  detectOverlays,
  detectPrompt,
  detectShownRoute,
  detectTakesModClick,
  detectTakesTab,
  placedOnChainTool,
  reduceWithDetect,
  routeDrafts,
  routeDrawn,
} from '../detect'
import { followPage } from '../measure/chain/line-follow'
import { appLinearDetectMemory } from '../measure/chain/linear-detect'
import {
  beginChainShape,
  type ChainShapeKind,
  type ChainShapeState,
  chainShapePreview,
  reduceChainShape,
  sketchEnv,
} from './chain-shapes'

/** The kinds that take Detect when their markup tool starts them. */
export type DetectedChainShapeKind = Extract<ChainShapeKind, 'polyline' | 'cloud'>

export const isDetectedChainShapeKind = (kind: ChainShapeKind): kind is DetectedChainShapeKind =>
  kind === 'polyline' || kind === 'cloud'

/** The next segment is a line with nothing typed: an Arc or a held value takes no route. */
const chainShapeFollows = (state: ChainShapeState) => !state.arc && !hasTyped(state.sketch.typed)

function chainShapeDetectHost(kind: DetectedChainShapeKind): DetectHost<ChainShapeState> {
  return clickRunDetectHost<ChainShapeState>({
    detection: (state) => state.detection,
    withDetection: (state, detection) => ({ ...state, detection }),
    // A cloud closes on its first point; a polyline's walk stops there and it stays open (DF22).
    outline: () => kind === 'cloud',
    closesByClick: kind === 'cloud',
    style: (state) => state.style,
    follow: followPage,
    memory: appLinearDetectMemory,
    chain: (state) => state.sketch,
    pageId: (state) => state.pageId,
    drawsLine: (state) => !state.arc,
    place: (state, points, context) => ({
      ...state,
      sketch: placedOnChainTool(state.sketch, points, sketchEnv(context).newId),
      removed: [],
      error: '',
    }),
    reduce: (state, event, context) => {
      const step = reduceChainShape(state, event, context)
      // `A` or a typed value with a helper showing: Tab is no longer Detect's, before the next move.
      return step.state.detection.route && !chainShapeFollows(step.state)
        ? {
            ...step,
            state: { ...step.state, detection: { ...step.state.detection, route: null } },
          }
        : step
    },
    stepBack: (state, context) => reduceChainShape(state, { type: 'step-back' }, context),
  })
}

const HOSTS: Readonly<Record<DetectedChainShapeKind, DetectHost<ChainShapeState>>> = {
  polyline: chainShapeDetectHost('polyline'),
  cloud: chainShapeDetectHost('cloud'),
}

const hostOf = (state: ChainShapeState): DetectHost<ChainShapeState> | null =>
  isDetectedChainShapeKind(state.kind) ? HOSTS[state.kind] : null

/** The markup tool's start: Detect's switch as last left (DF37). */
export const beginDetectedChainShape = (
  kind: DetectedChainShapeKind,
  context: PdfToolContext,
): ChainShapeState => ({
  ...beginChainShape(kind, context),
  detection: rememberedDetection(appLinearDetectMemory),
})

/** The markup tool's reducer: Detect's filter, then `reduceChainShape`. */
export function reduceDetectedChainShape(
  state: ChainShapeState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<ChainShapeState> {
  const host = hostOf(state)
  if (!host) return reduceChainShape(state, event, context)
  // A step with nothing to step leaves the state itself (B4), not a copy from the filter.
  if (event.type === 'step-back' || event.type === 'step-forward') {
    const own = reduceChainShape(state, event, context)
    if (own.state === state) return own
  }
  return reduceWithDetect(host, state, event, context)
}

/** Whether Tab takes Detect's helper line now (DF20); no: it cycles the snaps. */
export const chainShapeTakesTab = (state: ChainShapeState): boolean => {
  const host = hostOf(state)
  return !!host && detectTakesTab(host, state)
}

/** Whether a ⌘/Ctrl-click takes the helper line on to the end now (DF22). */
export const chainShapeTakesModClick = (state: ChainShapeState): boolean => {
  const host = hostOf(state)
  return !!host && detectTakesModClick(host, state)
}

/** What the bar says of Detect now; null: nothing. */
export const chainShapeDetectPrompt = (state: ChainShapeState): string | null => {
  const host = hostOf(state)
  return host && detectPrompt(host, state)
}

/** The rubber band with the helper line, the ghost and the preview while ⌘/Ctrl is held. */
export function detectedChainShapePreview(
  state: ChainShapeState,
  context: PdfToolContext,
): PdfToolPreview | null {
  const host = hostOf(state)
  if (!host) return chainShapePreview(state, context)
  const route = detectShownRoute(host, state)
  const { vertices, live } = state.sketch
  const drawn = route ? routeDrawn(vertices, live, route) : null
  const run = chainShapePreview(
    drawn ? { ...state, sketch: { ...state.sketch, ...drawn } } : state,
    context,
  )
  if (!run) return run
  return detectOverlays(
    host,
    state,
    route ? { ...run, drafts: [...run.drafts, ...routeDrafts(host, state, route, vertices)] } : run,
    context,
  )
}
