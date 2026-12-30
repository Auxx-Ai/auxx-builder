/**
 * What a tab dragged onto a target does (tile drop zones): the same answer for the preview while
 * the drag runs and for the release. An edge that makes no layout is quiet: the tab goes into the
 * tile as on its middle (DZ1); at four tiles the edge says why (DZ9) and the release does the same.
 */
import type {
  TabEdgeDrop,
  TabSetMove,
  WorkspaceOperations,
  WorkspaceState,
} from '../../workspace/contracts'
import type { TileRect } from '../../workspace/geometry'
import { DROP_LIMIT_REASON, dropLayout, stripRefusal } from '../../workspace/tab-drop'
import type { TabDropTarget } from './tab-drag'

export type TabDropPlan =
  /** Into tile `tileId` (before `before` in its tab row), as a drop there always did. */
  | { kind: 'tab'; target: TabDropTarget; refused?: string }
  /** Alone in a new tile at `rect` (a share of the window's tiles, above any strip). */
  | { kind: 'edge'; drop: TabEdgeDrop; rect: TileRect }
  /** Into the main window's bottom strip (DZ4). */
  | { kind: 'strip' }

export function tabDropPlan(
  state: WorkspaceState,
  operations: WorkspaceOperations,
  presentationId: string,
  target: TabDropTarget,
): TabDropPlan {
  const windowId = target.windowId ?? null
  if (!target.side) return { kind: 'tab', target }
  if (
    target.outer &&
    target.side === 'bottom' &&
    windowId === null &&
    operations.moveToStrip &&
    operations.isStripTab?.(presentationId) &&
    !stripRefusal(state, presentationId)
  )
    return { kind: 'strip' }
  if (!operations.dropPresentation) return { kind: 'tab', target }
  const drop: TabEdgeDrop = {
    tileId: target.outer ? null : target.tileId,
    windowId,
    side: target.side,
  }
  const layout = dropLayout(state, presentationId, drop)
  if (!('reason' in layout)) return { kind: 'edge', drop, rect: layout.rect }
  return {
    kind: 'tab',
    target,
    ...(layout.reason === DROP_LIMIT_REASON && { refused: layout.reason }),
  }
}

/** Carries out `plan` for tab `presentationId`. */
export function applyTabDrop(
  operations: WorkspaceOperations,
  presentationId: string,
  plan: TabDropPlan,
): void {
  if (plan.kind === 'edge') operations.dropPresentation!(presentationId, plan.drop)
  else if (plan.kind === 'strip') operations.moveToStrip!(presentationId)
  else operations.movePresentation(presentationId, plan.target.tileId, plan.target.before)
}

/** A set's drop plan (`tabSetDropPlan`): never the bottom strip. */
export type TabSetDropPlan = Exclude<TabDropPlan, { kind: 'strip' }>

/**
 * What selected tabs dragged together onto `target` do (tab multi-select, TMSQ6): the plan of
 * their lead (`tabSetLead`), so the preview is the one a single tab shows; the bottom strip takes
 * one tab (DZ4), so its band takes the set into the tile under the pointer, as its middle does.
 */
export function tabSetDropPlan(
  state: WorkspaceState,
  operations: WorkspaceOperations,
  lead: string,
  target: TabDropTarget,
): TabSetDropPlan {
  const plan = tabDropPlan(state, operations, lead, target)
  if (plan.kind !== 'strip') return plan
  return {
    kind: 'tab',
    target: {
      tileId: target.tileId,
      ...(target.windowId !== undefined && { windowId: target.windowId }),
    },
  }
}

/** Where `plan` moves a set of tabs together (`WorkspaceOperations.moveTabs`). */
export function tabSetMove(plan: TabSetDropPlan): TabSetMove {
  if (plan.kind === 'edge') return { kind: 'drop', drop: plan.drop }
  const { tileId, before } = plan.target
  return { kind: 'tile', tileId, ...(before !== undefined && { before }) }
}
