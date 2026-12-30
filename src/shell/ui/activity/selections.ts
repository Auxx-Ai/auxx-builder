/**
 * What each activity surface picks from the presenter's view (`useActivitySelection`) and when two
 * picks look the same: a surface renders again only for a change a person could see, never for a
 * progress report that moves no shown percent or bar step.
 */
import type { ActivityTask } from '../../../activity/activity-store'
import type { ActivityView } from '../../../activity/presenter'
import {
  busyViewKeys,
  combinedFraction,
  currentActivity,
  ribbonActivities,
  statusActivities,
  tileActivities,
} from '../../../activity/scope'
import { activityLabel, activityLine, activityPercent } from './labels'

/** A bar's share in whole percent steps (null: indeterminate), the finest a 2 px bar shows. */
export function barStep(fraction: number | null): number | null {
  return fraction === null ? null : Math.floor(fraction * 100) / 100
}

export interface ActivityBarPick {
  readonly kind: ActivityTask['kind']
  readonly label: string
  /** The bar's share, in `barStep` steps. */
  readonly value: number | null
  /** The chip's percent (tile only). */
  readonly percent: string
}

const barPick = (tasks: readonly ActivityTask[]): ActivityBarPick | null => {
  const current = currentActivity(tasks)
  if (!current) return null
  return {
    kind: current.kind,
    label: activityLabel(current),
    value: barStep(combinedFraction(tasks)),
    percent: activityPercent(current),
  }
}

export const ribbonBarPick = (view: ActivityView, activeDocumentId: string | null | undefined) =>
  barPick(ribbonActivities(view.shown, activeDocumentId))

export const tileBarPick = (
  view: ActivityView,
  documentId: string | null | undefined,
  viewKey: string,
) => barPick(tileActivities(view.shown, documentId, viewKey))

export function sameBarPick(a: ActivityBarPick | null, b: ActivityBarPick | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.kind === b.kind && a.label === b.label && a.value === b.value && a.percent === b.percent
}

/** The status slot's tasks; the same when each shows the same line in the same state. */
export const statusPick = (view: ActivityView) => statusActivities(view.shown)

export function sameTaskLines(a: readonly ActivityTask[], b: readonly ActivityTask[]): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every(
        (task, index) =>
          task.id === b[index].id &&
          task.state === b[index].state &&
          activityLine(task) === activityLine(b[index]),
      ))
  )
}

/** The task list's running and recent tasks (read only while the list is open). */
export const listPick = (view: ActivityView) => ({ running: view.running, recent: view.recent })

const sameRow = (a: ActivityTask, b: ActivityTask) =>
  a === b ||
  (a.id === b.id &&
    a.state === b.state &&
    a.detail === b.detail &&
    a.error === b.error &&
    !!a.cancel === !!b.cancel &&
    !!a.action === !!b.action &&
    activityPercent(a) === activityPercent(b))

const sameRows = (a: readonly ActivityTask[], b: readonly ActivityTask[]) =>
  a === b || (a.length === b.length && a.every((task, index) => sameRow(task, b[index])))

export function sameListPick(a: ReturnType<typeof listPick>, b: ReturnType<typeof listPick>) {
  return sameRows(a.running, b.running) && sameRows(a.recent, b.recent)
}

/** The presentation ids of `documentId` drawing for the first time, as one comparable key. */
export const busyViewsPick = (view: ActivityView, documentId: string | null | undefined) =>
  [...busyViewKeys(view.running, documentId)].sort().join('\n')
