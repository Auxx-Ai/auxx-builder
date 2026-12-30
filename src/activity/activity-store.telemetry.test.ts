import { beforeEach, describe, expect, it, vi } from 'vitest'

const telemetry = vi.hoisted(() => ({
  opened: [] as {
    kind: string
    context: unknown
    key: string | undefined
    updates: unknown[]
    ended: number
  }[],
  fail: false,
}))

vi.mock('../telemetry', () => ({
  interaction: (kind: string, context?: unknown, key?: string) => {
    if (telemetry.fail) throw new Error('recorder down')
    const record = { kind, context, key, updates: [] as unknown[], ended: 0 }
    telemetry.opened.push(record)
    return {
      id: telemetry.opened.length,
      update: (next: unknown) => void record.updates.push(next),
      end: () => void record.ended++,
    }
  },
}))

import { createActivityStore } from './activity-store'

const app = { kind: 'app' } as const

beforeEach(() => {
  telemetry.opened.length = 0
  telemetry.fail = false
})

describe('activity tasks as job interactions', () => {
  it('opens job.<kind> when a task starts and ends it with how the task ended', () => {
    const store = createActivityStore(() => 0)
    const exported = store.start({ kind: 'export', scope: app })
    const imported = store.start({ kind: 'import.revit', scope: app })
    const evaluated = store.start({ kind: 'family.evaluate', scope: app })
    expect(telemetry.opened.map((each) => [each.kind, each.ended])).toEqual([
      ['job.export', 0],
      ['job.import.revit', 0],
      ['job.family.evaluate', 0],
    ])
    // Two tasks of a kind never share an interaction.
    expect(new Set(telemetry.opened.map((each) => each.key)).size).toBe(3)
    exported.done()
    imported.fail('Unreadable file')
    evaluated.canceled()
    expect(telemetry.opened.map((each) => [each.ended, each.updates])).toEqual([
      [1, [{ extra: { state: 'done' } }]],
      [1, [{ extra: { state: 'failed' } }]],
      [1, [{ extra: { state: 'canceled' } }]],
    ])
    // A call after the end changes nothing.
    exported.done()
    expect(telemetry.opened[0].ended).toBe(1)
  })

  it('carries a document open’s phases, and nothing for progress alone', () => {
    const store = createActivityStore(() => 0)
    const open = store.start({ kind: 'document.open', scope: app, phase: 'read' })
    expect(telemetry.opened[0].context).toEqual({ extra: { phase: 'read' } })
    open.update({ done: 1, total: 4 })
    open.update({ phase: 'validate' })
    open.update({ phase: 'validate', done: 2 })
    expect(telemetry.opened[0].updates).toEqual([{ extra: { phase: 'validate' } }])
  })

  it('keeps the task running when the recorder throws', () => {
    telemetry.fail = true
    const store = createActivityStore(() => 0)
    const task = store.start({ kind: 'job', scope: app })
    task.done()
    expect(store.snapshot().recent[0]).toMatchObject({ id: task.id, state: 'done' })
  })
})
