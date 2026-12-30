import { describe, expect, it } from 'vitest'
import type { ActivityScope, ActivityTask } from './activity-store'
import {
  activityAnnouncements,
  busyViewKeys,
  combinedFraction,
  currentActivity,
  ribbonActivities,
  statusActivities,
  tileActivities,
} from './scope'

let nextId = 1
const task = (scope: ActivityScope, extra: Partial<ActivityTask> = {}): ActivityTask => ({
  id: nextId++,
  kind: 'job',
  scope,
  startedAt: 0,
  state: 'running',
  ...extra,
})

const appTask = task({ kind: 'app' })
const docA = task({ kind: 'document', documentId: 'a' })
const docB = task({ kind: 'document', documentId: 'b' })
const viewA1 = task({ kind: 'view', documentId: 'a', viewKey: 'p1' }, { kind: 'view.draw' })
const viewA2 = task({ kind: 'view', documentId: 'a', viewKey: 'p2' }, { kind: 'view.draw' })
const viewB1 = task({ kind: 'view', documentId: 'b', viewKey: 'p1' }, { kind: 'view.draw' })
const all = [appTask, docA, docB, viewA1, viewA2, viewB1]
const ids = (tasks: readonly ActivityTask[]) => tasks.map((each) => each.id)

describe('activity scope filtering', () => {
  it('shows app tasks and the active document’s tasks on the ribbon edge', () => {
    expect(ids(ribbonActivities(all, 'a'))).toEqual(ids([appTask, docA]))
    expect(ids(ribbonActivities(all, null))).toEqual(ids([appTask]))
  })

  it('shows every task in the status-bar slot', () => {
    expect(statusActivities(all)).toEqual(all)
  })

  it('shows a tile only the first-draw tasks of its document and presentation', () => {
    expect(ids(tileActivities(all, 'a', 'p1'))).toEqual(ids([viewA1]))
    expect(ids(tileActivities(all, 'b', 'p1'))).toEqual(ids([viewB1]))
    expect(tileActivities(all, null, 'p1')).toEqual([])
    const otherKind = task({ kind: 'view', documentId: 'a', viewKey: 'p1' }, { kind: 'export' })
    expect(tileActivities([otherKind], 'a', 'p1')).toEqual([])
  })

  it('marks busy the views of one document whose first draw runs', () => {
    expect([...busyViewKeys(all, 'a')].sort()).toEqual(['p1', 'p2'])
    expect([...busyViewKeys(all, 'c')]).toEqual([])
  })
})

describe('combined progress', () => {
  it('sums the units of tasks that all have a total', () => {
    const one = task({ kind: 'app' }, { done: 1, total: 4 })
    const two = task({ kind: 'app' }, { done: 3, total: 4 })
    expect(combinedFraction([one, two])).toBeCloseTo(0.5)
  })

  it('is indeterminate when any task has no total, or there is none', () => {
    const known = task({ kind: 'app' }, { done: 1, total: 4 })
    expect(combinedFraction([known, appTask])).toBeNull()
    expect(combinedFraction([])).toBeNull()
  })

  it('counts a finished task as complete', () => {
    const finished = task({ kind: 'app' }, { state: 'done' })
    expect(combinedFraction([finished])).toBe(1)
  })
})

describe('current task and announcements', () => {
  it('names the newest running task, else the newest one', () => {
    const ended = task({ kind: 'app' }, { state: 'done' })
    expect(currentActivity([appTask, docA, ended])?.id).toBe(docA.id)
    expect(currentActivity([ended])?.id).toBe(ended.id)
    expect(currentActivity([])).toBeNull()
  })

  it('announces a task that appears and a shown task that ends, once each', () => {
    const running = task({ kind: 'app' })
    const started = activityAnnouncements([], [running])
    expect(started).toEqual([{ event: 'start', task: running }])
    const failed = { ...running, state: 'failed' as const, error: 'No' }
    expect(activityAnnouncements([running], [failed])).toEqual([{ event: 'end', task: failed }])
    expect(activityAnnouncements([failed], [failed])).toEqual([])
    expect(activityAnnouncements([failed], [])).toEqual([])
  })
})
