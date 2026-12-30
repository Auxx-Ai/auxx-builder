/**
 * The PDF app's registry entries (the PDF counterpart of
 * `src/app/editor-runtime/foundation-registries.ts`). What the record is: effects-review.md §3
 * (busy predicates), §4 (cancel lists) and §5 (handler gates).
 *
 * - **Activities.** Every term the busy predicates read is an activity id. The root registers a
 *   getter per id (`registerPdfActivities`) and each predicate becomes
 *   `runtime.registries.activity.anyRunning(LIST)` over its own list, read at the time it is
 *   read today (a getter of a render value for the render reads, a store read for the live ones).
 *   Where predicates disagree, each keeps its own list (the owner questions Q3.n).
 * - **Cancel steps.** The reset lists of `startTool`, `endTool`/`toolDone` and the tab change, in
 *   today's order. The core's one `cancel` registry runs everything at once, so each list is its
 *   own core cancel registry here, run with `runPdfCancelSteps(runtime, group, context)`.
 * - **Handler gates.** The eight gate kinds as core handler gates, in one order that gives each
 *   surface today's order (`PDF_GATES`).
 *
 * Types and names only, and none of React's.
 */
import {
  type CancelRegistry,
  createCancelRegistry,
  type HandlerGate,
  type Refusal,
  type Unregister,
} from '../../../../runtime/core/registries'
import type { PdfAppGateSurface, PdfAppRuntime } from '../core'

// ── Activities ──────────────────────────────────────────

/** Every activity id. Each is running while its getter returns true. */
export const PDF_ACTIVITY_IDS = [
  /** The `tool` state is neither `'select'` nor `'pan'` (`tool !== 'select'` is this or `pan`). */
  'tool-state',
  /** `tool === 'pan'`. */
  'pan',
  /** `!!toolHost.toolId` (null while there is no `toolContext`). */
  'hosted-tool',
  /**
   * `liveAgentTool()` returns a tool: `toolHost.current()` unless it is Select text (or, with no
   * `toolHost.current`, the render's `agentTool`). The modify session is `modify:live`.
   */
  'hosted-tool:live',
  /** `toolHost.busy` (unfinished input), live. */
  'hosted-tool:busy',
  /** `toolHost.toolId === PDF_SELECT_TEXT_TOOL_ID`. */
  'select-text',
  /** Select text with a null `toolHost.state` (`!selectTextState` is true for it). */
  'select-text:stateless',
  'inspect',
  /** The Hide similar tool id. */
  'hide-similar',
  /** `!!hideSimilarState` (P16 `hideSimilarRuns`). */
  'hide-similar:state',
  /**
   * The snap host's tool (P3): a hosted tool other than Select text, Inspect, Hide similar and a
   * resting Edit form.
   */
  'drawing-tool',
  /** `toolHost.toolId === PDF_EDIT_FORM_TOOL_ID` (P9 `formRuns`). */
  'form',
  /** `formRuns && formSessionRests(formState)`. */
  'form:rests',
  /** `toolHost.toolId === PDF_FILL_AREA_TOOL_ID` (`fillRuns`). */
  'fill-area',
  /** `toolHost.toolId === PDF_EDIT_SKETCH_TOOL_ID`. */
  'edit-sketch',
  /** `toolSketch` is an object with `'machine'` (a measure's sketch run). */
  'sketch-machine',
  /** `toolHost.toolId` starts with `pdf-measure` or `pdf-calibrate`, or is `pdf-scale-region`. */
  'measure-tool',
  /** `!!modifyState.session` (render). */
  'modify',
  /** `modifyStore.get().session?.tool` (live). */
  'modify:live',
  /** `painter.active` (render). */
  'painter',
  /** `pdfFormatPainter().get().active` (live). */
  'painter:live',
  /** `pdfPipetteStore.get().request` (live). */
  'pipette',
  /** `textEditing`. */
  'text-edit',
  /** `actionState.editingGroup`. */
  'group-edit',
  'region-review',
  /** `regionReview.state.open && regionReview.state.showEdges`. */
  'region-review:edges',
  'room-review',
  'takeoff-review',
  'copy-review',
  /** `!!activeStitch`. */
  'stitch',
  /** `stitchReading !== null` (P17). */
  'stitch-reading',
  /** `drawingIndexOpen`. */
  'drawing-index:open',
  /** `showDrawingIndex`. */
  'drawing-index:shown',
  /** `liveOverlay.on`. */
  'overlay:live',
  /** `liveOverlayOn(liveOverlayState.state)`. */
  'overlay:live-state',
  /** `liveOverlayState.wanted`. */
  'overlay:wanted',
  /** `!!revisionOverlayState`. */
  'overlay:revision',
  /** `!!overlayRows`. */
  'overlay:rows',
  /** `showModelOnSheet`. */
  'model-on-sheet',
  /** `levelsInProject`. */
  'levels-in-project',
  /** `inspectHold.stays`. */
  'inspect-hold',
  /** `!!chestHosted.current && oneOff?.tool === chestHosted.current` (P16, Q3.12). */
  'chest',
  /** `!!focusRunConditionId` (P16 `takeoffRunning`). */
  'takeoff-focus',
  /** A `[role="dialog"], [role="menu"]` in any app window (a DOM query, live). */
  'dialog-or-menu',
  // P13's seven dialogs, by their state.
  'export-dialog',
  'header-footers-dialog',
  'detect-rooms-dialog',
  'calibrate-request',
  'copy-scale-request',
  'copy-takeoff-request',
  'detect-request',
  /** `selected.ids.length > 0`. */
  'selection',
  /** `hiddenDrawing.entries.length > 0`. */
  'hidden-drawing',
  /** `!!pendingLinkPlace.current` (a live ref). */
  'link-place-pending',
  /** `!!levels.jumpedTo`. */
  'levels-jump',
] as const

export type PdfActivityId = (typeof PDF_ACTIVITY_IDS)[number]

type Ids = readonly PdfActivityId[]

/**
 * The predicates, each as the ids it asks about, in the order its terms are written today
 * (`anyRunning` stops at the first that runs). A list named `…_BUSY_ACTIVITIES` is the negation:
 * the predicate holds while none of them runs.
 */

/** P1 `toolRuns`. Pan is at rest here (PA-5 owner question Q3.1). */
export const TOOL_RUNS_ACTIVITIES = ['tool-state', 'modify'] as const satisfies Ids

/** P2 `sketchRuns`. */
export const SKETCH_RUNS_ACTIVITIES = [
  'fill-area',
  'edit-sketch',
  'sketch-machine',
] as const satisfies Ids

/**
 * P3 `drawingHost.active`, the snap host. Edit form at rest is idle only here (PA-5 owner
 * question Q3.8).
 */
export const SNAP_HOST_ACTIVITIES = ['drawing-tool'] as const satisfies Ids

/**
 * P4 `drawingToolRuns`: no modify session (PA-5 owner question Q3.5); a stateless Select text
 * counts, as `!selectTextState` reads it.
 */
export const DRAWING_TOOL_RUNS_ACTIVITIES = [
  'drawing-tool',
  'form:rests',
  'select-text:stateless',
] as const satisfies Ids

/**
 * P5 `agentTool` (render; truthy): leaves out Inspect and Hide similar (PA-5 owner question
 * Q3.3). The tool id itself is the root's.
 */
export const AGENT_TOOL_ACTIVITIES = [
  ...DRAWING_TOOL_RUNS_ACTIVITIES,
  'modify',
] as const satisfies Ids

/**
 * P6 `liveAgentTool()` (live; truthy): counts Inspect and Hide similar (PA-5 owner question
 * Q3.3).
 */
export const LIVE_AGENT_TOOL_ACTIVITIES = ['hosted-tool:live', 'modify:live'] as const satisfies Ids

/**
 * P7 the agent's `busy` and `activeTool`: only the agent counts a text edit (PA-5 owner question
 * Q3.6).
 */
export const AGENT_BUSY_ACTIVITIES = [
  ...LIVE_AGENT_TOOL_ACTIVITIES,
  'text-edit',
] as const satisfies Ids

/** P7 `endActiveTool` refuses while one of these runs (`textEditing` first, then `running.busy`). */
export const AGENT_END_REFUSED_ACTIVITIES = ['text-edit', 'hosted-tool:busy'] as const satisfies Ids

/** P8 `measureToolRuns`. */
export const MEASURE_TOOL_RUNS_ACTIVITIES = [
  'measure-tool',
  'fill-area',
  'edit-sketch',
] as const satisfies Ids

/** P9 `formRuns`. */
export const FORM_RUNS_ACTIVITIES = ['form'] as const satisfies Ids

/** P10 `runningCommandRef.runs`. */
export const RUNNING_COMMAND_ACTIVITIES = [
  ...SKETCH_RUNS_ACTIVITIES,
  ...FORM_RUNS_ACTIVITIES,
] as const satisfies Ids

/**
 * P11 `atRest` (the select-modifier cursor) is `!anyRunning(…)`. Pan and the painter count
 * (PA-5 owner questions Q3.1, Q3.2); the `tool` state, not only the hosted tool (Q3.4).
 */
export const AT_REST_BUSY_ACTIVITIES = [
  'tool-state',
  'pan',
  'hosted-tool',
  'modify',
  'painter',
] as const satisfies Ids

/**
 * P12 `countItemsOpen.selectTool` is `!anyRunning(…)`. Pan counts, the painter does not (PA-5
 * owner questions Q3.1, Q3.2).
 */
export const ITEM_MODE_BUSY_ACTIVITIES = [
  'tool-state',
  'pan',
  'hosted-tool',
  'modify',
] as const satisfies Ids

/**
 * P13 `selectedPagesShown`: seven dialogs by their state; the quiet page change asks the DOM
 * instead (PA-5 owner question Q3.9).
 */
export const SELECTED_PAGES_SHOWN_ACTIVITIES = [
  'export-dialog',
  'header-footers-dialog',
  'detect-rooms-dialog',
  'calibrate-request',
  'copy-scale-request',
  'copy-takeoff-request',
  'detect-request',
] as const satisfies Ids

/**
 * P14 `inspectHold.canHold()` is `hasActiveDocument && !boardShown && !noSheets &&
 * !anyRunning(…)` (those three are the root's conditions, not activities). Pan is at rest (PA-5
 * owner question Q3.1); the painter and the pipette are read live (Q3.2); of the review strips
 * only the region review's edges refuse (Q3.11).
 */
export const CAN_HOLD_BUSY_ACTIVITIES = [
  'tool-state',
  'modify',
  'hosted-tool',
  'painter:live',
  'pipette',
  'region-review:edges',
] as const satisfies Ids

/**
 * P15 `useDrawingIndex.enabled` (13 terms). Fill area counts, the Paint bucket does not (PA-5
 * owner question Q3.10).
 */
export const DRAWING_INDEX_ENABLED_ACTIVITIES = [
  'levels-in-project',
  'overlay:live-state',
  'overlay:wanted',
  'overlay:rows',
  'drawing-index:open',
  'drawing-index:shown',
  'model-on-sheet',
  'region-review',
  'room-review',
  'takeoff-review',
  'fill-area',
  'inspect',
  'inspect-hold',
] as const satisfies Ids

/** P16 `hideSimilarRuns`. */
export const HIDE_SIMILAR_RUNS_ACTIVITIES = ['hide-similar:state'] as const satisfies Ids
/** P16 `chestRunning` (it reads a ref during render: PA-5 owner question Q3.12). */
export const CHEST_RUNNING_ACTIVITIES = ['chest'] as const satisfies Ids
/** P16 `takeoffRunning`. */
export const TAKEOFF_RUNNING_ACTIVITIES = ['takeoff-focus'] as const satisfies Ids

/** P17 `stitchReading !== null`. */
export const STITCH_READING_ACTIVITIES = ['stitch-reading'] as const satisfies Ids

/**
 * P18 `findEscapeBusy`. Only it counts group edit (PA-5 owner question Q3.7); it counts the
 * painter (Q3.2) and reads the hosted tool, not the `tool` state (Q3.4).
 */
export const FIND_ESCAPE_ACTIVITIES = [
  'hosted-tool',
  'modify',
  'painter',
  'group-edit',
] as const satisfies Ids

/**
 * P19 `quietPageChangeRef`: quiet when terms 1 to 4 hold (the root's: the presentation, the
 * workspace, the layout, not paged) and `!anyRunning(…)` (terms 5 to 17, in order, so the DOM
 * query stays last). The painter and a text edit do not count (PA-5 owner questions Q3.2, Q3.6);
 * any dialog or menu does (Q3.9). The "standalone" follow-up stays the root's.
 */
export const QUIET_PAGE_CHANGE_BUSY_ACTIVITIES = [
  'levels-jump',
  'drawing-index:open',
  'drawing-index:shown',
  'stitch',
  'overlay:live',
  'overlay:wanted',
  'overlay:revision',
  'hosted-tool',
  'modify',
  'selection',
  'hidden-drawing',
  'link-place-pending',
  'dialog-or-menu',
] as const satisfies Ids

/** The getters by id: each returns whether its activity runs now. */
export type PdfActivityInputs = Partial<Record<PdfActivityId, () => boolean>>

/**
 * Registers (or rebinds in place) an activity per getter of `inputs`; an id with no getter is not
 * running. Safe on every render. Returns the removal of these ids.
 */
export function registerPdfActivities(
  runtime: Pick<PdfAppRuntime, 'registries'>,
  inputs: PdfActivityInputs,
): Unregister {
  const off = Object.entries(inputs).map(([id, running]) =>
    runtime.registries.activity.bind({ id, running: running as () => boolean }),
  )
  return () => {
    for (const unregister of off) unregister()
  }
}

// ── Cancel steps ───────────────────────────────────────────────────────

/**
 * `startTool(id, run)`'s resets after its gates pass, in order: the external stores first (the
 * painter, then the selection, which notify at once), then the batched React setters.
 */
export const START_TOOL_STEPS = [
  'painter.end',
  /** Skipped when the run `keepsSelection`. */
  'selection.clear',
  'scaleRegion.clear',
  'countPoints.clear',
  'holePicks.clear',
  'edgePicks.clear',
  'oneOff.set',
  'labelRun.clearFont',
  'labelRun.clearText',
  'tool.set',
] as const

/**
 * `endTool()` (to `'select'`) and `toolDone()` (to `oneOff?.returnTo ?? 'select'`). It keeps the
 * count points, the picks, the label run and the painter (PA-5 owner question Q4.1).
 */
export const END_TOOL_STEPS = ['oneOff.clear', 'tool.set'] as const

/**
 * The resets on `activePresentationId` (`followedPresentationId`), in declaration order. They keep
 * Pan, the count points, the picks and the selection (PA-5 owner question Q4.2), and key on
 * another tab change than the sidebar's (`activeTabId`, Q4.4). `form.endIfOtherDocument` runs on
 * `(formRuns, activeId)` and the sidebar steps on `activeTabId`: neither is in this list.
 */
export const TAB_CHANGE_STEPS = [
  'oneOff.clear',
  'tool.toSelectKeepingPan',
  'scaleRegion.clear',
  'painter.end',
] as const

export type StartToolStep = (typeof START_TOOL_STEPS)[number]
export type EndToolStep = (typeof END_TOOL_STEPS)[number]
export type TabChangeStep = (typeof TAB_CHANGE_STEPS)[number]

export interface PdfStartToolContext<Tool extends string = string, Run = unknown> {
  readonly tool: Tool
  readonly run: Run | null
  /** `run?.keepsSelection`: `selection.clear` does not run. */
  readonly keepsSelection: boolean
}

export interface PdfEndToolContext<Tool extends string = string> {
  /** `'select'` for `endTool`, `oneOff?.returnTo ?? 'select'` for `toolDone`. */
  readonly to: Tool
}

export interface PdfCancelGroups<Tool extends string = string, Run = unknown> {
  startTool: PdfStartToolContext<Tool, Run>
  endTool: PdfEndToolContext<Tool>
  tabChange: undefined
}

export type PdfCancelGroup = keyof PdfCancelGroups

/** The steps of each list, by name; a step takes its list's context. */
export interface PdfCancelSteps<Tool extends string = string, Run = unknown> {
  startTool: Record<StartToolStep, (context: PdfStartToolContext<Tool, Run>) => void>
  endTool: Record<EndToolStep, (context: PdfEndToolContext<Tool>) => void>
  tabChange: Record<TabChangeStep, () => void>
}

const CANCEL_ORDER: { readonly [G in PdfCancelGroup]: readonly string[] } = {
  startTool: START_TOOL_STEPS,
  endTool: END_TOOL_STEPS,
  tabChange: TAB_CHANGE_STEPS,
}

interface CancelGroup {
  readonly registry: CancelRegistry
  /** The context of the run in progress, read by the bound steps. */
  context: unknown
}

const cancelGroups = new WeakMap<object, Record<PdfCancelGroup, CancelGroup>>()

function groupsOf(runtime: object): Record<PdfCancelGroup, CancelGroup> {
  let groups = cancelGroups.get(runtime)
  if (!groups) {
    const group = (name: PdfCancelGroup): CancelGroup => {
      const registry = createCancelRegistry()
      registry.reserve(CANCEL_ORDER[name])
      return { registry, context: undefined }
    }
    groups = {
      startTool: group('startTool'),
      endTool: group('endTool'),
      tabChange: group('tabChange'),
    }
    cancelGroups.set(runtime, groups)
  }
  return groups
}

/**
 * Binds the steps of the three lists (in place, keeping the order of `START_TOOL_STEPS` and its
 * kin whatever the key order of `steps`). Safe on every render. Returns their removal.
 */
export function registerPdfCancelSteps<Tool extends string, Run>(
  runtime: PdfAppRuntime,
  steps: PdfCancelSteps<Tool, Run>,
): Unregister {
  const groups = groupsOf(runtime)
  const off: Unregister[] = []
  for (const name of Object.keys(CANCEL_ORDER) as PdfCancelGroup[]) {
    const group = groups[name]
    const byName = steps[name] as Record<string, (context: unknown) => void>
    // After an unregister the positions are gone; reserve them again before binding.
    group.registry.reserve(CANCEL_ORDER[name])
    for (const step of CANCEL_ORDER[name]) {
      const run = byName[step]
      if (!run) continue
      off.push(
        group.registry.bind(step, () => {
          const context = group.context as Partial<PdfStartToolContext>
          if (name === 'startTool' && step === 'selection.clear' && context.keepsSelection) return
          run(group.context)
        }),
      )
    }
  }
  return () => {
    for (const unregister of off) unregister()
  }
}

/** Runs one list's steps in order with `context`; returns the names that ran. */
export function runPdfCancelSteps<G extends PdfCancelGroup, Tool extends string, Run>(
  runtime: PdfAppRuntime,
  group: G,
  ...context: PdfCancelGroups<Tool, Run>[G] extends undefined ? [] : [PdfCancelGroups<Tool, Run>[G]]
): string[] {
  const entry = groupsOf(runtime)[group]
  const previous = entry.context
  entry.context = context[0]
  try {
    const ran = entry.registry.cancelAll()
    const skipped =
      group === 'startTool' && (context[0] as PdfStartToolContext | undefined)?.keepsSelection
    return skipped ? ran.filter((step) => step !== 'selection.clear') : ran
  } finally {
    entry.context = previous
  }
}

// ── Handler gates ──────────────────────────────────────────────────────

/**
 * The gates in registration order. Filtered by surface this is today's order on each:
 * - `start-tool`: modify session (G1), view-only (G2), reviewer (G3);
 * - `handler` (toolbar, menus, ribbon): view-only, then the board key route;
 * - `action` (`resolveActions`, `resolveToolbar`, `liveNavigationSources.read`): view-only;
 * - `key`: the board key route, then the session keys (the key path's other steps stay its own,
 *   pinned in PA-6g); keys do not pass the view-only gate (PA-5 owner question Q5.1);
 * - `command` (the runtime's command branches): Edit form, then sketch, then the board tab.
 */
export const PDF_GATES = [
  'modify-session',
  'view-only',
  'reviewer',
  'board-key-route',
  'session-keys',
  'form-running',
  'sketch-running',
  'board-tab',
] as const

export type PdfGate = (typeof PDF_GATES)[number]

/** The surfaces each gate applies to. */
export const PDF_GATE_SURFACES: { readonly [G in PdfGate]: readonly PdfAppGateSurface[] } = {
  'modify-session': ['start-tool'],
  'view-only': ['start-tool', 'handler', 'action'],
  reviewer: ['start-tool'],
  'board-key-route': ['handler', 'key'],
  'session-keys': ['key'],
  'form-running': ['command'],
  'sketch-running': ['command'],
  'board-tab': ['command'],
}

/** The commands Edit form takes while it runs (8 entries). */
export const FORM_RUNNING_COMMANDS = [
  'edit.delete',
  'edit.cut',
  'edit.copy',
  'edit.paste',
  'edit.selectAll',
  'edit.modify',
  'edit.formatPainter',
  'nudgeSelection',
] as const

/** The commands a sketch session takes while it runs (6 entries). */
export const SKETCH_RUNNING_COMMANDS = [
  'edit.modify',
  'edit.sketchMode',
  'edit.sketchPoints',
  'edit.simplify',
  'measure.tool(pdf-measure)',
  'nudgeSelection',
] as const

/** The commands a board tab takes while it is active (6 branches). */
export const BOARD_TAB_COMMANDS = [
  'history.undo',
  'history.redo',
  'view.zoomBy',
  'view.fitPage',
  'view.fitWidth',
  'view.zoomTo',
] as const

/**
 * What the gates read. A gate's refusal is a message, `''` to refuse silently, or null. On the
 * `command` surface and for the board key route a refusal means "taken": the gate's owner runs
 * the command instead of the default path (the root reads `refusal(…).gate`).
 */
export interface PdfGateInputs {
  viewOnly: {
    /** The session's `editRefusal`, or null when the PDF is editable. */
    editRefusal(): string | null
    /** `pdfViewOnlyAllows(id)`. */
    allows(id: string): boolean
    /** `startTool`'s own allow list (Select, Pan, Select text, Hide similar). */
    startToolAllows(toolId: string): boolean
    /**
     * The menus' `refusedReason`, which can differ from `editRefusal` (PA-5 owner question
     * Q5.2).
     */
    refusedReason(): string
    /** `toast.error(editRefusal)` (the handlers and `startTool`). */
    report(refusal: string): void
  }
  reviewer: {
    /** `session.reviewer(activeId)` or the project's `cloudReviewerReason`, or null. */
    reason(): string | null
    /** `reviewerAllowsTool(id, PDF_MARKUP_TOOLS)` or the tool writes nothing. */
    allows(toolId: string): boolean
    report(refusal: string): void
  }
  /**
   * Whether `boardKeyRoute(state, id)` returns a board command (`actionState` on `handler`, the
   * live navigation state on `key`).
   */
  boardRoutes(id: string, surface: 'handler' | 'key'): boolean
  sessionKeys: {
    /** The session route's refusal of a key (`pdfKeyLive` / `pdfSessionKeys(state).route`). */
    refusal(id: string): Refusal
    /** The one `pdf-session-key` toast. */
    report(refusal: string): void
  }
  /** `!!activeBoardId`. */
  boardTab(): boolean
}

/**
 * Binds the eight gates in `PDF_GATES` order. The modify session, Edit form and sketch gates read
 * the activities (`modify`, `FORM_RUNS_ACTIVITIES`, `SKETCH_RUNS_ACTIVITIES`), so those must be
 * registered. Safe on every render. Returns their removal.
 */
export function registerPdfGates(runtime: PdfAppRuntime, inputs: PdfGateInputs): Unregister {
  const { activity, handlerGates } = runtime.registries
  const takes =
    (commands: readonly string[]) =>
    (id: string): Refusal =>
      commands.includes(id) ? '' : null
  const gates: { readonly [G in PdfGate]: Omit<HandlerGate<PdfAppGateSurface>, 'surfaces'> } = {
    'modify-session': {
      active: () => activity.anyRunning(['modify'] satisfies Ids),
      refusal: () => '',
    },
    'view-only': {
      active: () => !!inputs.viewOnly.editRefusal(),
      refusal(id, surface) {
        const refusal = inputs.viewOnly.editRefusal()
        if (!refusal) return null
        if (surface === 'start-tool') return inputs.viewOnly.startToolAllows(id) ? null : refusal
        if (inputs.viewOnly.allows(id)) return null
        return surface === 'action' ? inputs.viewOnly.refusedReason() : refusal
      },
      report: (refusal) => inputs.viewOnly.report(refusal),
    },
    reviewer: {
      active: () => !!inputs.reviewer.reason(),
      refusal: (id) => (inputs.reviewer.allows(id) ? null : inputs.reviewer.reason()),
      report: (refusal) => inputs.reviewer.report(refusal),
    },
    'board-key-route': {
      active: () => true,
      refusal: (id, surface) =>
        (surface === 'handler' || surface === 'key') && inputs.boardRoutes(id, surface) ? '' : null,
    },
    'session-keys': {
      active: () => true,
      refusal: (id) => inputs.sessionKeys.refusal(id),
      report: (refusal) => inputs.sessionKeys.report(refusal),
    },
    'form-running': {
      active: () => activity.anyRunning(FORM_RUNS_ACTIVITIES),
      refusal: takes(FORM_RUNNING_COMMANDS),
    },
    'sketch-running': {
      active: () => activity.anyRunning(SKETCH_RUNS_ACTIVITIES),
      refusal: takes(SKETCH_RUNNING_COMMANDS),
    },
    'board-tab': {
      active: () => inputs.boardTab(),
      refusal: takes(BOARD_TAB_COMMANDS),
    },
  }
  const off = PDF_GATES.map((name) =>
    handlerGates.bind(name, { ...gates[name], surfaces: PDF_GATE_SURFACES[name] }),
  )
  return () => {
    for (const unregister of off) unregister()
  }
}
