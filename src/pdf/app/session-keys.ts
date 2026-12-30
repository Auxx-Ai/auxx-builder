/**
 * A PDF session described once: which actions' keys a sketch session (Edit sketch, a chain
 * measure's run) or Edit form leaves live, and the reason a key that is off gives (K7). The key
 * engine reads it through `pdfKeyLive` (`usePdfKeys`'s `isLive`); outside a session every key is
 * live except the session bars' own (`barKey`).
 */
import { EXPAND_ACTIONS } from '../../shell/actions/expand-keys'
import { TILE_MAXIMIZE_ACTION_ID } from '../../shell/actions/tile-keys'
import { splitModeOf } from '../../shell/actions/split-mode-keys'
import { BAR_MODE_KEYS, barModeOf } from '../../shell/actions/bar-mode-keys'
import { BAR_SWITCH_KEYS, barSwitchOf } from '../../shell/actions/bar-switch-keys'
import { SKETCH_BAR_KEYS } from '../../editor/sketch/bar-keys'
import {
  FORM_SESSION_MODIFY_TOOLS,
  FORM_SESSION_REASON,
  PDF_ACTION_DEFINITIONS,
  PDF_ARC_MODE_ACTION_ID,
  PDF_ARC_MODE_TOOLS,
  PDF_NOT_ON_BOARD_IDS,
  PDF_REGION_SHAPE_BAR_ACTIONS,
  PDF_REGION_SHAPE_TOOLS,
  PDF_SKETCH_BAR_ACTIONS,
  PDF_SKETCH_CONNECT_ACTION,
  PDF_SKETCH_MERGE_ACTION,
  PDF_SKETCH_MERGE_CENTER_ACTION,
  type PdfActionState,
  type PdfActionRuntime,
  SKETCH_SESSION_MODIFY_TOOLS,
  SKETCH_SESSION_REASON,
} from './actions'
import { PDF_BOARD_ACTION_IDS } from './board-actions'
import { PDF_SIMPLIFY_ACTION_ID } from '../edit/simplify-meta'
import { formSessionChordRoute, PDF_FORM_ACTIONS } from './form-actions'

export type PdfSessionKind = 'sketch' | 'form'

export interface PdfSessionKeys {
  kind: PdfSessionKind
  /** Whether the action's keys (letter, chord, ⌘/Ctrl combination, named key) run in the session. */
  live: (id: string) => boolean
  /** What a key that is off says (K7). */
  reason: string
  /**
   * What a live action's key runs in the session instead of the action (its routed chords, K10;
   * `chord`: the two letters typed), or null for the action's own `run`.
   */
  route?: (id: string, chord?: string) => ((runtime: PdfActionRuntime) => void) | null
}

/**
 * Live in every session (K5), enabled or not: Undo, Redo and Delete (a sketch session's own, the
 * `sketchCommand` of `pdf-app.tsx`; Edit form's field boxes); the camera (zoom, Actual size, fit
 * `ZF` and `ZW`, rotate view `RL` and `RR`); page navigation inside the document (`GP`); panels and
 * tiles (`MK`, Guide `GU`, Summary `TS`, Tool Chest `TT`); Settings (⌘/Ctrl,) and the desktop app's
 * Close (⌘/Ctrl W, explicit as a toolbar click, K1); Find, Find next and Find previous, which move
 * only the camera and never end the running tool; the expand and collapse keys, which open and
 * close a list and touch no drawing. The command search (⌘/Ctrl K) is no action and never gated;
 * Escape and Finish belong to the session, not to an action; help has no key.
 *
 * Left off on purpose: the tiles whose chords start with a sketch Draw letter, the Drawing index
 * (`DX`), Cost (`CT`), Agent activity (`AG`), Conditions (`TK`) and Checklist (`CK`), so D, C, A
 * and K wait only for the builder's chords (K8); Back (Alt ←) and the previous and next sheet of a
 * set (Page Up and Down), which can open another document.
 */
export const PDF_SESSION_LIVE_ACTIONS: readonly string[] = [
  'undo',
  'redo',
  'delete',
  'zoom-in',
  'zoom-out',
  'actual-size',
  'fit-page',
  'fit-width',
  'rotate-view-counterclockwise',
  'rotate-view-clockwise',
  'go-to-page',
  'markups-list',
  'takeoff-guide',
  'takeoff-3d',
  'takeoff-summary',
  'tool-chest',
  'pdf-author',
  'desktop-file-close',
  'find',
  'find-next',
  'find-previous',
  ...EXPAND_ACTIONS.map((action) => action.id),
  TILE_MAXIMIZE_ACTION_ID,
]

/** The modify actions a sketch session runs as its own tools (`sketch-routing.ts`). */
const SKETCH_MODIFY_ACTIONS = [...SKETCH_SESSION_MODIFY_TOOLS].map((tool) => `modify-${tool}`)

/**
 * The sketch session's own actions beyond the modify tools: the Draw tools' bar keys
 * (`sketch-bar-*`, `PDF_SKETCH_BAR_ACTIONS`, K4; V is Modify, K6) and Dimension (`pdf-measure`,
 * `DI`, routed to the session's Dimension tool) and Simplify (`SN`, routed to the session's own
 * Simplify). Every Draw mode the bar offers is in every PDF sketch policy (`PDF_SKETCH_TOOLS`), so
 * all seven keys are live in every sketch session. Connect (`J`) and Merge points (`⇧J`) and Merge
 * at center live only here (`SKETCH_ONLY_ACTIONS`).
 */
export const PDF_SKETCH_SESSION_ACTIONS: readonly string[] = [
  ...PDF_SKETCH_BAR_ACTIONS.map((action) => action.id),
  'pdf-measure',
  PDF_SIMPLIFY_ACTION_ID,
  PDF_SKETCH_CONNECT_ACTION,
  PDF_SKETCH_MERGE_ACTION,
  PDF_SKETCH_MERGE_CENTER_ACTION,
]

/**
 * The sketch session's commands whose keys are not bar keys (Merge points' `⇧J`): off outside a
 * sketch session, as a bar key is (`BAR_KEY_ACTIONS`).
 */
const SKETCH_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  PDF_SKETCH_MERGE_ACTION,
  PDF_SKETCH_MERGE_CENTER_ACTION,
])

/**
 * Edit form's own actions (K3, K6), each acting on the session, never on markups: its field tools,
 * Select (V, the session's Select rest: `form-select`'s bar key) and view switches
 * (`PDF_FORM_ACTIONS`; Edit form's own `FE` arms Select); the modify tools it runs on field boxes
 * (FA21); the Edit commands that act on the selected field boxes (Cut, Copy, Paste, Select All,
 * Match properties `MP`, Add to Tool Chest; FA21, FA37); and the chords it routes to its own
 * commands (`formSessionChordRoute`: Fillet's `FL` arms List box, Fill area's `FA` arms Date
 * field, Match properties' `FP` toggles Preview). The markup Select and Pan are off (K6): Space and the middle button pan.
 */
export const PDF_FORM_SESSION_ACTIONS: readonly string[] = [
  ...PDF_FORM_ACTIONS.map((action) => action.id),
  ...[...FORM_SESSION_MODIFY_TOOLS].map((tool) => `modify-${tool}`),
  'modify-fillet',
  // `FA` is Fill area's outside the session and arms Date field in it.
  'pdf-fill-area',
  // `FS` is Filter selection's outside the session and arms Signature field in it.
  'filter-selection',
  'cut',
  'copy-to-clipboard',
  'paste',
  'select-all',
  'match-properties',
  'add-to-tool-chest',
]

const ALWAYS = new Set(PDF_SESSION_LIVE_ACTIONS)
const SKETCH_LIVE = new Set([...SKETCH_MODIFY_ACTIONS, ...PDF_SKETCH_SESSION_ACTIONS])
const FORM_LIVE = new Set(PDF_FORM_SESSION_ACTIONS)

const SKETCH_KEYS: PdfSessionKeys = {
  kind: 'sketch',
  live: (id) => ALWAYS.has(id) || SKETCH_LIVE.has(id),
  reason: SKETCH_SESSION_REASON,
}
const FORM_KEYS: PdfSessionKeys = {
  kind: 'form',
  live: (id) => ALWAYS.has(id) || FORM_LIVE.has(id),
  reason: FORM_SESSION_REASON,
  route: formSessionChordRoute,
}

/** The running session's keys, or null outside a session. Edit form wins over a sketch. */
export function pdfSessionKeys(
  state: Pick<PdfActionState, 'sketchSession' | 'form'>,
): PdfSessionKeys | null {
  if (state.form?.session) return FORM_KEYS
  if (state.sketchSession) return SKETCH_KEYS
  return null
}

/** The actions with a session bar key (`barKey`): their keys are live only in their session. */
const BAR_KEY_ACTIONS = new Set(
  PDF_ACTION_DEFINITIONS.filter((definition) => definition.barKey).map(
    (definition) => definition.id,
  ),
)

/** The sketch session's Draw keys by action id (`sketch-bar-*`), with their letters. */
const SKETCH_BAR_LETTERS = new Map<string, string>(
  PDF_SKETCH_BAR_ACTIONS.flatMap((action) => {
    const letter = SKETCH_BAR_KEYS[action.tool]
    return letter ? [[action.id, letter] as const] : []
  }),
)

const REGION_SHAPE_ACTIONS = new Set<string>(
  PDF_REGION_SHAPE_BAR_ACTIONS.map((action) => action.id),
)

/**
 * Whether an action's keys run now (`usePdfKeys`'s `isLive`): the session's rule inside one;
 * outside, every action but those with a session bar key. The region shape keys (R, P) are live
 * only while a tool with that bar runs (`PDF_REGION_SHAPE_TOOLS`), and there take R and P from the
 * Rectangle markup and Pan (a live bar key wins over a key, `liveKeyDefinitions`). `A` toggles the
 * Arc mode only while a chain drawing tool runs (`PDF_ARC_MODE_TOOLS`), there taking A from the
 * Arrow markup tool. S and K pick Split's Mode only while Split runs on markups. The builder's
 * switch keys (`BAR_SWITCH_KEYS`) and mode keys (`BAR_MODE_KEYS`) are live exactly while their
 * field is on the visible bar, a markup tool's or a session's; in a sketch session a Draw key with
 * the same letter (C Circle, L Line, R Rectangle …) is off for that time, as in the builder
 * (`canvasKeyLive`).
 */
export function pdfKeyLive(
  state: Pick<PdfActionState, 'sketchSession' | 'form'> &
    Partial<
      Pick<PdfActionState, 'tool' | 'boardActive' | 'splitModes' | 'barSwitches' | 'barModes'>
    >,
  id: string,
): boolean {
  const barSwitch = barSwitchOf(id)
  if (barSwitch) return !!state.barSwitches?.includes(barSwitch)
  const barMode = barModeOf(id)
  if (barMode) return !!state.barModes?.includes(barMode)
  // A detail board's own keys are live only while a board tab is active.
  if (PDF_BOARD_ACTION_IDS.has(id)) return !!state.boardActive
  // The PDF tools a board never runs (BW2): their keys do nothing on a board tab, so Calibrate's
  // `CA` or Dimension's `DI` starts nothing on the PDF behind the board.
  if (state.boardActive && PDF_NOT_ON_BOARD_IDS.has(id)) return false
  const session = pdfSessionKeys(state)
  if (session) {
    const letter = SKETCH_BAR_LETTERS.get(id)
    if (
      letter &&
      (state.barSwitches?.some((name) => BAR_SWITCH_KEYS[name] === letter) ||
        state.barModes?.some((mode) => BAR_MODE_KEYS[mode] === letter))
    )
      return false
    return session.live(id)
  }
  if (REGION_SHAPE_ACTIONS.has(id)) return !!state.tool && PDF_REGION_SHAPE_TOOLS.has(state.tool)
  if (id === PDF_ARC_MODE_ACTION_ID) return !!state.tool && PDF_ARC_MODE_TOOLS.has(state.tool)
  if (splitModeOf(id)) return !!state.splitModes
  if (SKETCH_ONLY_ACTIONS.has(id)) return false
  return !BAR_KEY_ACTIONS.has(id)
}
