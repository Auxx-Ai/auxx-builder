import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deferred, flushAsync } from '../../test-support/async'

const telemetry = vi.hoisted(() => ({
  opened: [] as { kind: string; key: string | undefined; ended: number }[],
}))

vi.mock('../../telemetry', () => ({
  interaction: (kind: string, _context?: unknown, key?: string) => {
    const record = { kind, key, ended: 0 }
    telemetry.opened.push(record)
    return {
      id: telemetry.opened.length,
      update() {},
      end() {
        record.ended++
      },
    }
  },
}))

import { rollingInteraction, runCommand, timedActionHandlers } from './interaction-telemetry'
import { actionHandlers, type ActionDefinition } from './registry'
import { createLetterKeys } from './keys'

beforeEach(() => {
  telemetry.opened.length = 0
})

describe('command interactions', () => {
  it('opens command.<id> around a run and ends it once the run returns', () => {
    let openDuringRun: number | null = null
    const value = runCommand('wall', () => {
      openDuringRun = telemetry.opened.filter((each) => !each.ended).length
      return 7
    })
    expect(value).toBe(7)
    expect(openDuringRun).toBe(1)
    expect(telemetry.opened).toEqual([{ kind: 'command.wall', key: undefined, ended: 1 }])
  })

  it('ends an asynchronous action when its promise settles, also when it rejects', async () => {
    const done = deferred<void>()
    void runCommand('export', () => done.promise)
    expect(telemetry.opened[0]).toMatchObject({ kind: 'command.export', ended: 0 })
    done.resolve()
    await flushAsync()
    expect(telemetry.opened[0].ended).toBe(1)

    const failed = deferred<void>()
    const run = runCommand('import', () => failed.promise)
    failed.reject(new Error('no file'))
    await expect(run).rejects.toThrow('no file')
    await flushAsync()
    expect(telemetry.opened[1]).toMatchObject({ kind: 'command.import', ended: 1 })
  })

  it('ends the interaction and rethrows when the action throws', () => {
    expect(() =>
      runCommand('broken', () => {
        throw new Error('boom')
      }),
    ).toThrow('boom')
    expect(telemetry.opened).toEqual([{ kind: 'command.broken', key: undefined, ended: 1 }])
  })

  it('counts an action run by another (a menu item through its handler) once, as the outer one', () => {
    const handlers = timedActionHandlers({ inner: () => {}, outer: () => handlers.inner() })
    handlers.outer()
    expect(telemetry.opened.map((each) => each.kind)).toEqual(['command.outer'])
  })

  it('times every handler of the shared action registry', () => {
    const runtime = { calls: [] as string[] }
    const definitions: ActionDefinition<unknown, typeof runtime, never, unknown>[] = [
      { id: 'move', label: 'Move', surfaces: ['menu'], run: (rt) => void rt.calls.push('move') },
    ]
    actionHandlers(definitions, runtime).move()
    expect(runtime.calls).toEqual(['move'])
    expect(telemetry.opened).toEqual([{ kind: 'command.move', key: undefined, ended: 1 }])
  })

  it('times the actions the canvas letters run', () => {
    const ran: string[] = []
    const letters = createLetterKeys(
      [{ id: 'pen', bindings: [{ key: 'p' }] }],
      (id) => void ran.push(id),
      { now: () => 0, windowMs: 0, waitMs: 0, setTimer: () => 0, clearTimer: () => {} },
    )
    expect(letters.press('p')).toBe(true)
    expect(ran).toEqual(['pen'])
    expect(telemetry.opened).toEqual([{ kind: 'command.pen', key: undefined, ended: 1 }])
  })
})

describe('rolling interactions', () => {
  const fakeTimers = () => {
    let now = 0
    const pending: { at: number; run: () => void }[] = []
    return {
      timers: {
        now: () => now,
        set: (run: () => void, ms: number) => {
          const timer = { at: now + ms, run }
          pending.push(timer)
          return timer
        },
        clear: (timer: unknown) => {
          pending.splice(pending.indexOf(timer as (typeof pending)[number]), 1)
        },
      },
      pending,
      advance(ms: number) {
        now += ms
        for (
          let due = pending.find((t) => t.at <= now);
          due;
          due = pending.find((t) => t.at <= now)
        ) {
          pending.splice(pending.indexOf(due), 1)
          due.run()
        }
      },
    }
  }

  it('keeps one interaction open while input keeps coming and ends it once it is quiet', () => {
    const clock = fakeTimers()
    const hover = rollingInteraction('view-1', 300, clock.timers)
    hover.note('hover')
    clock.advance(200)
    hover.note('hover')
    clock.advance(200)
    hover.note('hover')
    // One timer per quiet period, not one per input.
    expect(clock.pending.length).toBe(1)
    expect(telemetry.opened).toEqual([{ kind: 'hover', key: 'view-1', ended: 0 }])
    clock.advance(299)
    expect(telemetry.opened[0].ended).toBe(0)
    clock.advance(1)
    expect(telemetry.opened[0].ended).toBe(1)
    hover.note('hover')
    expect(telemetry.opened.length).toBe(2)
  })

  it('ends the open kind when another kind of input comes, and ends at once on end()', () => {
    const clock = fakeTimers()
    const navigation = rollingInteraction(undefined, 200, clock.timers)
    navigation.note('navigate.scroll')
    navigation.note('navigate.zoom')
    expect(telemetry.opened.map((each) => [each.kind, each.ended])).toEqual([
      ['navigate.scroll', 1],
      ['navigate.zoom', 0],
    ])
    navigation.end()
    expect(telemetry.opened[1].ended).toBe(1)
    expect(clock.pending).toEqual([])
  })
})
