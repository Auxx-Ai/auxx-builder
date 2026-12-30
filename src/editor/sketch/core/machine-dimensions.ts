import {
  measureSketchDimension,
  sketchDimensionString,
  type OutsideLineResolver,
} from '../../../geometry/sketch/dimensions'
import type {
  DimensionTextOffset,
  SketchDimension,
  SketchDimensionRef,
} from '../../../model/sketch'
import {
  continueSketchDimension,
  SKETCH_DIMENSION_TOOL,
  splitSketchDimensionTool,
} from '../dimension-tool'
import type { SketchVertexFixed } from '../dimensions'
import { initialGripEdit, type SketchSelectionModifier } from '../grip-edit'
import { sketchDimensionClickIds } from './dimension-placements'
import type { SketchCoreMachine } from './machine'
import type { SketchCoreSession } from './session'

/** The label fields of a sketch dimension (DLB18, DLB20): its own label, reference, leader and look. */
export type SketchDimensionLabelFields = Pick<
  SketchDimension,
  'labelText' | 'labelReference' | 'textLeader' | 'text'
>

/** The keys of `SketchDimensionLabelFields`. */
export const SKETCH_DIMENSION_LABEL_KEYS = [
  'labelText',
  'labelReference',
  'textLeader',
  'text',
] as const

/** A label field compared whatever the order of its keys (the look, the reference are flat). */
export const labelFieldKey = (value: unknown): string =>
  value && typeof value === 'object'
    ? JSON.stringify(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : JSON.stringify(value)

/** A change of one dimension's constraint intent: `equalGroup: null` takes it out of its group. */
export interface SketchDimensionIntentChange {
  id: string
  constrained?: boolean
  equalGroup?: string | null
}

/**
 * What changes a session's sketch dimensions outside the dimension tool (Modify: the value badge,
 * the Inspector, the dimension line drag, the witness grips, Delete):
 * - `value`: a typed value moves the geometry once (`driveSketchDimension`; millimeters, radians
 *   for an angular dimension). `resolveOutside` resolves an outside anchor, `isFixed` names the
 *   vertices the consumer does not let move (a profile coordinate held by a formula). Only this
 *   segment's `b` moves; a neighbour in its string measures the new geometry (decision 9).
 * - `flip`: the anchor and the moving side swap.
 * - `placement`: where the dimension line sits (`SketchDimension.placementMm`). With `string` every
 *   segment of its string (`sketchDimensionString`) moves onto the new line (decision 5); without,
 *   only this one, which then leaves the string (Alt).
 * - `placements`: the slide of several dimension lines (`sketchDimensionSlidePlacements`): each
 *   linear or length dimension named takes its placement, as one step.
 * - `delete`: removes it; `remove`: removes several (a selected string) as one step. Neighbours
 *   keep free ends (decision 8).
 * - `witness`: the witness at `end` is picked again as `reference`, the line kept. A neighbour in
 *   the string that shares the witness takes it too (decision 6), unless `detach` (Alt).
 * - `merge`: two neighbours of a string become one (`mergeSketchDimensions`); the first keeps its
 *   id and is selected.
 * - `split`: a reference between the two witnesses makes two (`splitSketchDimension`), `newId`
 *   the second; both are selected.
 * - `intent`: the constraint intent of dimensions (constraint locks: `constrained`, `equalGroup`)
 *   as one step; the geometry is untouched. Only a 3D object's profile session sends it, where
 *   Accept writes the planes (`src/editor/sketch/family-profile-constraints.ts`).
 * - `text-offsets`: where each named dimension's text stands (`SketchDimension.textOffset`): the
 *   text grip's drag, and null (Reset text position) for the default place, as one step. The line,
 *   references and geometry stay.
 * - `labels`: each named dimension's label fields as given (`SketchDimensionLabelFields`: a field
 *   absent is removed), as one step. The consumer computes them (the label writes need the building
 *   model, which the core does not import).
 */
export type SketchDimensionCommand =
  | { type: 'intent'; changes: readonly SketchDimensionIntentChange[] }
  | { type: 'labels'; labels: readonly (readonly [string, SketchDimensionLabelFields])[] }
  | {
      type: 'text-offsets'
      offsets: readonly (readonly [string, DimensionTextOffset | null])[]
    }
  | {
      type: 'value'
      id: string
      typed: number
      resolveOutside?: OutsideLineResolver
      isFixed?: SketchVertexFixed
    }
  | { type: 'flip'; id: string }
  | {
      type: 'placement'
      id: string
      placementMm: number
      string?: boolean
      resolveOutside?: OutsideLineResolver
    }
  | { type: 'placements'; placements: readonly (readonly [string, number])[] }
  | { type: 'delete'; id: string }
  | { type: 'remove'; ids: readonly string[] }
  | {
      type: 'witness'
      id: string
      end: 'a' | 'b'
      reference: SketchDimensionRef
      detach?: boolean
      resolveOutside?: OutsideLineResolver
    }
  | {
      type: 'merge'
      id: string
      other: string
      resolveOutside?: OutsideLineResolver
    }
  | {
      type: 'split'
      id: string
      reference: SketchDimensionRef
      newId: string
      resolveOutside?: OutsideLineResolver
    }

/** A dimension command on one that is no longer in the session. */
export const SKETCH_DIMENSION_MISSING_MESSAGE = 'This dimension is no longer in the sketch.'
/** Flip of a dimension anchored on an outside reference, which is always the anchor. */
export const SKETCH_DIMENSION_FLIP_MESSAGE =
  'A dimension from an outside reference cannot be flipped.'
/** A witness grip released on nothing the dimension can measure to. */
export const SKETCH_DIMENSION_WITNESS_MESSAGE =
  'Release the witness on a parallel line or a point of the sketch.'

const allowsDimensions = (machine: SketchCoreMachine): boolean =>
  !!machine.session && machine.session.policy.dimensions !== false

/** The measuring of the session's dimensions, as `sketchDimensionString` takes it. */
export const measureIn =
  (session: SketchCoreSession, resolveOutside?: OutsideLineResolver) =>
  (dimension: SketchDimension) =>
    measureSketchDimension(dimension, session.chains, resolveOutside)

/** The machine with `ids` selected together (the last is the one the Inspector edits). */
export function withDimensionSelection<M extends SketchCoreMachine>(
  machine: M,
  ids: readonly string[],
): M {
  const unique = [...new Set(ids)]
  return {
    ...machine,
    grip: { ...initialGripEdit(), dimensionId: unique.at(-1) ?? null },
    dimensionIds: unique,
  }
}

/**
 * Selects a sketch dimension of the session in Modify (null: none); the geometry selection
 * clears. `add` adds it to the dimensions selected, `remove` takes it out, `toggle` adds or
 * removes it, as the sketch selection does. Unchanged while a tool runs, without a session, or for an id
 * the session does not hold.
 */
export function machineSelectDimension<M extends SketchCoreMachine>(
  machine: M,
  id: string | null,
  modifier: SketchSelectionModifier = 'replace',
): M {
  const session = machine.session
  if (!session || machine.toolState || !allowsDimensions(machine)) return machine
  if (id !== null && !session.dimensions.some((entry) => entry.id === id)) return machine
  const current = machineSelectedDimensionIds(machine)
  if (id === null || modifier === 'replace') {
    if (machine.grip.dimensionId === id && current.length <= 1) return machine
    return withDimensionSelection(machine, id === null ? [] : [id])
  }
  if (modifier === 'remove' || (modifier === 'toggle' && current.includes(id)))
    return withDimensionSelection(
      machine,
      current.filter((entry) => entry !== id),
    )
  return withDimensionSelection(machine, [...current.filter((entry) => entry !== id), id])
}

/** Selects `ids` together in Modify (those the session holds; none clears). */
export function machineSelectDimensions<M extends SketchCoreMachine>(
  machine: M,
  ids: readonly string[],
): M {
  const session = machine.session
  if (!session || machine.toolState || !allowsDimensions(machine)) return machine
  return withDimensionSelection(
    machine,
    ids.filter((id) => session.dimensions.some((entry) => entry.id === id)),
  )
}

/**
 * Select string: the segments of the string of dimension `id` (`sketchDimensionString`) join the
 * selected dimensions, `id` stays the one the Inspector edits. Unchanged for a dimension that is
 * no linear one.
 */
export function machineSelectDimensionString<M extends SketchCoreMachine>(
  machine: M,
  id: string,
  resolveOutside?: OutsideLineResolver,
): M {
  const session = machine.session
  if (!session || machine.toolState || !allowsDimensions(machine)) return machine
  const string = sketchDimensionString(session.dimensions, id, measureIn(session, resolveOutside))
  if (!string) return machine
  const current = machineSelectedDimensionIds(machine)
  return withDimensionSelection(machine, [
    ...current.filter((entry) => entry !== id),
    ...string.ids.filter((entry) => entry !== id && !current.includes(entry)),
    id,
  ])
}

/**
 * A click on sketch dimension `id` in Modify (DL1): its whole string (`sketchDimensionClickIds`)
 * replaces the selection, `id` last as the one the Inspector edits; `add` (Shift) adds the string,
 * `remove` takes it out, `toggle` (Ctrl/Cmd) takes it out when all of it is selected and adds it
 * otherwise. Tab reaches the one segment through `machineSelectDimension`. Null clears.
 */
export function machineClickDimension<M extends SketchCoreMachine>(
  machine: M,
  id: string | null,
  modifier: SketchSelectionModifier = 'replace',
  resolveOutside?: OutsideLineResolver,
): M {
  const session = machine.session
  if (!session || machine.toolState || !allowsDimensions(machine)) return machine
  if (id === null) return machineSelectDimension(machine, null)
  if (!session.dimensions.some((entry) => entry.id === id)) return machine
  const ids = sketchDimensionClickIds(session.dimensions, session.chains, id, resolveOutside)
  const current = machineSelectedDimensionIds(machine)
  const without = current.filter((entry) => !ids.includes(entry))
  if (modifier === 'replace') {
    if (current.length === ids.length && ids.every((entry, i) => current[i] === entry))
      return machine
    return withDimensionSelection(machine, ids)
  }
  if (modifier === 'remove' || (modifier === 'toggle' && ids.every((e) => current.includes(e))))
    return withDimensionSelection(machine, without)
  return withDimensionSelection(machine, [...without, ...ids])
}

/** The selected sketch dimension of the session, or null (also once an edit removed it). */
export const machineSelectedDimension = (machine: SketchCoreMachine): SketchDimension | null =>
  machine.session?.dimensions.find((entry) => entry.id === machine.grip.dimensionId) ?? null

/**
 * Every selected sketch dimension the session holds, the one the Inspector edits last: the
 * multi-selection while it ends with `grip.dimensionId`, else that one alone.
 */
export function machineSelectedDimensionIds(machine: SketchCoreMachine): string[] {
  const primary = machine.grip.dimensionId
  const session = machine.session
  if (!primary || !session) return []
  const held = (id: string) => session.dimensions.some((entry) => entry.id === id)
  const ids = machine.dimensionIds
  const chosen = ids?.at(-1) === primary ? ids : [primary]
  return chosen.filter(held)
}

/**
 * Continue from start or end of the string of dimension `id`: the dimension tool in its extend
 * step with the line locked (`continueSketchDimension`). Unchanged when `id` is not at that end
 * of its string, while a tool runs, or without a session.
 */
export function machineContinueDimension<M extends SketchCoreMachine>(
  machine: M,
  id: string,
  end: 'start' | 'end',
  resolveOutside?: OutsideLineResolver,
): M {
  const session = machine.session
  if (!session || machine.toolState || !allowsDimensions(machine)) return machine
  const state = continueSketchDimension(session.dimensions, session.chains, id, end, resolveOutside)
  if (!state) return machine
  return {
    ...machine,
    tool: SKETCH_DIMENSION_TOOL,
    toolState: state,
    grip: initialGripEdit(),
  }
}

/**
 * Split on dimension `id`: the dimension tool waiting for one pick between its witnesses
 * (`splitSketchDimensionTool`); the pick splits it as one undo step and returns to Modify with
 * both pieces selected. Unchanged for a dimension that is no linear one.
 */
export function machineSplitDimension<M extends SketchCoreMachine>(machine: M, id: string): M {
  const session = machine.session
  if (!session || machine.toolState || !allowsDimensions(machine)) return machine
  const dimension = session.dimensions.find((entry) => entry.id === id)
  if (dimension?.kind !== 'linear') return machine
  return {
    ...machine,
    tool: SKETCH_DIMENSION_TOOL,
    toolState: splitSketchDimensionTool(id),
    grip: initialGripEdit(),
  }
}
