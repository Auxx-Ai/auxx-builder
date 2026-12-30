/**
 * The sketch machine core: pure routing between the drawing tools, the grips, the session modify
 * tools, the sketch dimension tool and an optional edit session, with Draw offset on every drawing
 * tool's output. It holds no design record: the session it drives is the core session
 * (`./session.ts`) with whatever layer its consumer adds, reached through `SketchMachineSessionOps`
 * (`createSketchMachineCore`). The builder's machine (`../controller.ts`) is this core with its
 * design layer (lock intents, slope edges); the PDF's Edit sketch runs it with no layer
 * (`PLAIN_SKETCH_MACHINE`).
 */
import type { SketchChain } from '../../../geometry/sketch'
import { SketchEditError } from '../../../geometry/sketch'
import {
  isRadialSketchDimensionKind,
  savedDimensionTextOffset,
  type SketchDimension,
} from '../../../model/sketch'
import {
  initialSketchDimensionTool,
  outsideLineResolver,
  isSketchDimensionToolState,
  SKETCH_DIMENSION_TOOL,
  type SketchDimensionToolEvent,
  sketchDimensionToolBusy,
  sketchDimensionToolReducer,
  type SketchDimensionToolState,
  withSketchDimensionKind,
} from '../dimension-tool'
import type { DimensionToolKind } from '../../dimension-tool-kinds'
import {
  driveSketchDimension,
  flipSketchDimension,
  mergeSketchDimensions,
  SKETCH_DIMENSION_MESSAGES,
  splitSketchDimension,
} from '../dimensions'
import {
  type GripEditEvent,
  type GripEditState,
  gripEditReducer,
  initialGripEdit,
  type SketchChainEdit,
} from '../grip-edit'
import type { SketchPolicy, SketchToolKind } from '../policy'
import {
  coreSessionAddOutput,
  coreSessionApply,
  coreSessionSetDimensions,
  createCoreSession,
  PLAIN_SKETCH_LAYER,
  type SketchCoreSession,
} from './session'
import {
  DEFAULT_ROOF_LINE_KIND,
  flippedRoofLineKind,
  roofLineRegionStep,
  type RoofLineKind,
  type RoofLineRegionStep,
} from '../roof-lines'
import {
  DEFAULT_SKETCH_REGION_MODE,
  flippedSketchRegionMode,
  type SketchRegionMode,
  sketchRegionModeOffered,
  sketchRegionStep,
} from './shape-mode'
import {
  initialModifyTool,
  isSketchModifyTool,
  modifyToolBusy,
  modifyToolSelecting,
  quarterTurnSelection,
  type SketchModifyEvent,
  sketchModifyReducer,
  type SketchModifyState,
  type SketchModifyToolKind,
} from '../modify-tools'
import type { SketchSelection, SketchSelectionModifier } from '../grip-edit'
import type { SnapSketchPointer } from '../chain-tool'
import {
  captureLastClosedChain,
  machineCanReopenLastClosedChain,
  machineReopenLastClosedChain,
  withoutLastClosedChain,
  type LastClosedChain,
} from './reopen-chain'
import {
  sketchDimensionClickIds,
  sketchDimensionSlidePlacements,
  sketchDimensionStringPlacements,
  sketchDimensionWitnessRepick,
} from './dimension-placements'
import {
  labelFieldKey,
  machineClickDimension,
  machineContinueDimension,
  machineSelectDimension,
  machineSelectDimensions,
  machineSelectDimensionString,
  machineSelectedDimension,
  machineSelectedDimensionIds,
  machineSplitDimension,
  SKETCH_DIMENSION_FLIP_MESSAGE,
  SKETCH_DIMENSION_LABEL_KEYS,
  SKETCH_DIMENSION_MISSING_MESSAGE,
  SKETCH_DIMENSION_WITNESS_MESSAGE,
  withDimensionSelection,
  type SketchDimensionCommand,
  type SketchDimensionIntentChange,
  type SketchDimensionLabelFields,
} from './machine-dimensions'
export {
  machineCanReopenLastClosedChain,
  machineClickDimension,
  machineContinueDimension,
  machineReopenLastClosedChain,
  machineSelectDimension,
  machineSelectDimensions,
  machineSelectDimensionString,
  machineSelectedDimension,
  machineSelectedDimensionIds,
  machineSplitDimension,
  SKETCH_DIMENSION_FLIP_MESSAGE,
  SKETCH_DIMENSION_MISSING_MESSAGE,
  SKETCH_DIMENSION_WITNESS_MESSAGE,
  sketchDimensionClickIds,
  sketchDimensionSlidePlacements,
  sketchDimensionStringPlacements,
  sketchDimensionWitnessRepick,
  type SketchDimensionCommand,
  type SketchDimensionIntentChange,
  type SketchDimensionLabelFields,
}
import type { SketchToolEnv, SketchToolOutput } from '../tool-types'
import {
  type SketchApplyFixesOptions,
  type SketchFixKind,
  type SketchFixPlan,
  sketchFixPlan,
  sketchLandOnLooseEnd,
  sketchRunFixes,
} from './fix-plan'
import {
  type SketchCloseGapsOptions,
  sketchChainSelection,
  sketchCloseGaps,
  sketchCloseGapsPlan,
  sketchConnectPlan,
  type SketchGap,
  type SketchMergeOptions,
  sketchMergePoints,
  type SketchPointNoun,
  sketchSegmentBetween,
} from './points'
import {
  DRAW_OFFSET_OFF,
  type DrawOffsetOptions,
  drawOffsetOutput,
  drawOffsetPreview,
} from '../draw-offset'
import {
  initialSketchTool,
  type SketchToolEvent,
  sketchToolBusy,
  sketchToolReducer,
  type SketchToolState,
} from '../tools'

/** How the axis line of a session is set: drawn with two points, or an edge picked. */
export type SketchAxisMode = 'draw' | 'pick'

/**
 * 'modify' = no tool; grips edit the chains. The modify tools (Move, Copy, Array, Rotate, Scale,
 * Align, Trim, Offset) run only inside an edit session, on its selection and working chains, as does the
 * dimension tool (`./dimension-tool`), on its working chains and dimensions.
 */
export type SketchActiveTool =
  | SketchToolKind
  | SketchModifyToolKind
  | typeof SKETCH_DIMENSION_TOOL
  | 'modify'

export interface SketchCoreMachine<S extends SketchCoreSession = SketchCoreSession> {
  tool: SketchActiveTool
  /** The running drawing tool, session modify tool or dimension tool; null in Modify. */
  toolState: SketchToolState | SketchModifyState | SketchDimensionToolState | null
  grip: GripEditState
  session: S | null
  /**
   * The sketch dimensions selected together in Modify (continuous dimensions: Shift/Ctrl picks,
   * Select string), the last picked last. It counts only while it ends with `grip.dimensionId`,
   * the one the Inspector edits; otherwise that one is selected alone
   * (`machineSelectedDimensionIds`).
   */
  dimensionIds?: readonly string[]
  /**
   * Draw offset (the bar's Offset switch and distance, Space's flip): applied to every drawing
   * tool's output (`drawOffsetOutput`); absent: off. Set by `draw-offset-options`, never saved.
   */
  drawOffset?: DrawOffsetOptions
  /**
   * The session bar's Mode (`./shape-mode.ts`), held for the session; absent: Separate. Only
   * sessions whose policy offers it (`sketchRegionModeOffered`) read it.
   */
  regionMode?: SketchRegionMode
  /** Roof sketch line kind: Outline, Opening, Courtyard, Wall line, Break. */
  roofLineKind?: RoofLineKind
  /** ⌘/Ctrl held in the last pointer sample: a shape that closes now takes the other mode. */
  regionHeld?: boolean
  /**
   * A chain just closed by the Line (`chain`) tool in this session: held while the tool sits idle
   * right after closing so Backspace or sketch Undo reopens it with the closing segment removed
   * instead of doing nothing or deleting the whole loop.
   */
  lastClosedChain?: LastClosedChain<S>
}

/**
 * Events of the running tool: the drawing tools' events and Array's, Offset's and Mirror's options,
 * Align's and Trim's Repeat switch (TU-LINE-4) and Trim's Single switch; `draw-offset-options`
 * merges the draw offset options into the machine's (taken with or without a running tool).
 */
export type SketchMachineToolEvent =
  | SketchToolEvent
  | { type: 'draw-offset-options'; options: Partial<DrawOffsetOptions> }
  /** The bar's Mode (`regionMode`), taken with or without a running tool. */
  | { type: 'region-mode'; mode: SketchRegionMode }
  /** Roof sketch line kind (RSL1), taken with or without a running tool. */
  | { type: 'roof-line-kind'; kind: RoofLineKind }
  /** ⌘/Ctrl pressed or released without a pointer move (`regionHeld`). */
  | { type: 'region-held'; held: boolean }
  | Extract<
      SketchModifyEvent,
      {
        type:
          | 'array-options'
          | 'copy-options'
          | 'offset-options'
          | 'mirror-options'
          | 'repeat-options'
          | 'trim-options'
      }
    >

export interface SketchMachineContext {
  mode: 'draw' | 'session'
  policy: SketchPolicy
  newVertexId: () => string
  newChainId: () => string
  /** Draw mode: grip-editable chains (for example a selected record). */
  chains: readonly SketchChain[]
  /** Level the sketched record belongs to (wave 5, filled by APP-31); absent = base level. */
  levelId?: string
  /**
   * The endpoint snap distance at the current zoom, sketch-plane mm: a placed point or picked line
   * end this close to a loose end lands exactly on it. Absent or 0: no landing.
   */
  landingSnapMm?: number
}

export interface SketchCoreMachineStep<S extends SketchCoreSession = SketchCoreSession> {
  machine: SketchCoreMachine<S>
  /** Draw mode: a finished output for the consumer to commit. */
  output?: SketchToolOutput
  /** Draw mode: a grip edit for the consumer to commit. */
  edit?: SketchChainEdit
  /** Draw mode: the drawing ended (session mode never exits on its own). */
  exit?: 'finished' | 'canceled'
  error: string
}

export const IDLE_SKETCH_MACHINE: SketchCoreMachine<never> = Object.freeze({
  tool: 'modify',
  toolState: null,
  grip: initialGripEdit(),
  session: null,
}) as SketchCoreMachine<never>

/** True while the running tool holds unfinished input (a placed point, a picked base or line). */
export const machineToolBusy = (machine: SketchCoreMachine): boolean =>
  !!machine.toolState &&
  (isSketchDimensionToolState(machine.toolState)
    ? sketchDimensionToolBusy(machine.toolState)
    : isModifyToolState(machine.toolState)
      ? modifyToolBusy(machine.toolState)
      : sketchToolBusy(machine.toolState))

/** The running dimension tool's state, or null. */
export const dimensionToolState = (machine: SketchCoreMachine): SketchDimensionToolState | null =>
  isSketchDimensionToolState(machine.toolState) ? machine.toolState : null

/** Whether the session offers sketch dimensions (`SketchPolicy.dimensions`, on when absent). */
export const machineDimensions = (machine: SketchCoreMachine): boolean =>
  !!machine.session && machine.session.policy.dimensions !== false

/** Whether a tool state is one of the session modify tools (not a drawing tool). */
export const isModifyToolState = (
  state: SketchCoreMachine['toolState'],
): state is SketchModifyState => !!state && isSketchModifyTool(state.tool)

/** The running session modify tool's state, or null. */
export const modifyToolState = (machine: SketchCoreMachine): SketchModifyState | null =>
  isModifyToolState(machine.toolState) ? machine.toolState : null

/**
 * Whether the session's own selection gestures act now (clicks, Shift/Ctrl picks, marquee): in
 * Modify, and in a modify tool's selection step.
 */
export const machineSelecting = (machine: SketchCoreMachine): boolean => {
  if (!machine.toolState) return true
  return isModifyToolState(machine.toolState) && modifyToolSelecting(machine.toolState)
}

/** The chains to show: a modify tool's or a grip drag's proposal, else the working chains. */
export const machinePreview = (machine: SketchCoreMachine): SketchChain[] | null =>
  modifyToolState(machine)?.preview ?? machine.grip.preview

/**
 * The proposal a session shows in place of its working chains: `machinePreview`, except Offset's,
 * which leaves the working chains, fill, locks and dimensions as they are until the click and is
 * drawn dashed over them (`modifyOverlay`'s `result`; SOF13, TG8).
 */
export const machineShownPreview = (machine: SketchCoreMachine): SketchChain[] | null =>
  modifyToolState(machine)?.tool === 'offset' ? null : machinePreview(machine)

export const machineChains = <S extends SketchCoreSession>(
  machine: SketchCoreMachine<S>,
  context: SketchMachineContext,
) => (machine.session ? machine.session.chains : context.chains)

/** The machine's draw offset options (off when it holds none). */
export const machineDrawOffset = (machine: SketchCoreMachine): DrawOffsetOptions =>
  machine.drawOffset ?? DRAW_OFFSET_OFF

/**
 * Whether Space flips the draw offset side now: the switch is on and a drawing tool that offsets
 * by drawing direction or winding runs (Line, Rectangle, Circle, Arc, Spline; not Ellipse, the pick tools,
 * the axis tools, the modify tools or the dimension tool, nor Modify).
 */
export function machineCanFlipDrawOffset(machine: SketchCoreMachine): boolean {
  const state = machine.toolState
  if (!machine.drawOffset?.on || !state) return false
  if (isModifyToolState(state) || isSketchDimensionToolState(state)) return false
  if (state.tool === 'chain') return !state.axis
  return (
    state.tool === 'rectangle' ||
    state.tool === 'circle' ||
    state.tool === 'arc' ||
    state.tool === 'spline'
  )
}

/** Space while drawing: the draw offset side flips (the same machine when it does not apply). */
export function machineFlipDrawOffset<M extends SketchCoreMachine>(machine: M): M {
  if (!machineCanFlipDrawOffset(machine)) return machine
  const options = machineDrawOffset(machine)
  return { ...machine, drawOffset: { ...options, flipped: !options.flipped } }
}

/** The draw offset preview of the running drawing tool (`drawOffsetPreview`), or null. */
export const machineDrawOffsetPreview = (machine: SketchCoreMachine) =>
  machine.toolState &&
  !isModifyToolState(machine.toolState) &&
  !isSketchDimensionToolState(machine.toolState)
    ? drawOffsetPreview(machine.toolState, machine.drawOffset)
    : null

/** Whether the machine's session offers the Mode field (Separate, Add, Subtract; `sketchRegionModeOffered`). */
export const machineRegionModeOffered = (machine: SketchCoreMachine): boolean =>
  !!machine.session && sketchRegionModeOffered(machine.session.policy)

/** The Mode held for the session (the bar's value without ⌘/Ctrl): Separate unless set. */
export const machineRegionMode = (machine: SketchCoreMachine): SketchRegionMode =>
  machine.regionMode ?? DEFAULT_SKETCH_REGION_MODE

/** The Roof line kind held for a roof sketch session (RSL1): Outline unless set. */
export const machineRoofLineKind = (machine: SketchCoreMachine): RoofLineKind =>
  machine.roofLineKind ?? DEFAULT_ROOF_LINE_KIND

/** The Roof line kind a shape closing now takes: Outline ↔ Opening while ⌘/Ctrl is down. */
export const machineEffectiveRoofLineKind = (machine: SketchCoreMachine): RoofLineKind =>
  machineRegionHeld(machine)
    ? flippedRoofLineKind(machineRoofLineKind(machine))
    : machineRoofLineKind(machine)

/**
 * Whether ⌘/Ctrl flips the Mode now: the session offers it, the key is held and a drawing tool
 * that closes shapes runs (Line, Rectangle, Circle, Ellipse, Spline; not an Axis tool). The bar shows the
 * flipped mode and the rubber band is dashed while it holds.
 */
export function machineRegionHeld(machine: SketchCoreMachine): boolean {
  const state = machine.toolState
  if (!machine.regionHeld || !machineRegionModeOffered(machine) || !state) return false
  if (isModifyToolState(state) || isSketchDimensionToolState(state)) return false
  if (state.tool === 'chain') return !state.axis
  return (
    state.tool === 'rectangle' ||
    state.tool === 'circle' ||
    state.tool === 'ellipse' ||
    state.tool === 'spline'
  )
}

/** The Mode a shape that closes now takes: the held one, flipped while ⌘/Ctrl is down. */
export const machineShapeMode = (machine: SketchCoreMachine): SketchRegionMode =>
  machineRegionHeld(machine)
    ? flippedSketchRegionMode(machineRegionMode(machine))
    : machineRegionMode(machine)

/**
 * The running Line tool's open chain with two or more placed points as a tool output (what Escape
 * keeps), or null: kept in a session before another tool takes over (`keepOpenChain`), committed
 * as its own record by DL drawing (`sketchTool`'s `set-tool`).
 */
export function openChainOutput(machine: SketchCoreMachine): SketchToolOutput | null {
  const state = machine.toolState
  if (
    !state ||
    isModifyToolState(state) ||
    isSketchDimensionToolState(state) ||
    state.tool !== 'chain' ||
    state.axis ||
    state.vertices.length < 2
  )
    return null
  const output: SketchToolOutput = {
    tool: 'chain',
    vertices: state.vertices.map((v) => ({ ...v })),
    closed: false,
  }
  // Draw offset as at a finish; a refused offset keeps the clicked chain, so nothing placed is lost.
  try {
    return drawOffsetOutput(output, machine.drawOffset)
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return output
  }
}

/** The running Axis tool's mode, or null (the Axis tools share `machine.tool` with Line and Pick). */
export const machineAxisMode = (machine: SketchCoreMachine): SketchAxisMode | null => {
  const state = machine.toolState
  if (
    !state ||
    isModifyToolState(state) ||
    isSketchDimensionToolState(state) ||
    (state.tool !== 'chain' && state.tool !== 'pick') ||
    !state.axis
  )
    return null
  return state.tool === 'chain' ? 'draw' : 'pick'
}

/** Whether Pick walls is the running tool (Pick lines and Pick walls share `machine.tool`). */
export const machinePickWalls = (machine: SketchCoreMachine): boolean =>
  machine.toolState?.tool === 'pick' && !!machine.toolState.walls

/**
 * Suspends a nested sketch edit session without accepting or cancelling its completed edits. Any
 * active tool input and grip selection are still provisional, so leave Modify idle with the same
 * session (including its undo/redo history and completed chains). A held ⌘/Ctrl (`regionHeld`) is
 * a key state of the moment and is dropped: resumed with it, the bar's Mode would show the flipped
 * one (Subtract) at the next closing tool although no key is down. The Mode itself stays.
 */
export function suspendSketchMachine<M extends SketchCoreMachine>(machine: M): M {
  const { regionHeld: _held, lastClosedChain: _closed, ...kept } = machine
  return { ...kept, tool: 'modify', toolState: null, grip: initialGripEdit() } as M
}

/**
 * How the machine reaches its session: the core session functions with the consumer's layer
 * (`sketchMachineOpsOf`), or the consumer's own wrappers of them (the builder's design session).
 * `Seed` is what a new session's layer starts with.
 */
export interface SketchMachineSessionOps<S extends SketchCoreSession, Seed> {
  create(
    policy: SketchPolicy,
    chains: readonly SketchChain[],
    dimensions: readonly SketchDimension[],
    seed?: Seed,
  ): S
  /** The chains replaced as one session undo step (the layer may refuse it). */
  apply(session: S, chains: readonly SketchChain[]): S
  addOutput(session: S, output: SketchToolOutput, newChainId: () => string): S
  setDimensions(session: S, dimensions: readonly SketchDimension[]): S
  /**
   * An Add or Subtract step: the chains replaced as one session undo step, `carried` mapping each
   * result segment's start vertex to the session segment it comes from, so the layer carries what
   * it keys by vertex. Absent: `apply`.
   */
  applyRegion?(
    session: S,
    chains: readonly SketchChain[],
    carried: Readonly<Record<string, string>>,
    edges?: Readonly<Record<string, unknown>>,
  ): S
}

/** The machine functions that change the session, on the session functions `ops`. */
export function createSketchMachineCore<S extends SketchCoreSession, Seed = never>(
  ops: SketchMachineSessionOps<S, Seed>,
) {
  type Machine = SketchCoreMachine<S>
  type Step = SketchCoreMachineStep<S>

  /**
   * `dimensions`: the seed chains' saved sketch dimensions; `seed`: what the session's layer
   * starts with (session mode).
   */
  function openSketchMachine(
    context: Pick<SketchMachineContext, 'mode' | 'policy'>,
    tool: SketchActiveTool = context.policy.tools[0] ?? 'modify',
    chains: readonly SketchChain[] = [],
    dimensions: readonly SketchDimension[] = [],
    seed?: Seed,
  ): Machine {
    // The session tools (modify, dimension) start from an open session, never with it.
    const drawing = tool === 'modify' || isSketchModifyTool(tool) || tool === SKETCH_DIMENSION_TOOL
    return {
      tool: drawing ? 'modify' : tool,
      toolState: drawing ? null : initialSketchTool(tool),
      grip: initialGripEdit(),
      session:
        context.mode === 'session' ? ops.create(context.policy, chains, dimensions, seed) : null,
    }
  }

  /** One step of a session modify tool: committed chains are one session undo step. */
  function modifyToolEvent(
    machine: Machine,
    state: SketchModifyState,
    event: SketchModifyEvent,
    context: SketchMachineContext,
  ): Step {
    const session = machine.session
    if (!session)
      return {
        machine: { ...machine, tool: 'modify', toolState: null },
        error: '',
      }
    const step = sketchModifyReducer(state, event, {
      chains: session.chains,
      selection: machine.grip.selection,
      newVertexId: context.newVertexId,
      newChainId: context.newChainId,
      openChains: session.policy.openChains,
      ...(session.policy.axis ? { axisChainId: session.policy.axis.chainId } : {}),
    })
    const applied = step.chains ? ops.apply(session, step.chains) : session
    // A step the session's layer refused took nothing: what it would select may not be in the
    // session (Offset on runs can name a chain the refused step would have split off).
    const taken = !step.chains || !applied.refusedStep
    const grip =
      step.selection && taken ? { ...initialGripEdit(), selection: step.selection } : machine.grip
    const next: Machine = {
      ...machine,
      grip,
      session: applied,
      ...(step.done ? { tool: 'modify' as const, toolState: null } : { toolState: step.state }),
    }
    return { machine: next, error: step.done ? '' : step.state.error }
  }

  /** One step of the dimension tool: a placed dimension is one session undo step. */
  function dimensionToolEvent(
    machine: Machine,
    state: SketchDimensionToolState,
    event: SketchMachineToolEvent,
    context: SketchMachineContext,
  ): Step {
    const session = machine.session
    if (!session)
      return {
        machine: { ...machine, tool: 'modify', toolState: null },
        error: '',
      }
    // The tool takes a drag as one click where it was released, as the modify tools do.
    const own: SketchDimensionToolEvent | null =
      event.type === 'drag-end'
        ? { type: 'click', pointer: event.pointer }
        : event.type === 'click'
          ? { type: 'click', pointer: event.pointer }
          : event.type === 'move' ||
              event.type === 'cycle' ||
              event.type === 'enter' ||
              event.type === 'escape' ||
              event.type === 'cancel'
            ? event
            : null
    if (!own) return { machine, error: state.error }
    const step = sketchDimensionToolReducer(state, own, {
      chains: session.chains,
      newId: context.newVertexId,
    })
    if (step.split) {
      // Split's one pick: the two pieces replace the dimension as one undo step, both selected.
      const split = splitSketchDimension(
        session.dimensions,
        session.chains,
        step.split.id,
        step.split.reference,
        context.newVertexId(),
        outsideLineResolver(step.state.pointer?.outsideLines),
      )
      if (split.status === 'refused')
        return {
          machine: {
            ...machine,
            toolState: { ...step.state, error: split.message },
          },
          error: split.message,
        }
      return {
        machine: withDimensionSelection(
          {
            ...machine,
            tool: 'modify',
            toolState: null,
            session: ops.setDimensions(session, split.dimensions),
          },
          [step.split.id, split.id],
        ),
        error: '',
      }
    }
    const next: Machine = {
      ...machine,
      // A string's segments join the session together: one undo step.
      session: step.dimensions?.length
        ? ops.setDimensions(session, [...session.dimensions, ...step.dimensions])
        : session,
      ...(step.done ? { tool: 'modify' as const, toolState: null } : { toolState: step.state }),
    }
    return { machine: next, error: step.done ? '' : step.state.error }
  }

  /**
   * A drawing tool's finished output joins the session: a closed shape in a session that offers
   * the Mode is merged or subtracted (`sketchRegionStep`, in `mode`, else the machine's shape mode),
   * anything else is added as a chain. `error`: the refusal (the session is unchanged then).
   */
  function machineAddOutput(
    machine: Machine,
    output: SketchToolOutput,
    context: Pick<SketchMachineContext, 'newVertexId' | 'newChainId'>,
    mode: SketchRegionMode = machineShapeMode(machine),
  ): { machine: Machine; error: string } {
    const session = machine.session
    if (!session) return { machine, error: '' }
    const step: RoofLineRegionStep = session.policy.roofLines
      ? roofLineRegionStep(
          session.policy,
          session.chains,
          output,
          machineEffectiveRoofLineKind(machine),
          context.newVertexId,
          (session as { edges?: Readonly<Record<string, unknown>> }).edges as Parameters<
            typeof roofLineRegionStep
          >[5],
        )
      : sketchRegionStep(session.policy, session.chains, output, mode, context.newVertexId)
    if (step.kind === 'refused') return { machine, error: step.message }
    const next =
      step.kind === 'apply'
        ? ops.applyRegion
          ? ops.applyRegion(session, step.chains, step.carried, step.edges)
          : ops.apply(session, step.chains)
        : ops.addOutput(session, output, context.newChainId)
    const selectEdges = step.kind === 'apply' ? step.selectEdges : undefined
    const grip = selectEdges?.length
      ? {
          ...initialGripEdit(),
          selection: selectEdges.map(
            ({ chainId, startVertexId }): SketchSelection => ({
              kind: 'segment',
              chainId,
              startVertexId,
            }),
          ),
        }
      : machine.grip
    return { machine: { ...machine, session: next, grip }, error: '' }
  }

  function machineToolEvent(
    machine: Machine,
    event: SketchMachineToolEvent,
    context: SketchMachineContext,
  ): Step {
    if (event.type === 'draw-offset-options')
      return {
        machine: { ...machine, drawOffset: { ...machineDrawOffset(machine), ...event.options } },
        error: '',
      }
    if (event.type === 'region-mode')
      return machineRegionMode(machine) === event.mode
        ? { machine, error: '' }
        : { machine: { ...machine, regionMode: event.mode }, error: '' }
    if (event.type === 'roof-line-kind')
      return machineRoofLineKind(machine) === event.kind
        ? { machine, error: '' }
        : { machine: { ...machine, roofLineKind: event.kind }, error: '' }
    if (event.type === 'region-held')
      return !!machine.regionHeld === event.held
        ? { machine, error: '' }
        : { machine: { ...machine, regionHeld: event.held }, error: '' }
    // ⌘/Ctrl of the sample: the Mode a shape closing now takes (sessions that offer it).
    const pointer = 'pointer' in event ? event.pointer : undefined
    if (pointer && machineRegionModeOffered(machine) && !!machine.regionHeld !== !!pointer.mod)
      machine = { ...machine, regionHeld: !!pointer.mod }
    if (!machine.toolState) return { machine, error: '' }
    if (isSketchDimensionToolState(machine.toolState))
      return dimensionToolEvent(machine, machine.toolState, event, context)
    if (isModifyToolState(machine.toolState)) {
      // The session modify tools take a drag as one click where it was released; `step-back` and
      // `close` are the Line tool's.
      if (event.type === 'drag-start' || event.type === 'step-back' || event.type === 'close')
        return { machine, error: '' }
      return modifyToolEvent(
        machine,
        machine.toolState,
        event.type === 'drag-end' ? { type: 'click', pointer: event.pointer } : event,
        context,
      )
    }
    if (
      event.type === 'array-options' ||
      event.type === 'copy-options' ||
      event.type === 'offset-options' ||
      event.type === 'mirror-options' ||
      event.type === 'repeat-options' ||
      event.type === 'trim-options'
    )
      return { machine, error: '' }
    if (event.type === 'step-back' && machineCanReopenLastClosedChain(machine)) {
      const reopened = machineReopenLastClosedChain(machine)
      if (reopened) return { machine: reopened, error: '' }
    }
    const step = sketchToolReducer(machine.toolState, event, {
      newId: context.newVertexId,
      ...landingEnv(machine, context),
    })
    const base =
      step.done || step.state.tool !== 'chain' || step.state.vertices.length > 0
        ? withoutLastClosedChain(machine)
        : machine
    let next: Machine = { ...base, toolState: step.state }
    let output: SketchToolOutput | undefined
    let regionError = ''
    let produced = step.output
    if (produced) {
      // Draw offset: the result lies beside what was clicked. A refused offset takes nothing: the
      // placed points stay in the tool, so the user can step back, flip or change the distance.
      try {
        produced = drawOffsetOutput(produced, machine.drawOffset, context.newVertexId)
      } catch (error) {
        if (!(error instanceof SketchEditError)) throw error
        const state = machine.toolState
        return {
          machine: { ...machine, toolState: { ...state, error: error.message } },
          error: error.message,
        }
      }
      if (machine.session) {
        const added = machineAddOutput(next, produced, context, machineShapeMode(machine))
        next = added.machine
        regionError = added.error
      } else output = produced
    }
    if (!step.done)
      return regionError
        ? {
            machine: { ...next, toolState: { ...step.state, error: regionError } },
            output,
            error: regionError,
          }
        : { machine: next, output, error: step.state.error }
    if (machine.session) {
      // Sessions keep drawing with the same tool after a finished chain; Escape on an idle tool
      // returns to modify. Nothing ever discards the session except Cancel.
      if (step.output?.axis) {
        // The axis is set once: on to the profile when there is none yet, else back to Modify.
        const policy = machine.session.policy
        const first = policy.tools[0]
        const drawn = next.session!.chains.some((chain) => chain.id !== policy.axis?.chainId)
        next =
          drawn || !first
            ? { ...next, tool: 'modify', toolState: null }
            : { ...next, tool: first, toolState: initialSketchTool(first) }
        return { machine: next, error: '' }
      }
      const closedChain = captureLastClosedChain(
        step.output,
        machine.session,
        next.session,
        regionError,
      )
      next =
        step.output && machine.tool !== 'modify'
          ? {
              ...next,
              toolState: regionError
                ? { ...initialSketchTool(machine.tool as SketchToolKind), error: regionError }
                : initialSketchTool(machine.tool as SketchToolKind),
              ...(closedChain ? { lastClosedChain: closedChain } : {}),
            }
          : { ...next, tool: 'modify', toolState: null }
      return { machine: next, error: regionError }
    }
    return {
      machine: { ...next, tool: 'modify', toolState: null },
      output,
      exit: step.output ? 'finished' : 'canceled',
      error: '',
    }
  }

  function machineGripEvent(
    machine: Machine,
    event: GripEditEvent,
    context: SketchMachineContext,
  ): Step {
    const chains = [...machineChains(machine, context)]
    // Delete with a sketch dimension selected removes it (one session undo step).
    if (event.type === 'delete' && machine.grip.dimensionId && !machine.toolState) {
      const ids = machineSelectedDimensionIds(machine)
      return ids.length
        ? machineDimensionCommand(machine, { type: 'remove', ids })
        : { machine: { ...machine, grip: initialGripEdit() }, error: '' }
    }
    const modify = modifyToolState(machine)
    if (modify) {
      // A modify tool's selection step uses the session selection gestures only: a press on a grip
      // or line selects it (never a drag); outside the step nothing reaches the grips.
      if (!modifyToolSelecting(modify)) return { machine, error: '' }
      if (event.type === 'down') {
        const { hit } = event
        const picked: SketchSelection =
          hit.kind === 'vertex'
            ? { kind: 'vertex', chainId: hit.chainId, vertexId: hit.vertexId }
            : {
                kind: 'segment',
                chainId: hit.chainId,
                startVertexId: hit.startVertexId,
              }
        event = {
          type: 'select',
          selection: [picked],
          modifier: event.modifier ?? 'replace',
        }
      } else if (event.type !== 'select') return { machine, error: '' }
    }
    const step = gripEditReducer(machine.grip, event, chains, {
      newId: context.newVertexId,
    })
    let next: Machine = { ...machine, grip: step.state }
    if (step.edit && machine.session)
      next = {
        ...next,
        session: ops.apply(machine.session, step.edit.chains),
      }
    return {
      machine: next,
      edit: step.edit && !machine.session ? step.edit : undefined,
      error: step.state.error,
    }
  }

  /**
   * A session's open Line chain with two or more placed points kept as a chain, as Escape keeps it,
   * before another tool takes over; without `newChainId` (or nothing to keep) the machine as it is.
   */
  function keepOpenChain(machine: Machine, newChainId?: () => string): Machine {
    const output = openChainOutput(machine)
    if (!newChainId || !machine.session || !output) return machine
    return { ...machine, session: ops.addOutput(machine.session, output, newChainId) }
  }

  /**
   * The dimension tool with Kind `type` (the bar's Kind field, a toolbar entry of one kind): a
   * running dimension tool changes kind (its picks clear, `withSketchDimensionKind`); otherwise the
   * tool starts in that kind, as `machineSetTool` starts it in Linear.
   */
  function machineSetDimensionKind(
    machine: Machine,
    type: DimensionToolKind,
    policy: SketchPolicy,
    newChainId?: () => string,
  ): Machine {
    const running = dimensionToolState(machine)
    if (running && machine.session)
      return {
        ...machine,
        toolState: withSketchDimensionKind(running, type, {
          chains: machine.session.chains,
          newId: () => '',
        }),
      }
    const started = machineSetTool(machine, SKETCH_DIMENSION_TOOL, policy, newChainId)
    const state = dimensionToolState(started)
    return state ? { ...started, toolState: { ...state, type } } : started
  }

  function machineSetTool(
    machine: Machine,
    tool: SketchActiveTool,
    policy: SketchPolicy,
    newChainId?: () => string,
  ): Machine {
    if (tool === SKETCH_DIMENSION_TOOL) {
      // Session only, where the consumer's policy offers sketch dimensions.
      if (!machineDimensions(machine)) return machine
      machine = withoutLastClosedChain(keepOpenChain(machine, newChainId))
      return {
        ...machine,
        tool,
        toolState: initialSketchDimensionTool(),
        grip: initialGripEdit(),
      }
    }
    if (isSketchModifyTool(tool)) {
      // Session only; Move, Copy, Array, Rotate and Scale take the session selection with them.
      if (!machine.session) return machine
      // The pointer the running tool already holds: Offset on selected segments previews at once.
      const held = machine.toolState
      const pointer =
        held && !isSketchDimensionToolState(held)
          ? (held as { pointer?: SnapSketchPointer | null }).pointer
          : null
      machine = withoutLastClosedChain(keepOpenChain(machine, newChainId))
      const state = initialModifyTool(
        tool,
        machine.grip.selection,
        machine.session!.chains,
        pointer,
      )
      return {
        ...machine,
        tool,
        toolState: state,
        grip: { ...initialGripEdit(), selection: state.selection },
      }
    }
    if (tool !== 'modify' && !policy.tools.includes(tool)) return machine
    machine = withoutLastClosedChain(keepOpenChain(machine, newChainId))
    return {
      ...machine,
      tool,
      toolState: tool === 'modify' ? null : initialSketchTool(tool),
      grip: initialGripEdit(),
    }
  }

  /**
   * Switches to Pick walls: the pick tool in its walls mode (`machine.tool` stays 'pick'). Unchanged
   * when the policy does not offer it or no session is open (locks need an Accept to be saved).
   */
  function machineSetPickWalls(
    machine: Machine,
    policy: SketchPolicy,
    newChainId?: () => string,
  ): Machine {
    if (!policy.pickWalls || !policy.tools.includes('pick') || !machine.session) return machine
    return {
      ...withoutLastClosedChain(keepOpenChain(machine, newChainId)),
      tool: 'pick',
      toolState: initialSketchTool('pick', { walls: true }),
      grip: initialGripEdit(),
    }
  }

  /**
   * Switches to an Axis tool: the Line tool (`draw`) or the Pick tool (`pick`) in its axis mode
   * (`machine.tool` stays 'chain' or 'pick'). Unchanged when no session with an axis is open.
   */
  function machineSetAxis(
    machine: Machine,
    mode: SketchAxisMode,
    newChainId?: () => string,
  ): Machine {
    if (!machine.session?.policy.axis) return machine
    const tool = mode === 'draw' ? 'chain' : 'pick'
    return {
      ...withoutLastClosedChain(keepOpenChain(machine, newChainId)),
      tool,
      toolState: initialSketchTool(tool, { axis: true }),
      grip: initialGripEdit(),
    }
  }

  /**
   * Space in a session: the selected vertices and segments turn 90° about the centre of their bounds
   * as one session undo step (clockwise in the sketch frame on a mirrored plane, so it reads
   * counterclockwise on screen). The error when nothing is selected or a segment would collapse.
   */
  function machineQuarterTurn(
    machine: Machine,
    clockwise = false,
  ): { machine: Machine; error: string } {
    const session = machine.session
    // A grip under way holds the chains it began with: a turn beneath it would be lost.
    if (!session || machine.toolState || machine.grip.drag) return { machine, error: '' }
    try {
      const chains = quarterTurnSelection(session.chains, machine.grip.selection, clockwise)
      return {
        machine: { ...machine, session: ops.apply(session, chains) },
        error: '',
      }
    } catch (error) {
      if (!(error instanceof SketchEditError)) throw error
      return { machine, error: error.message }
    }
  }

  /**
   * Runs a dimension command as one session undo step. A refusal returns its message and the machine
   * unchanged; so does a command that changes nothing (a typed value the dimension already has, the
   * placement it already has), with no message and no undo step. A driven value applies the chains
   * as any session edit (`ops.apply`): a constrained edge it would move off its wall refuses it,
   * and the dimensions follow their vertices. The selection stays, except what was removed.
   */
  function machineDimensionCommand(
    machine: Machine,
    command: SketchDimensionCommand,
  ): { machine: Machine; error: string } {
    const session = machine.session
    if (!session || !machineDimensions(machine)) return { machine, error: '' }
    if (command.type === 'remove') {
      const ids = new Set(command.ids)
      const kept = session.dimensions.filter((entry) => !ids.has(entry.id))
      if (kept.length === session.dimensions.length)
        return { machine, error: SKETCH_DIMENSION_MISSING_MESSAGE }
      const selected = machineSelectedDimensionIds(machine).filter((id) => !ids.has(id))
      return {
        machine: withDimensionSelection(
          { ...machine, session: ops.setDimensions(session, kept) },
          selected,
        ),
        error: '',
      }
    }
    if (command.type === 'placements') {
      // The slide of several dimension lines (DL3): every placement as one undo step.
      const placements = new Map(command.placements)
      if ([...placements.values()].some((placementMm) => !Number.isFinite(placementMm)))
        return { machine, error: SKETCH_DIMENSION_MESSAGES.placement }
      let changed = false
      const next = session.dimensions.map((entry) => {
        const placementMm = placements.get(entry.id)
        if (placementMm === undefined || placementMm === entry.placementMm) return entry
        if (entry.kind !== 'linear' && entry.kind !== 'length') return entry
        changed = true
        return { ...entry, placementMm }
      })
      if (!changed) return { machine, error: '' }
      return { machine: { ...machine, session: ops.setDimensions(session, next) }, error: '' }
    }
    if (command.type === 'text-offsets') {
      const offsets = new Map(command.offsets)
      // A position no drag can give (not finite) changes nothing.
      if (
        [...offsets.values()].some(
          (offset) =>
            offset && (!Number.isFinite(offset.alongMm) || !Number.isFinite(offset.acrossMm)),
        )
      )
        return { machine, error: '' }
      if (![...offsets.keys()].some((id) => session.dimensions.some((entry) => entry.id === id)))
        return { machine, error: SKETCH_DIMENSION_MISSING_MESSAGE }
      let changed = false
      const next = session.dimensions.map((entry) => {
        if (!offsets.has(entry.id)) return entry
        const offset = savedDimensionTextOffset(offsets.get(entry.id))
        const { textOffset, ...rest } = entry
        if (offset?.alongMm === textOffset?.alongMm && offset?.acrossMm === textOffset?.acrossMm)
          return entry
        changed = true
        return offset ? { ...rest, textOffset: offset } : rest
      })
      if (!changed) return { machine, error: '' }
      return { machine: { ...machine, session: ops.setDimensions(session, next) }, error: '' }
    }
    if (command.type === 'labels') {
      const labels = new Map(command.labels)
      if (![...labels.keys()].some((id) => session.dimensions.some((entry) => entry.id === id)))
        return { machine, error: SKETCH_DIMENSION_MISSING_MESSAGE }
      let changed = false
      const next = session.dimensions.map((entry) => {
        const fields = labels.get(entry.id)
        if (!fields) return entry
        const updated: SketchDimension = { ...entry }
        for (const key of SKETCH_DIMENSION_LABEL_KEYS) delete updated[key]
        for (const key of SKETCH_DIMENSION_LABEL_KEYS)
          if (fields[key] !== undefined) Object.assign(updated, { [key]: fields[key] })
        const same = SKETCH_DIMENSION_LABEL_KEYS.every(
          (key) => labelFieldKey(entry[key]) === labelFieldKey(updated[key]),
        )
        if (same) return entry
        changed = true
        return updated
      })
      if (!changed) return { machine, error: '' }
      return { machine: { ...machine, session: ops.setDimensions(session, next) }, error: '' }
    }
    if (command.type === 'intent') {
      const changes = new Map(command.changes.map((change) => [change.id, change]))
      let changed = false
      const next = session.dimensions.map((entry) => {
        const change = changes.get(entry.id)
        if (!change) return entry
        const { constrained, equalGroup, ...rest } = entry
        const held = change.constrained ?? !!constrained
        const group =
          change.equalGroup === undefined ? equalGroup : (change.equalGroup ?? undefined)
        if (held === !!constrained && group === equalGroup) return entry
        changed = true
        return {
          ...rest,
          ...(held ? { constrained: true as const } : {}),
          ...(group !== undefined ? { equalGroup: group } : {}),
        }
      })
      if (!changed) return { machine, error: '' }
      return { machine: { ...machine, session: ops.setDimensions(session, next) }, error: '' }
    }
    const dimension = session.dimensions.find((entry) => entry.id === command.id)
    if (!dimension) return { machine, error: SKETCH_DIMENSION_MISSING_MESSAGE }
    const replaced = (next: SketchDimension) =>
      ops.setDimensions(
        session,
        session.dimensions.map((entry) => (entry === dimension ? next : entry)),
      )
    switch (command.type) {
      case 'value': {
        const drive = driveSketchDimension(
          session.chains,
          dimension,
          command.typed,
          command.resolveOutside,
          command.isFixed,
        )
        if (drive.status === 'refused') return { machine, error: drive.message }
        if (!drive.moved.size) return { machine, error: '' }
        return {
          machine: { ...machine, session: ops.apply(session, drive.chains) },
          error: '',
        }
      }
      case 'flip': {
        const flipped = flipSketchDimension(dimension, session.chains)
        if (!flipped) return { machine, error: SKETCH_DIMENSION_FLIP_MESSAGE }
        return { machine: { ...machine, session: replaced(flipped) }, error: '' }
      }
      case 'placement': {
        const { placementMm } = command
        if (
          !Number.isFinite(placementMm) ||
          (dimension.kind === 'angular' && placementMm <= 0) ||
          (isRadialSketchDimensionKind(dimension.kind) && Math.abs(placementMm) > Math.PI)
        )
          return { machine, error: SKETCH_DIMENSION_MESSAGES.placement }
        if (placementMm === dimension.placementMm) return { machine, error: '' }
        if (!command.string)
          return {
            machine: { ...machine, session: replaced({ ...dimension, placementMm }) },
            error: '',
          }
        // The whole string onto the new line: each segment measured from its own anchor.
        const placements = sketchDimensionStringPlacements(
          session.dimensions,
          session.chains,
          dimension.id,
          placementMm,
          command.resolveOutside,
        )
        return {
          machine: {
            ...machine,
            session: ops.setDimensions(
              session,
              session.dimensions.map((entry) => {
                const next = placements.get(entry.id)
                return next === undefined ? entry : { ...entry, placementMm: next }
              }),
            ),
          },
          error: '',
        }
      }
      case 'delete':
        return machineDimensionCommand(machine, {
          type: 'remove',
          ids: [dimension.id],
        })
      case 'witness': {
        const repicked = sketchDimensionWitnessRepick(
          session.dimensions,
          session.chains,
          dimension.id,
          command.end,
          command.reference,
          command.detach,
          command.resolveOutside,
        )
        if (!repicked) return { machine, error: SKETCH_DIMENSION_WITNESS_MESSAGE }
        if (!repicked.changed.length) return { machine, error: '' }
        const changes = new Map(repicked.changed.map((entry) => [entry.id, entry]))
        return {
          machine: {
            ...machine,
            session: ops.setDimensions(
              session,
              session.dimensions.map((entry) => changes.get(entry.id) ?? entry),
            ),
          },
          error: '',
        }
      }
      case 'merge': {
        const merged = mergeSketchDimensions(
          session.dimensions,
          session.chains,
          dimension.id,
          command.other,
          command.resolveOutside,
        )
        if (merged.status === 'refused') return { machine, error: merged.message }
        return {
          machine: withDimensionSelection(
            {
              ...machine,
              session: ops.setDimensions(session, merged.dimensions),
            },
            [merged.id],
          ),
          error: '',
        }
      }
      case 'split': {
        const split = splitSketchDimension(
          session.dimensions,
          session.chains,
          dimension.id,
          command.reference,
          command.newId,
          command.resolveOutside,
        )
        if (split.status === 'refused') return { machine, error: split.message }
        return {
          machine: withDimensionSelection(
            {
              ...machine,
              session: ops.setDimensions(session, split.dimensions),
            },
            [dimension.id, split.id],
          ),
          error: '',
        }
      }
    }
  }

  /**
   * Connect (`J`): a straight line between the two selected points, added as the Line tool's output
   * from the first to the second, so it joins open chain ends and closes a chain as a drawn line
   * does; one session undo step, the new line selected. `error`: why it cannot run (the machine is
   * unchanged then).
   */
  function machineConnectPoints(
    machine: Machine,
    context: Pick<SketchMachineContext, 'newVertexId' | 'newChainId'>,
    noun: SketchPointNoun = 'point',
  ): { machine: Machine; error: string } {
    const session = machine.session
    if (!session) return { machine, error: '' }
    const plan = sketchConnectPlan(session.chains, machine.grip.selection, session.policy, noun)
    if (!plan.ok) return { machine, error: plan.reason }
    const output: SketchToolOutput = {
      tool: 'chain',
      vertices: [
        { id: context.newVertexId(), x: plan.from.x, y: plan.from.y },
        { id: context.newVertexId(), x: plan.to.x, y: plan.to.y },
      ],
      closed: false,
    }
    const next = ops.addOutput(session, output, context.newChainId)
    if (next.refusedStep) return { machine: { ...machine, session: next }, error: '' }
    const line = sketchSegmentBetween(
      next.chains,
      plan.from,
      plan.to,
      session.policy.toleranceMm ?? undefined,
    )
    return {
      machine: {
        ...machine,
        session: next,
        grip: { ...initialGripEdit(), selection: line ? [line] : [] },
      },
      error: '',
    }
  }

  /**
   * Merge points (`⇧J`, SCM7, SCM14): the two selected points made one vertex
   * (`sketchMergePoints`) as one session undo step, the merged point selected. A step the layer
   * refuses keeps the selection (the refusal offers Release).
   */
  function machineMergePoints(
    machine: Machine,
    context: Pick<SketchMachineContext, 'newVertexId'>,
    options: Omit<SketchMergeOptions, 'newVertexId'> = {},
    noun: SketchPointNoun = 'point',
  ): { machine: Machine; error: string } {
    const session = machine.session
    if (!session) return { machine, error: '' }
    const step = sketchMergePoints(
      session.chains,
      machine.grip.selection,
      session.policy,
      { ...options, newVertexId: context.newVertexId },
      noun,
    )
    if (!step.ok) return { machine, error: step.reason }
    const applied = ops.apply(session, step.chains)
    return {
      machine: {
        ...machine,
        session: applied,
        grip: applied.refusedStep
          ? machine.grip
          : { ...initialGripEdit(), selection: step.selection },
      },
      error: '',
    }
  }

  /**
   * Close gaps (SCM8, SCM16): the session's loose ends closed (`sketchCloseGapsPlan`,
   * `sketchCloseGaps`) as one session undo step; the selection clears. `closed`: the gaps closed
   * (0: the machine is unchanged).
   */
  function machineCloseGaps(
    machine: Machine,
    context: Pick<SketchMachineContext, 'newVertexId' | 'newChainId'>,
    pinned?: SketchCloseGapsOptions['pinned'],
  ): { machine: Machine; closed: number } {
    const session = machine.session
    if (!session) return { machine, closed: 0 }
    const gaps = sketchCloseGapsPlan(session.chains, session.policy)
    if (!gaps.length) return { machine, closed: 0 }
    const result = sketchCloseGaps(session.chains, gaps, session.policy, {
      newVertexId: context.newVertexId,
      newChainId: context.newChainId,
      ...(pinned ? { pinned } : {}),
    })
    if (!result.closed) return { machine, closed: 0 }
    const applied = ops.apply(session, result.chains)
    return {
      machine: {
        ...machine,
        session: applied,
        grip: applied.refusedStep ? machine.grip : initialGripEdit(),
      },
      closed: applied.refusedStep ? 0 : result.closed,
    }
  }

  /**
   * Fix *n* issues: the session's duplicates, strays, overshoots, T joins and gaps fixed
   * (`sketchRunFixes`, `kinds` only; absent: all) as one session undo step; the selection clears.
   * `pinned` points stay. `applied`: the fixes made (0: the machine is unchanged, also when the
   * session's layer refused the step).
   */
  function machineFixIssues(
    machine: Machine,
    context: Pick<SketchMachineContext, 'newVertexId' | 'newChainId'>,
    kinds?: readonly SketchFixKind[],
    pinned?: SketchApplyFixesOptions['pinned'],
  ): { machine: Machine; applied: number } {
    const session = machine.session
    if (!session) return { machine, applied: 0 }
    const result = sketchRunFixes(session.chains, session.policy, {
      newVertexId: context.newVertexId,
      newChainId: context.newChainId,
      ...(kinds ? { kinds } : {}),
      ...(pinned ? { pinned } : {}),
    })
    if (!result.fixes.length) return { machine, applied: 0 }
    const applied = ops.apply(session, result.chains)
    return {
      machine: {
        ...machine,
        session: applied,
        grip: applied.refusedStep ? machine.grip : initialGripEdit(),
      },
      applied: applied.refusedStep ? 0 : result.fixes.length,
    }
  }

  /**
   * Select chain (SCM6, SCM15): a double-click on a segment or point of chain `chainId` selects
   * every segment of it and of the chains joined to it (`sketchChainSelection`); `add` (Shift)
   * adds them. Only while the session's selection gestures act (`machineSelecting`).
   */
  function machineSelectChain(
    machine: Machine,
    chainId: string,
    modifier: SketchSelectionModifier,
    context: SketchMachineContext,
  ): Machine {
    const session = machine.session
    if (!session || !machineSelecting(machine)) return machine
    const selection = sketchChainSelection(session.chains, chainId, session.policy)
    if (!selection.length) return machine
    return machineGripEvent(machine, { type: 'select', selection, modifier }, context).machine
  }

  /** Escape: grip drag/selection first, then the tool's own backtracking. */
  function machineEscape(machine: Machine, context: SketchMachineContext): Step {
    if (
      machine.grip.drag ||
      (!machine.toolState && (machine.grip.selection.length || machine.grip.dimensionId))
    )
      return machineGripEvent(machine, { type: 'escape' }, context)
    if (machine.toolState) return machineToolEvent(machine, { type: 'escape' }, context)
    return { machine, error: '' }
  }
  return {
    openSketchMachine,
    machineAddOutput,
    machineToolEvent,
    machineGripEvent,
    keepOpenChain,
    machineSetDimensionKind,
    machineSetTool,
    machineSetPickWalls,
    machineSetAxis,
    machineQuarterTurn,
    machineDimensionCommand,
    machineEscape,
    machineConnectPoints,
    machineMergePoints,
    machineCloseGaps,
    machineFixIssues,
    machineSelectChain,
  }
}

/** Close gaps' plan of the open session (the refusal's count and preview); empty without one. */
export const machineCloseGapsPlan = (machine: SketchCoreMachine): SketchGap[] =>
  machine.session ? sketchCloseGapsPlan(machine.session.chains, machine.session.policy) : []

/**
 * Fix *n* issues' plan of the open session (the refusal's count, ▾ entries and preview, SLP7,
 * SLP18); empty without one. `kinds` alone gives a ▾ entry's exact count.
 */
export const machineFixPlan = (
  machine: SketchCoreMachine,
  options: { kinds?: readonly SketchFixKind[]; pinned?: SketchApplyFixesOptions['pinned'] } = {},
): SketchFixPlan =>
  sketchFixPlan(machine.session?.chains ?? [], machine.session?.policy ?? {}, options)

/**
 * SLP10: the drawing tools' landing on loose ends, with the endpoint snap distance of the context
 * (`landingSnapMm`); nothing when it is absent or 0.
 */
function landingEnv(
  machine: SketchCoreMachine,
  context: SketchMachineContext,
): Pick<SketchToolEnv, 'landOnLooseEnd'> {
  const snapMm = context.landingSnapMm ?? 0
  if (!(snapMm > 0)) return {}
  const chains = machineChains(machine, context)
  const policy = machine.session?.policy ?? context.policy
  return {
    landOnLooseEnd: (point) => sketchLandOnLooseEnd(chains, point, snapMm, policy),
  }
}

/** The machine on the core session with no layer (the PDF's Edit sketch). */
export const PLAIN_SKETCH_MACHINE = createSketchMachineCore<SketchCoreSession>({
  create: (policy, chains, dimensions) =>
    createCoreSession(PLAIN_SKETCH_LAYER, policy, chains, dimensions),
  apply: (session, chains) => coreSessionApply(PLAIN_SKETCH_LAYER, session, chains),
  addOutput: (session, output, newChainId) =>
    coreSessionAddOutput(PLAIN_SKETCH_LAYER, session, output, newChainId),
  setDimensions: (session, dimensions) =>
    coreSessionSetDimensions(PLAIN_SKETCH_LAYER, session, dimensions),
})

export {
  DEFAULT_SKETCH_REGION_MODE,
  flippedSketchRegionMode,
  isSketchRegionShape,
  SKETCH_REGION_MODE_LABELS,
  SKETCH_REGION_MODE_TOOLTIPS,
  SKETCH_REGION_MODES,
  SKETCH_REGION_NO_OVERLAP_MESSAGE,
  type SketchRegionMode,
  sketchRegionModeOffered,
} from './shape-mode'
