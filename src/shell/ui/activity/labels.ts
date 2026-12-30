/**
 * The activity indicator's words (sources report kinds, the surfaces word them), in American
 * English, in one place.
 */
import type {
  ActivityAction,
  ActivityKind,
  ActivityState,
  ActivityTask,
  DocumentOpenPhase,
  ExportPhase,
} from '../../../activity/activity-store'
import { activityFraction } from '../../../activity/scope'

export const ACTIVITY_KIND_LABELS: Record<ActivityKind, string> = {
  'document.open': 'Opening document',
  'view.draw': 'Drawing objects',
  'view.prepare': 'Preparing sheets',
  'family.evaluate': 'Evaluating families',
  'kernel.load': 'Loading the geometry kernel',
  job: 'Background job',
  'import.revit': 'Importing Revit file',
  'import.ifc': 'Importing IFC file',
  'import.pdf': 'Importing PDF',
  export: 'Exporting',
  'cloud.sync': 'Syncing with the cloud',
  'geometry.joins': 'Joining geometry',
}

export const DOCUMENT_OPEN_PHASE_LABELS: Record<DocumentOpenPhase, string> = {
  read: 'reading',
  upgrade: 'upgrading',
  validate: 'checking',
  describe: 'preparing views',
  draw: 'drawing objects',
  evaluate: 'evaluating families',
  shaders: 'compiling shaders',
}

export const EXPORT_PHASE_LABELS: Record<ExportPhase, string> = {
  prepare: 'preparing',
  visibility: 'hidden lines',
  models: 'laying out sheets',
  pictures: 'pictures',
  write: 'writing',
  save: 'saving',
}

const ENDED_LABELS: Record<Exclude<ActivityState, 'running'>, string> = {
  done: 'Finished',
  failed: 'Failed',
  canceled: 'Canceled',
}

/** An ended task's button. */
export const ACTIVITY_ACTION_LABELS: Record<ActivityAction['kind'], string> = {
  report: 'Report',
}

export const ACTIVITY_TEXT = {
  slot: 'Background activity',
  idle: 'No background work',
  running: 'Running',
  recent: 'Recent',
  clear: 'Clear',
  cancel: 'Cancel',
  started: 'Started',
  ribbonBar: 'Activity',
} as const

/**
 * A task's name: its kind, with the phase of an opening document or an export ("Opening document:
 * reading", "Exporting: hidden lines").
 */
export function activityLabel(task: Pick<ActivityTask, 'kind' | 'phase'>): string {
  const kind = ACTIVITY_KIND_LABELS[task.kind]
  const phase = !task.phase
    ? undefined
    : task.kind === 'document.open'
      ? DOCUMENT_OPEN_PHASE_LABELS[task.phase as DocumentOpenPhase]
      : task.kind === 'export'
        ? EXPORT_PHASE_LABELS[task.phase as ExportPhase]
        : undefined
  return phase ? `${kind}: ${phase}` : kind
}

/** "40%" for a task with a total, else empty. */
export function activityPercent(task: ActivityTask): string {
  const fraction = activityFraction(task)
  return fraction === null ? '' : `${Math.floor(fraction * 100)}%`
}

/** One line: name, detail and percent ("Importing Revit file · tower.rvt 40%"). */
export function activityLine(task: ActivityTask): string {
  const detail = task.detail ? ` · ${task.detail}` : ''
  const percent = activityPercent(task)
  return `${activityLabel(task)}${detail}${percent ? ` ${percent}` : ''}`
}

/** An ended task's state ("Failed"). */
export function activityStateLabel(state: ActivityState): string {
  return state === 'running' ? ACTIVITY_TEXT.running : ENDED_LABELS[state]
}

/** What the live region says when a task appears or ends. */
export function activityAnnouncementText(event: 'start' | 'end', task: ActivityTask): string {
  const name = `${activityLabel(task)}${task.detail ? ` ${task.detail}` : ''}`
  if (event === 'start') return `${ACTIVITY_TEXT.started}: ${name}`
  const state = activityStateLabel(task.state)
  return task.error ? `${state}: ${name}. ${task.error}` : `${state}: ${name}`
}
