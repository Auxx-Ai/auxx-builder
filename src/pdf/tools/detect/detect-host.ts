/**
 * Detect's shared layer: one implementation of the faint helper line along the drawn lines, Tab,
 * ⌘/Ctrl-click, the ghost cursor, the preview while ⌘/Ctrl is held and the running line on a beam
 * pair, for every tool that draws with a running Line.
 *
 * This file holds what a host deals with: its state slice (`DetectState`) and the adapter it gives
 * the layer (`DetectView` to read, `DetectHost` to run). Most hosts take a ready-made adapter
 * (`detect-hosts.ts`): `sessionDetectHost` for a run in a sketch session, `clickRunDetectHost` for
 * a run drawn click by click. The walk itself is `../measure/chain/line-follow.ts`,
 * `line-route.ts` and `line-look-ahead.ts`.
 *
 * What a host does with it:
 *
 * - keeps a `DetectState` (`beginDetection`) in its state;
 * - sends its events through `reduceWithDetect` (`detect-reduce.ts`), which hands back to
 *   `DetectHost.reduce`, the host's own reducer with Detect left out;
 * - reads `detectTakesTab`, `detectTakesModClick` and `detectPrompt` for its `tab`, `modClick` and
 *   bar prompt, gives `modKey: () => true` (DF39), `detectSwitchField` for its bar's split button, and draws
 *   `detectSessionPreview` or the pieces in `detect-preview.ts`.
 *
 * Hosts differ only in the adapter. The save on close, the outline's checks and the condition stay
 * theirs: Detect closes an outline with the host's own click on its first point and ends a line
 * with the host's own Enter.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { SketchVertex } from '../../../model/sketch'
import type { PdfBandJustification } from '../../model/measurement-type'
import type { PdfMarkupStyle } from '../../model/markup'
import type {
  PdfToolContext,
  PdfToolEvent,
  PdfToolPointer,
  PdfToolStatusField,
  PdfToolStep,
} from '../common'
import {
  DEFAULT_DETECT_FOLLOW_OPTION,
  DETECT_FOLLOW_OPTION_DESCRIPTIONS,
  DETECT_FOLLOW_OPTION_LABELS,
  DETECT_FOLLOW_OPTIONS,
  type DetectFollowOption,
} from '../measure/chain/detect-follow-option'
import type { PdfLineFollow } from '../measure/chain/line-follow'
import type { LineLookAhead, LookAheadEnd } from '../measure/chain/line-look-ahead'
import type { LineRoute } from '../measure/chain/line-route'
import type {
  PdfLinearDetect,
  PdfLinearDetectMemory,
  PdfLinearHit,
} from '../measure/chain/linear-detect'
import type { ChainLoopPreview } from '../measure/chain/loop-preview'

/** Detect's one switch: the bar's field on every host. */
export const LINEAR_DETECT_FIELD = 'measure.linearDetect'

/**
 * What Detect follows and where it stops: the ▾ of Detect's split button, a `DetectFollowOption` as
 * its value. Picking one also turns Detect on.
 */
export const DETECT_OPTION_FIELD = 'measure.detectOption'

/** The running Line on a beam (`followedBeam`). */
export interface DetectBeam {
  strip: PdfLinearHit['strip'] | null
  /** The find of this step when the beam is new; null: held from before. */
  hit: PdfLinearHit | null
  /** The cursor along the beam, for the hover's ring. */
  along: number
  /** The band's paper width. */
  widthMm: number
  /** Real mm per paper mm under the cursor. */
  ratio: number
  pageId: string
  /** The last placed point as it was placed: leaving the beam puts it back. */
  anchor: { id: string; point: Point2 } | null
}

/** Detect's route on a plain Linear, from the last placed point. */
export interface DetectRoute {
  /** The point it runs from: another point placed or removed starts again. */
  anchorId: string
  pageId: string
  line: LineRoute
  /**
   * Its real corners from the point it runs from (`lineRoutePoints`, DF16), ending on the run's
   * first point when `closes` is `route`.
   */
  points: Point2[]
  /** The cursor is within `releasePx` of the route's end: a click commits to there. */
  near?: boolean
  /**
   * The look-ahead past the cursor, while `near`; it ends on the run's first point when `closes` is
   * `ahead`, on a stop point when `closes` is `open-end`.
   */
  ahead?: LineLookAhead | null
  /**
   * An Area's or Perimeter's outline closes on its first point (DF11): a click closes it along the
   * route, a ⌘/Ctrl-click along the look-ahead. `open-end`: the look-ahead ends on one of the host's
   * stop points (`DetectView.stopPoints`, DF34) and takes the line there, closing nothing itself.
   */
  closes?: 'route' | 'ahead' | 'open-end' | null
  /**
   * The helper line alone (Sweep off, DF19): the route is followed but not shown, `points` is
   * empty and `ahead` runs from the point the route runs from.
   */
  helper?: boolean
  /**
   * The helper after a Tab (DF20), or from a point placed at a fork (DF27): it holds wherever the
   * cursor is, and at a fork shows the way the cursor points to (`past`).
   */
  tabbed?: boolean
  /** Where a held helper goes on from (DF27): the last helper's end, or the point at a fork. */
  past?: LookAheadEnd
}

/**
 * The ghost cursor (DF30): the drawing point a Tab moved to plus the real pointer's movement since
 * the Tab, stack mm. While it shows, a move is the ghost's (the helper's way at a fork, the rubber
 * band, the snaps); a click, Escape, leaving the view or a move past `ghostReleasePx` drops it.
 */
export interface DetectGhost {
  /** The point it starts from: the running line's last point (dropped when that changes). */
  anchorId: string
  pageId: string
  /** The drawing point, stack mm. */
  at: Point2
  /** The real pointer at the Tab, stack mm. */
  origin: Point2
  /** The ghost now, stack mm. */
  shown: Point2
}

/** What Detect holds in a host's state. */
export interface DetectState {
  /** Detect: the bar's switch. */
  on: boolean
  /** What the walk follows and where it stops; absent: `line` (DO8). */
  option?: DetectFollowOption
  /**
   * The route the cursor sweeps shows and a click commits it (the first build). Off: only the
   * helper line shows, for Tab and ⌘/Ctrl-click.
   */
  sweep?: boolean
  /**
   * The last real pointer of a move over the view (not the ghost's): Tab's acceptance moves the run
   * as from there.
   */
  pointer?: PdfToolPointer | null
  /**
   * Detect's ghost cursor after a Tab: the browser cannot move the pointer to the new drawing
   * point, so the moves are read as from there while it shows.
   */
  ghost?: DetectGhost | null
  /**
   * ⌘/Ctrl is held (DF39): from the host's `PDF_MOD_KEY_FIELD`, and read off every pointer sample,
   * so a release that was lost clears it and a press that was not heard sets it.
   */
  modHeld?: boolean
  /**
   * What a ⌘/Ctrl-click would take, shown while ⌘/Ctrl is held and a helper shows (DF39).
   */
  loopPreview?: ChainLoopPreview | null
  /** The last preview worked out: the same drawing point, way, line and zoom take it again. */
  loopCache?: ChainLoopPreview | null
  /** The beam the running Line is on, and the last placed point as it was placed. */
  beam?: DetectBeam | null
  /** The route the cursor has swept from the last placed point (`routedStep`). */
  route?: DetectRoute | null
  /**
   * The points of each route commit that placed more than one (DF8), by the id of its last point:
   * a step back there takes them all.
   */
  routeCommits?: Readonly<Record<string, number>>
  /**
   * A press held while a Detect take shows (DF26): its release is a click unless it travels past
   * `pressSlopPx`, when the press goes on to the session as the drag it is.
   */
  press?: { pointer: PdfToolPointer; presses: number } | null
}

/** The slice at a tool's start. */
export const beginDetection = (options: {
  on: boolean
  sweep?: boolean
  option?: DetectFollowOption
}): DetectState => ({
  on: options.on,
  ...(options.option && options.option !== DEFAULT_DETECT_FOLLOW_OPTION
    ? { option: options.option }
    : {}),
  ...(options.sweep ? { sweep: true } : {}),
})

/**
 * The slice at a tool's start as Detect was last left (DF37, DO7): the switch and the option from
 * `memory`; no memory: on, Follow line.
 */
export const rememberedDetection = (
  memory: PdfLinearDetectMemory | null | undefined,
  options: { sweep?: boolean } = {},
): DetectState =>
  beginDetection({ on: memory ? memory.get() : true, option: memory?.option(), ...options })

/** The option the walk takes (DO5, DO8). */
export const detectOptionOf = (detection: Pick<DetectState, 'option'>): DetectFollowOption =>
  detection.option ?? DEFAULT_DETECT_FOLLOW_OPTION

/** The slice of a fresh running line: what belonged to the line before is gone. */
export const freshDetection = (detection: DetectState): DetectState => ({
  ...detection,
  beam: null,
  route: null,
  routeCommits: {},
  press: null,
})

/** A host's running line. */
export interface DetectLine {
  /** Its placed points, page mm. */
  vertices: readonly SketchVertex[]
  /** The page of its first point; null before it. */
  pageId: string | null
}

/** What Detect reads of a host, for the bar, the keys and the preview too. */
export interface DetectView<S> {
  /** The host's slice. */
  detection(state: S): DetectState
  /** The host's state with its slice replaced. */
  withDetection(state: S, detection: DetectState): S
  /** The running line, whether or not it takes a route now; null: no Line running. */
  line(state: S): DetectLine | null
  /** Whether the line takes a route now: not with a typed value, an Axis, Draw offset, an Arc. */
  follows(state: S): boolean
  /** The run closes on its first point (Area, Perimeter, polygon); else a line ends exactly on it. */
  outline(state: S): boolean
  /** The style the helper's drafts start from. */
  style(state: S): PdfMarkupStyle
  /**
   * Points a walk ends exactly on (DF34: the open ends of a sketch's other lines), page mm on the
   * line's page. Absent or empty: none. Such a line shows `closes: 'open-end'` and a ⌘/Ctrl-click's
   * walk stops there as `open-end`; joining and ending the Line is the host's.
   */
  stopPoints?(state: S): readonly Point2[]
}

/** The beam pair the running Line can follow (DF10, DF36): a band's, given by the host. */
export interface DetectBeamFollow<S> {
  /** The search; null: none. */
  detect: PdfLinearDetect | null
  /** The band's real width and justification; null: this run draws no band now. */
  band(state: S, context: PdfToolContext): DetectBeamBand | null
}

export interface DetectBeamBand {
  thicknessMm: number
  justification: PdfBandJustification
}

/** What Detect does to a host. */
export interface DetectHost<S> extends DetectView<S> {
  /** The drawn lines (`followPage`, the tab's linework); null: none. */
  follow: PdfLineFollow | null
  /** Where the switch and the option are remembered (DF37, DO7); absent: not. */
  memory?: PdfLinearDetectMemory | null
  /** The running Line follows a beam pair; absent: never. */
  beam?: DetectBeamFollow<S> | null
  /**
   * The same host with nothing remembered: the preview's walk (DF31) runs on it, on a copy of the
   * state. Absent: `reduce` writes nothing outside the state.
   */
  rehearsal?: DetectHost<S>
  /** The state with `points` put on the running line, as new vertices; not yet reduced. */
  place(state: S, points: readonly Point2[], context: PdfToolContext): S
  /**
   * An outline closes through `reduce` with a click on its first point (save on close, its checks
   * and the Mode apply). False: the first point is placed again as any other.
   */
  closesByClick(state: S): boolean
  /** The host's own step with Detect left out. A commit's move, click and Enter come through here. */
  reduce(state: S, event: PdfToolEvent, context: PdfToolContext): PdfToolStep<S>
  /**
   * A pointer event behind the ghost and the held press: `detectSessionPointer` or
   * `detectClickPointer` (`detect-reduce.ts`), which a host may wrap (Linear: its one-click run).
   */
  pointer(state: S, event: PdfToolEvent, context: PdfToolContext): PdfToolStep<S>
  /** One point back of a commit taken whole (DF8, DF25); null: not now, it is the host's own step. */
  stepBack(state: S, context: PdfToolContext): PdfToolStep<S> | null
  /** The state with the running line's last point at `point` (`followedBeam`); absent: never. */
  moveLast?(state: S, point: Point2): S
  /** Whether a take ends the line (Linear's Chain off, A13); absent: never. */
  endsAfterTake?(state: S): boolean
  /** Whether a take's own step ended the run, so there is no commit to note and no route after it. */
  takeEnded(step: PdfToolStep<S>): boolean
}

/** The state with parts of its slice replaced. */
export const withDetected = <S>(view: DetectView<S>, state: S, patch: Partial<DetectState>): S =>
  view.withDetection(state, { ...view.detection(state), ...patch })

/** The running line while it takes a route: null otherwise. */
export const detectRunOf = <S>(view: DetectView<S>, state: S): DetectLine | null =>
  view.follows(state) ? view.line(state) : null

/** The route, while the point it runs from is still the running Line's last. */
export function liveRoute<S>(view: DetectView<S>, state: S): DetectRoute | null {
  const { route } = view.detection(state)
  if (!route) return null
  // A typed value, an Axis, Draw offset or Arc: the line takes no route, so Tab is the fields' (DF21).
  if (!view.follows(state)) return null
  return route.anchorId === view.line(state)?.vertices.at(-1)?.id ? route : null
}

/** The state with its route only while live (`liveRoute`). */
export function withLiveRoute<S>(view: DetectView<S>, state: S): S {
  const { route } = view.detection(state)
  return route && !liveRoute(view, state) ? withDetected(view, state, { route: null }) : state
}

/** The ghost while it belongs to the running line's last point (DF30); null otherwise. */
export function liveGhost<S>(view: DetectView<S>, state: S): DetectGhost | null {
  const { ghost } = view.detection(state)
  if (!ghost) return null
  const last = detectRunOf(view, state)?.vertices.at(-1)
  return last?.id === ghost.anchorId ? ghost : null
}

/** Whether a ⌘/Ctrl-click takes the route and its look-ahead now. */
export function detectTakesModClick<S>(view: DetectView<S>, state: S): boolean {
  const { route } = view.detection(state)
  return !!route?.near && !!route.ahead && liveRoute(view, state) === route
}

/** Whether Tab takes the helper line now (`PdfHostedTool.tab`, DF20): one shows. */
export const detectTakesTab = detectTakesModClick

/**
 * Detect's split button for a host's bar: the main part the switch (`LINEAR_DETECT_FIELD`), the ▾
 * the options (`DETECT_OPTION_FIELD`). `band`: the run draws a band and the line also follows beam
 * pairs.
 */
export const detectSwitchField = (
  detection: Pick<DetectState, 'on' | 'option'>,
  band = false,
): PdfToolStatusField => ({
  kind: 'detect',
  field: LINEAR_DETECT_FIELD,
  optionField: DETECT_OPTION_FIELD,
  label: 'Detect',
  tooltip: band
    ? 'On: the line follows the pair of drawn lines under the cursor; along a single drawn line a faint helper line shows, Tab takes it, ⌘/Ctrl-click takes it on to the end'
    : 'On: along a drawn line a faint helper line shows to the next fork or change of style; Tab takes it, ⌘/Ctrl-click takes it on to the end',
  on: detection.on,
  option: detectOptionOf(detection),
  choices: DETECT_FOLLOW_OPTIONS.map((value) => ({
    value,
    label: DETECT_FOLLOW_OPTION_LABELS[value],
    description: DETECT_FOLLOW_OPTION_DESCRIPTIONS[value],
  })),
})
