/**
 * Which tasks each surface shows and the progress it draws:
 *
 * - A, the ribbon edge: app tasks, and the active document's tasks;
 * - C, the status-bar slot: every shown task;
 * - B, a view tile: the `view.draw` tasks of that tile's document and presentation.
 */
import type { ActivityTask } from './activity-store'

/** Tasks for the ribbon-edge bar while `activeDocumentId` is the active document (null: none). */
export function ribbonActivities(
  tasks: readonly ActivityTask[],
  activeDocumentId: string | null | undefined,
): ActivityTask[] {
  return tasks.filter(
    (task) =>
      task.scope.kind === 'app' ||
      (task.scope.kind === 'document' &&
        !!activeDocumentId &&
        task.scope.documentId === activeDocumentId),
  )
}

/** Tasks for the status-bar slot: all of them. */
export function statusActivities(tasks: readonly ActivityTask[]): readonly ActivityTask[] {
  return tasks
}

/** The first-draw tasks of one view tile. */
export function tileActivities(
  tasks: readonly ActivityTask[],
  documentId: string | null | undefined,
  viewKey: string,
): ActivityTask[] {
  if (!documentId) return []
  return tasks.filter(
    (task) =>
      task.kind === 'view.draw' &&
      task.scope.kind === 'view' &&
      task.scope.documentId === documentId &&
      task.scope.viewKey === viewKey,
  )
}

/** The view keys of `documentId` whose first draw runs now (no delay: `aria-busy`). */
export function busyViewKeys(
  running: readonly ActivityTask[],
  documentId: string | null | undefined,
): ReadonlySet<string> {
  const keys = new Set<string>()
  if (!documentId) return keys
  for (const task of running)
    if (
      task.kind === 'view.draw' &&
      task.scope.kind === 'view' &&
      task.scope.documentId === documentId
    )
      keys.add(task.scope.viewKey)
  return keys
}

/** A task's done share from 0 to 1, or null when it has no total (indeterminate). */
export function activityFraction(task: ActivityTask): number | null {
  if (task.state === 'done') return 1
  if (!task.total || task.total <= 0 || task.done === undefined) return null
  return Math.max(0, Math.min(1, task.done / task.total))
}

/**
 * The share a bar over `tasks` shows: their units summed when every one has a total, else null
 * (indeterminate). Also null for no tasks.
 */
export function combinedFraction(tasks: readonly ActivityTask[]): number | null {
  if (!tasks.length) return null
  let done = 0
  let total = 0
  for (const task of tasks) {
    const fraction = activityFraction(task)
    if (fraction === null) return null
    const units = task.total && task.total > 0 ? task.total : 1
    done += fraction * units
    total += units
  }
  return total > 0 ? done / total : null
}

/** The task the status-bar slot names: the newest running one shown, else the newest shown. */
export function currentActivity(tasks: readonly ActivityTask[]): ActivityTask | null {
  for (let index = tasks.length - 1; index >= 0; index--)
    if (tasks[index].state === 'running') return tasks[index]
  return tasks.at(-1) ?? null
}

export interface ActivityAnnouncement {
  event: 'start' | 'end'
  task: ActivityTask
}

/**
 * What the polite live region says between two views of the status-bar slot's tasks: a task that
 * appeared started, a shown task that ended ended.
 */
export function activityAnnouncements(
  before: readonly ActivityTask[],
  after: readonly ActivityTask[],
): ActivityAnnouncement[] {
  const announcements: ActivityAnnouncement[] = []
  const previous = new Map(before.map((task) => [task.id, task]))
  for (const task of after) {
    const was = previous.get(task.id)
    if (!was) {
      announcements.push({ event: 'start', task })
      if (task.state !== 'running') announcements.push({ event: 'end', task })
    } else if (was.state === 'running' && task.state !== 'running')
      announcements.push({ event: 'end', task })
  }
  return announcements
}
