/**
 * The traits of a tool the app frame hosts (PDF editor plan, section 2, "Hosted tools"): what the
 * host reads about a running tool instead of its ID (Escape, touch keys, keys, typed values,
 * remembered values). Moved from `src/app/tools/types.ts`, which re-exports them; the design tools
 * and their context stay in `src/app`.
 */
import type { TouchKeys } from '../ui/editor-action-status'
import type { AppStatusField, ToolStatusRow } from '../ui/tool-status-bar'

/**
 * A value from a badge, a bar field or a bar switch for the running tool (TU-HOST-3). `field` names
 * the value (a badge's measurement id, a row field's `field`); `value: null` releases it and
 * `field: null` releases every held value. `commit` (Enter in a badge): the host holds the value
 * first, then offers the tool its Enter, so a refused edit keeps the value held.
 */
export interface TypedInput {
  field: string | null
  /** As the control shows it: mm, on-screen degrees, a count, a choice id, a switch. */
  value: number | string | boolean | null
  commit?: boolean
}

/**
 * A value a tool keeps between runs (not saved): the host seeds the state with the editor's
 * remembered value after `begin` and stores `read` whenever a step changes it.
 */
export interface ToolRemembers<S> {
  key: string
  seed(state: S, value: unknown): S
  read(state: S): unknown
  /**
   * Further values the tool keeps, each under its own key and seeded after this one (Trim's Single
   * switch beside its Repeat). Their own `also` is not read.
   */
  also?: readonly ToolRemembers<S>[]
}

/**
 * Where a character typed on the canvas goes while a tool runs (TU-HOST-4). The unfinished text
 * stays with the input that takes it (TU-HOST-3); the tool only says which one.
 * - `badge`: the measurement badge the tool shows (the badge hand-off): plain digits and the point,
 *   or also a sign (Rotate's angle).
 * - `field`: a field of the tool's bar, by its `field` name (Offset's Distance).
 */
export type ToolTyping =
  | { to: 'badge'; chars: 'digits' | 'signed' | 'relative' | 'signed-relative' }
  /**
   * `chars`: what starts the field: plain digits and the point (absent), or also a sign (`signed`:
   * Drop/Raise segment's Height, where a negative value drops).
   */
  | { to: 'field'; field: string; chars?: 'digits' | 'signed' }

/**
 * How keys reach a hosted tool and what the editor keeps while it runs (TU-HOST-4). The routes
 * differed per tool before one function offered every key (`editor-tool-keys.ts`); each difference
 * is a value here, at the value it had.
 */
export interface ToolKeyTraits {
  /**
   * When a key is offered to the tool: ahead of every other handler on the page (`capture`), or
   * with the editor's own shortcuts, after the page's handlers (`bubble`).
   */
  phase: 'capture' | 'bubble'
  /**
   * The rule that decides whether a key is the tool's at all:
   * - `editor`: the editor's `ignoreKey` (Walk, a dialog surface, the palette, a menu, a field, an
   *   activation key on a focused control); the tool's modifier flags are not passed on.
   * - `rotate`: the same with any dialog (a popover included) or open menu on the page as the
   *   overlay; Enter and Escape reach the tool with their modifier flags and a used key stops
   *   every later handler.
   * - `sketch`: the sketch tools' own (export, Walk, a field, dialog, menu or badge, and for Enter
   *   and Tab the canvas having the keys); a used key stops the page's and the editor's handlers.
   * - `canvas`: the editor's `ignoreKey`, and the key is typed on the canvas or the page body: Tab
   *   only, with its Shift flag, taken from the page's and the editor's handlers whether the tool
   *   used it or not (the face pick cycles its faces ahead of the selection's own Tab cycling; a
   *   focused control keeps Tab for focus navigation).
   */
  gate: 'editor' | 'rotate' | 'sketch' | 'canvas'
  /**
   * Enter with the `editor` gate: not offered (null); offered, and the browser's own action is
   * prevented when the tool used it (`used`) or whether it did or not (`always`, after which the
   * canvas takes the focus if the tool was in its selection step).
   */
  enter: 'used' | 'always' | null
  /** Alt+Enter is offered as a plain Enter (Split, Mirror); otherwise it is not offered. */
  enterWithAlt: boolean
  /**
   * The tool's Enter and typed characters pass while an object or lift edit session is open, which
   * keeps every other tool's keys (Move, Copy and Array on the parts of a 3D object, Extrude face).
   */
  objectEdit: boolean
  /** Delete and Backspace delete the selection while the tool runs (`canDeleteByKey`). */
  deletesSelection: boolean
  /**
   * Delete and Backspace go to the tool's `onKey` for its own picks (Edit bars removes its picked
   * bars; `deleteKeyRoute`); absent: the tool never gets them.
   */
  takesDelete?: boolean
  /**
   * Undo and Redo (⌘/Ctrl Z, ⇧ ⌘/Ctrl Z, ⌘/Ctrl Y, the toolbar's and the menus') go to the tool's
   * `onKey` as its own session undo, and the editor's history never runs while it runs, whatever
   * the tool does with them (`toolHistoryKey`).
   */
  takesUndo?: boolean
  /** A digit opens the length badge of the one selected wall while the tool runs. */
  typesIntoSelection: boolean
  /**
   * The editor's letter shortcuts while the tool runs outside an edit session (`canvasKeyLive`):
   * - `all`: every action's key.
   * - `bar`: only the keys of the tool's own bar; a plain letter goes nowhere else (DL drawing).
   * - a list of action IDs: only their letters; a plain key that is not Escape, Tab, Enter or a
   *   letter goes nowhere (DI: Pan and Select).
   */
  shortcuts: 'all' | 'bar' | readonly string[]
}

/**
 * What the editor host and the mode predicates need to know about one hosted tool, declared on its
 * `HOSTED_TOOLS` entry (`withTraits`) instead of in side tables keyed by tool ID.
 */
export interface HostedToolTraits {
  /**
   * What a new design revision does to the running tool: it ends (`end`), stays armed with its
   * picks cleared (`restart`: a fresh `begin`), or keeps running (`keep`).
   */
  revision: 'end' | 'restart' | 'keep'
  /**
   * The tool saves each of its steps and follows the design, so the editor's Undo and Redo leave it
   * running (Displace); absent: they end it.
   */
  staysOnUndo?: boolean
  /**
   * The tool shows its own errors from its state (the sketch tools: DL's engine message, the
   * sessions' message with the live validation): the host never clears the viewport error for it.
   */
  ownErrors: boolean
  /**
   * The group the editor's mode predicates read: the two-point tools (Move and the tools on its
   * core), the CAD picks (side and point picks on the model), DL drawing (`sketch`: the sketch
   * overlay owns the canvas, without an Accept/Cancel session), the Accept/Cancel sketch edit
   * sessions; null for none of them.
   */
  family: 'two-point' | 'cad' | 'sketch' | 'sketch-session' | null
  /**
   * What Escape does while the tool runs (`escapeAction` in `editor-mode.ts`):
   * - `cancel`: the tool ends; Escape counts as cancelling a draft (`escapeCancels`).
   * - `tool-back`: the tool steps back itself (Split drops its first point, Offset its picked
   *   element), then ends; also counts as cancelling a draft.
   * - `move-back`: the two-point step-back (end → start → select → end).
   * - `dimension-back`: DI's own step-back.
   * - `end`: the tool ends and keeps its selection, without counting as cancelling a draft (the
   *   face pick and Extrude face of a 3D object).
   * - `none`: Escape is not the tool's here (it or its session takes the key in its own handler,
   *   or Escape falls through to clearing the selection).
   */
  escape: 'cancel' | 'tool-back' | 'move-back' | 'dimension-back' | 'end' | 'none'
  /**
   * The tool ends when its view changes or a dialog, the palette, Walk or an export covers the
   * canvas (DI, Symbol).
   */
  endsWithView: boolean
  /** Space goes to the tool (Symbol turns what it places) instead of the Rotate quarter turn. */
  space: boolean
  /**
   * The keys the tool takes that a touch device lacks (touch and mobile); the tool's bar shows a
   * button for each in touch mode, which calls what the key calls (`host.key`):
   * - `enter`: Enter completes a step of the tool ("Finish" or "Confirm").
   * - `back`: Escape steps back one pick in the tool's own `onKey` instead of cancelling.
   * - `next`: Tab cycles the tool's candidates in its `onKey`.
   * - `rotate`: Space turns what the tool places (`space`).
   * The tool's `touchKeys(state)` narrows them to the step.
   */
  touch: TouchKeys
  /** The toolbar's Select button shows released while the tool runs (Align, Trim, Split, DI). */
  releasesSelect: boolean
  /** Starting the tool leaves Select Multiple as it is (DI); every other tool turns it off. */
  keepsSelectMultiple: boolean
  /**
   * The clearance distances of a single selected item show while the tool runs
   * (`showsWallDistances`); false for the tools that move, copy or pick on the selection (the
   * two-point and CAD families, Rotate, Scale, Mirror).
   */
  selectionDistances: boolean
  /** Checked definition-local edits use awaited preparation and native candidate preview. */
  definitionEdit?: boolean
  /** How the CAD picks behave; present exactly on the `cad` family. */
  cad?: CadPickTraits
  /** How keys reach the tool and which keys the editor keeps while it runs (TU-HOST-4). */
  keys: ToolKeyTraits
}

/** How a CAD tool (`family: 'cad'`) picks on the model and on a 2D view's sketch lines. */
export interface CadPickTraits {
  /**
   * The picks are sides: the first is the fixed target the second aligns to, and the scene shows
   * the picked sides (Align).
   */
  sides: boolean
  /**
   * What the tool picks on a 2D view's sketch lines or model items: the portion to keep (`portion`,
   * Trim), the point to split at (`point`, Split), the element to offset (`element`, Offset), a
   * whole filtered model item (`item`, Structural Connection); null: none.
   */
  sketch: 'portion' | 'point' | 'element' | 'item' | null
  /**
   * A click on nothing goes to the tool as a pick (Split ends there) instead of the "Pick a
   * highlighted side or line." error.
   */
  missPicks: boolean
  /**
   * The tool receives the pick under the cursor on every hover (Offset's candidate, Align's and
   * Trim's preview of the second pick; TU-LINE-4).
   */
  hovers: boolean
}

/**
 * `tool` with its traits (a copy: hosted tools are plain, `this`-free objects). The traits keep
 * their literal types, so types can be derived from them (`CadToolId`).
 */
export const withTraits = <T extends object, const R extends HostedToolTraits>(
  tool: T,
  traits: R,
): T & { readonly traits: R; readonly role: 'active' } => ({ ...tool, traits, role: 'active' })

/** A tool that takes none of the touch keys (`HostedToolTraits.touch`). */
export const NO_TOUCH_KEYS = {
  enter: null,
  back: false,
  next: false,
  rotate: false,
} as const satisfies TouchKeys

/**
 * The slots of a hosted tool the frame reads beside its traits, for a tool of state `S` over the
 * app's tool context `C` with previews `P`: remembered values, restart and preselection, the
 * status row, typed characters and touch keys. Each app's hosted tool type extends them; `X`: the
 * app's own kinds of bar field (`ToolStatusRow`).
 */
export interface HostedToolFrameSlots<S, C, P, X extends AppStatusField = never> {
  /** TU-HOST-3: the value the tool keeps between runs. */
  remembers?: ToolRemembers<S>
  /**
   * A tool the host restarts on a new design revision (`revision: 'restart'`): what the restarted
   * state (`begun`, already seeded with the remembered values) keeps of the state it replaces.
   * Trim's Single with Multi keeps its boundary, which the edit it just made did not change.
   */
  restarted?(begun: S, previous: S): S
  /**
   * What a starting tool takes from the selection: the host calls it once at the start (not on a
   * restart, not in a Create Similar run) with the fresh state, already seeded with the remembered
   * values, and the tool answers the state to start in. Align and Trim/Extend take the one selected
   * item as their first pick where it could be clicked as one.
   */
  preselect?(state: S, context: C): S
  /** TU-HOST-3: the tool's bar for `state`; `preview` is the host's one preview read. */
  statusRow?(state: S, context: C, preview: P | null): ToolStatusRow<X>
  /**
   * TU-HOST-4: what a character typed on the canvas starts in `state`; absent or null: nothing of
   * the tool's (the key was offered to `onKey` first, and no tool uses a character there).
   */
  typing?(state: S): ToolTyping | null
  /**
   * Which of the tool's touch keys (`traits.touch`) apply in `state`, and whether Enter reads
   * "Finish" or "Confirm" there; absent: all of them in every step. A key the traits do not name is
   * never shown (`hostedTouchKeys`).
   */
  touchKeys?(state: S): TouchKeys
}
