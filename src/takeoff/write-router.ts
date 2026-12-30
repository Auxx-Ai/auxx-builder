/**
 * The write port (`TakeoffWritePort`; `src/takeoff/contract/write-port.ts`, its routing table is
 * the router here): a cell goes to the markup backend (a size, input or category of a measured row,
 * in its file or on the project's sheets), the project record's (a correction, every hand row cell)
 * or a bid's. Cells for one history make one step, whatever their number; a refused row stays out
 * and the rest go on; a destination that fails leaves the others written.
 *
 * The role is checked here first (WB11): a background file has no gate of its own. Project sheets
 * and the project record both name the destination `project` with different histories, so the
 * router remembers which backend made each undo target.
 */
import type { TakeoffRow, TakeoffRowId } from './contract/row'
import type {
  TakeoffBatchOutcome,
  TakeoffCellWrite,
  TakeoffField,
  TakeoffRefusal,
  TakeoffStepOutcome,
  TakeoffUndoOutcome,
  TakeoffUndoTarget,
  TakeoffWriteBackend,
  TakeoffWriteDestination,
  TakeoffWriteOptions,
  TakeoffWritePort,
  TakeoffWriteRow,
} from './contract/write-port'

type Backend = 'markups' | 'project' | 'bids'

export interface TakeoffRouterDeps {
  /** Why this person cannot change the rows of project `projectId` or file `documentId`; null: can. */
  editRefusal(projectId: string, documentId?: string): TakeoffRefusal | null
  /** The markup backend; null where the PDF app is not mounted. */
  markups(): TakeoffWriteBackend | null
  project: TakeoffWriteBackend
  /** The bid backend; null with no Estimator here. */
  bids(): Promise<TakeoffWriteBackend | null>
  /** A write or an undo landed: the reader's listeners ask again. */
  changed(): void
}

const invalid = (message: string): TakeoffRefusal => ({ code: 'invalid', message })
const NO_MARKUPS: TakeoffRefusal = {
  code: 'unavailable',
  message: 'Open the project’s drawings to change this row: it is written on its markup.',
}
const NO_BIDS: TakeoffRefusal = { code: 'unavailable', message: 'Bids cannot be changed here.' }

/** Where `field` of `row` goes in `options`' scope, or why it takes no write. */
export function routeOf(
  row: TakeoffWriteRow,
  field: TakeoffField,
  options: TakeoffWriteOptions,
): { destination: TakeoffWriteDestination; backend: Backend } | TakeoffRefusal {
  const forBid = field.kind === 'variable' || field.kind === 'include'
  if (options.scope === 'bid') {
    if (!forBid) return invalid('That cell is written on the takeoff.')
    return { destination: { kind: 'estimate', id: options.bidId }, backend: 'bids' }
  }
  if (forBid) return invalid('That cell is for one bid only.')
  const project = { kind: 'project', projectId: row.projectId } as const
  const { source } = row
  if (source.kind === 'hand' || field.kind === 'measure')
    return { destination: project, backend: 'project' }
  return {
    destination:
      source.scope.kind === 'project' ? project : { kind: 'file', documentId: source.scope.id },
    backend: 'markups',
  }
}

const isRefusal = (route: ReturnType<typeof routeOf>): route is TakeoffRefusal => 'code' in route

interface Group {
  destination: TakeoffWriteDestination
  backend: Backend
  cells: TakeoffCellWrite[]
}

const groupKey = (group: Pick<Group, 'destination' | 'backend'>) =>
  `${group.backend}:${JSON.stringify(group.destination)}`

const refusedStep = (group: Group, refusal: TakeoffRefusal): TakeoffStepOutcome => ({
  destination: group.destination,
  applied: [],
  refused: group.cells.map((cell) => ({ rowId: cell.row.id, refusal })),
  undo: null,
})

/** The port over `deps`. */
export function createTakeoffWritePort(
  deps: TakeoffRouterDeps,
): TakeoffWritePort & { sheetStep(target: TakeoffUndoTarget): void } {
  // Which backend made each target: the two `project` histories look alike.
  const madeBy = new WeakMap<TakeoffUndoTarget, Backend>()

  const backendOf = async (backend: Backend) =>
    backend === 'project'
      ? deps.project
      : backend === 'markups'
        ? deps.markups()
        : deps.bids().catch(() => null)

  const runGroup = async (
    group: Group,
    options: TakeoffWriteOptions,
  ): Promise<TakeoffStepOutcome> => {
    const { destination } = group
    const projectId = group.cells[0].row.projectId
    const role = deps.editRefusal(
      projectId,
      destination.kind === 'file' ? destination.documentId : undefined,
    )
    if (role) return refusedStep(group, role)
    const backend = await backendOf(group.backend)
    if (!backend) return refusedStep(group, group.backend === 'bids' ? NO_BIDS : NO_MARKUPS)
    try {
      const step = await backend.apply({ destination, cells: group.cells, options })
      if (step.undo) madeBy.set(step.undo, group.backend)
      return step
    } catch (error) {
      return refusedStep(group, {
        code: 'save-failed',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const writeBatch = async (
    cells: readonly TakeoffCellWrite[],
    options: TakeoffWriteOptions,
  ): Promise<TakeoffBatchOutcome> => {
    const groups = new Map<string, Group>()
    const early: { rowId: TakeoffRowId; refusal: TakeoffRefusal }[] = []
    for (const cell of cells) {
      const route = routeOf(cell.row, cell.field, options)
      if (isRefusal(route)) {
        early.push({ rowId: cell.row.id, refusal: route })
        continue
      }
      const key = groupKey(route)
      const group = groups.get(key)
      if (group) group.cells.push(cell)
      else groups.set(key, { ...route, cells: [cell] })
    }
    const steps: TakeoffStepOutcome[] = []
    // One at a time: a closed file opens once, and steps keep the order they ran in.
    for (const group of groups.values()) steps.push(await runGroup(group, options))
    if (early.length && !steps.length)
      steps.push({
        destination: { kind: 'project', projectId: cells[0].row.projectId },
        applied: [],
        refused: early,
        undo: null,
      })
    else if (early.length) steps[0] = { ...steps[0], refused: [...steps[0].refused, ...early] }
    const applied = steps.reduce((sum, step) => sum + step.applied.length, 0)
    const refused = steps.reduce((sum, step) => sum + step.refused.length, 0)
    if (applied) deps.changed()
    return {
      status: !applied ? 'refused' : refused ? 'partial' : 'applied',
      steps,
    }
  }

  const move = async (target: TakeoffUndoTarget, redo: boolean): Promise<TakeoffUndoOutcome> => {
    const name =
      madeBy.get(target) ??
      (target.kind === 'file' ? 'markups' : target.kind === 'estimate' ? 'bids' : 'project')
    const backend = await backendOf(name)
    if (!backend)
      return { ok: false, refusal: { code: 'gone', message: 'This step can no longer be undone.' } }
    const outcome = await (redo ? backend.redo(target) : backend.undo(target))
    if (outcome.ok) deps.changed()
    return outcome
  }

  return {
    // A step on project sheets made outside a cell write: its history is the markups'.
    sheetStep: (target) => madeBy.set(target, 'markups'),
    async writeTakeoffValue(row, field, value, options) {
      const { steps } = await writeBatch([{ row, field, value }], options)
      const step = steps[0]
      if (step?.refused.length) return { ok: false, refusal: step.refused[0].refusal }
      if (step?.undo) return { ok: true, undo: step.undo }
      return { ok: true, undo: null, noUndo: step?.noUndo ?? 'no-change' }
    },
    writeTakeoffValues: (cells, options) =>
      cells.length ? writeBatch(cells, options) : Promise.resolve({ status: 'applied', steps: [] }),
    undoTakeoffWrite: (target) => move(target, false),
    redoTakeoffWrite: (target) => move(target, true),
  }
}

/** The target a hand row step made, or a read-only row's word: a row the port would refuse. */
export const readOnlyRefusal = (row: Pick<TakeoffRow, 'readOnly'>): TakeoffRefusal | null =>
  row.readOnly ? { code: row.readOnly.code, message: row.readOnly.message } : null
