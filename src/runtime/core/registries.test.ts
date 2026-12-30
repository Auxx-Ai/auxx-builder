import { describe, expect, it, vi } from 'vitest'
import {
  createActivityRegistry,
  createAmendStepRegistry,
  createCancelRegistry,
  createCommitGuardRegistry,
  createHandlerGateRegistry,
  UnboundEntryError,
} from './registries'

describe('cancel registry', () => {
  it('runs every cancel in registration order and returns the names that ran', () => {
    const cancel = createCancelRegistry()
    const ran: string[] = []
    cancel.register('sections', () => ran.push('sections'))
    const offCrop = cancel.register('crop', () => ran.push('crop'))
    cancel.register('tool', () => ran.push('tool'))
    offCrop()
    offCrop()
    expect(cancel.cancelAll()).toEqual(['sections', 'tool'])
    expect(ran).toEqual(['sections', 'tool'])
  })

  it('takes a registration made while it runs from its next run', () => {
    const cancel = createCancelRegistry()
    cancel.register('first', () => cancel.register('late', () => {}))
    expect(cancel.cancelAll()).toEqual(['first'])
    expect(cancel.cancelAll()).toContain('late')
  })

  it('removes only the entry its unregister belongs to when names repeat', () => {
    const cancel = createCancelRegistry()
    const off = cancel.register('gesture', () => {})
    cancel.register('gesture', () => {})
    off()
    expect(cancel.names()).toEqual(['gesture'])
  })
})

describe('activity registry', () => {
  it('returns the first running activity in registration order', () => {
    const activity = createActivityRegistry()
    let dragging = false
    activity.register({ id: 'drag', running: () => dragging })
    const offExport = activity.register({ id: 'export', running: () => true })
    activity.register({ id: 'walk', running: () => true })
    expect(activity.runningActivity()).toBe('export')
    dragging = true
    expect(activity.runningActivity()).toBe('drag')
    dragging = false
    offExport()
    expect(activity.runningActivity()).toBe('walk')
  })

  it('is not busy with nothing running', () => {
    const activity = createActivityRegistry()
    activity.register({ id: 'drag', running: () => false, finishRefusal: () => 'refused' })
    expect(activity.isBusy()).toBe(false)
    expect(activity.finishRefusal()).toBeNull()
  })

  it('returns the first refusal of a running activity', () => {
    const activity = createActivityRegistry()
    activity.register({ id: 'idle', running: () => false, finishRefusal: () => 'idle' })
    activity.register({ id: 'free', running: () => true })
    activity.register({ id: 'sketch', running: () => true, finishRefusal: () => 'sketch' })
    expect(activity.finishRefusal()).toBe('sketch')
  })
})

describe('commit guards and amend steps', () => {
  it('returns the first refusal and asks no later guard', () => {
    const guards = createCommitGuardRegistry<{ walls: number }>()
    const asked: string[] = []
    guards.register('walk', () => (asked.push('walk'), null))
    guards.register(
      'capture',
      (candidate) => (asked.push('capture'), candidate.walls ? 'busy' : null),
    )
    guards.register('late', () => (asked.push('late'), 'late'))
    expect(guards.check({ walls: 1 })).toBe('busy')
    expect(asked).toEqual(['walk', 'capture'])
  })

  it('applies amend steps in order, in place or by replacement', () => {
    const steps = createAmendStepRegistry<{ trail: string[] }>()
    steps.register('mutates', (candidate) => {
      candidate.trail.push('a')
    })
    steps.register('replaces', (candidate) => ({ trail: [...candidate.trail, 'b'] }))
    const off = steps.register('removed', (candidate) => {
      candidate.trail.push('x')
    })
    steps.register('last', (candidate) => {
      candidate.trail.push('c')
    })
    off()
    expect(steps.apply({ trail: [] }).trail).toEqual(['a', 'b', 'c'])
  })
})

describe('binding by name', () => {
  it('replaces an entry in place, so the first binding decides the position', () => {
    const cancel = createCancelRegistry()
    const ran: string[] = []
    cancel.bind('tool', () => ran.push('tool 1'))
    cancel.bind('preview', () => ran.push('preview'))
    cancel.bind('tool', () => ran.push('tool 2'))
    cancel.cancelAll()
    expect(ran).toEqual(['tool 2', 'preview'])
  })

  it('runs reserved names in the reserved order, whatever order they are bound in', () => {
    const cancel = createCancelRegistry({ dev: true })
    cancel.reserve(['offer', 'tool', 'error'])
    cancel.bind('error', () => {})
    cancel.bind('offer', () => {})
    cancel.register('extra', () => {})
    cancel.bind('tool', () => {})
    cancel.reserve(['tool', 'late'])
    cancel.bind('late', () => {})
    expect(cancel.cancelAll()).toEqual(['offer', 'tool', 'error', 'extra', 'late'])
  })

  it('reports a reserved name nothing is bound to: thrown in development, skipped otherwise', () => {
    const strict = createCancelRegistry({ dev: true })
    strict.reserve(['offer', 'tool'])
    strict.bind('tool', () => {})
    expect(() => strict.cancelAll()).toThrow(UnboundEntryError)
    const lenient = createCancelRegistry()
    lenient.reserve(['offer', 'tool'])
    lenient.bind('tool', () => {})
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(lenient.cancelAll()).toEqual(['tool'])
    expect(report).toHaveBeenCalledOnce()
    expect(lenient.unbound()).toEqual(['offer'])
  })

  it('removes a rebound entry with the unregister of its first binding', () => {
    const steps = createAmendStepRegistry<string[]>()
    const off = steps.bind('a', (trail) => {
      trail.push('a1')
    })
    steps.bind('a', (trail) => {
      trail.push('a2')
    })
    off()
    expect(steps.apply([])).toEqual([])
  })
})

describe('anyRunning', () => {
  it('is true when one of the ids runs, and ignores ids nothing is registered for', () => {
    const activity = createActivityRegistry()
    let walking = false
    activity.bind({ id: 'walk', running: () => walking })
    activity.register({ id: 'export', running: () => false })
    expect(activity.anyRunning(['walk', 'export', 'unknown'])).toBe(false)
    walking = true
    expect(activity.anyRunning(['export', 'walk'])).toBe(true)
    expect(activity.anyRunning(['export'])).toBe(false)
    expect(activity.anyRunning([])).toBe(false)
  })

  it('asks in the order of the ids and stops at the first that runs', () => {
    const activity = createActivityRegistry()
    const asked: string[] = []
    for (const id of ['a', 'b', 'c'])
      activity.register({ id, running: () => (asked.push(id), id === 'b') })
    expect(activity.anyRunning(['c', 'b', 'a'])).toBe(true)
    expect(asked).toEqual(['c', 'b'])
  })

  it('reads the latest binding of an id', () => {
    const activity = createActivityRegistry()
    activity.bind({ id: 'drag', running: () => false })
    activity.bind({ id: 'drag', running: () => true })
    expect(activity.anyRunning(['drag'])).toBe(true)
  })
})

describe('handler gates', () => {
  type Surface = 'handler' | 'toolbar'
  const gates = (on: { group: boolean; viewOnly: boolean }) => {
    const registry = createHandlerGateRegistry<Surface>()
    const reported: string[] = []
    registry.register('group-buttons', {
      surfaces: ['toolbar'],
      active: () => on.group,
      refusal: (id) => (id === 'draw' ? '' : null),
    })
    registry.register('view-only', {
      active: () => on.viewOnly,
      refusal: (id, surface) => (id === 'zoom' || id === 'move' ? null : `view only (${surface})`),
      report: (refusal) => reported.push(refusal),
    })
    registry.register('group', {
      surfaces: ['handler'],
      active: () => on.group,
      refusal: (id) => (id === 'draw' || id === 'move' ? 'group' : null),
    })
    return { registry, reported }
  }

  it('takes the first refusal of the active gates of a surface, with its gate and report', () => {
    const { registry, reported } = gates({ group: true, viewOnly: true })
    const refused = registry.refusal('draw', 'handler')
    expect(refused).toMatchObject({ gate: 'view-only', refusal: 'view only (handler)' })
    refused?.report?.(refused.refusal)
    expect(reported).toEqual(['view only (handler)'])
    expect(registry.refusal('zoom', 'handler')).toBeNull()
  })

  it('asks a later gate when an earlier one lets the action through, and skips inactive gates', () => {
    expect(
      gates({ group: true, viewOnly: true }).registry.refusal('move', 'handler'),
    ).toMatchObject({ gate: 'group', refusal: 'group' })
    expect(gates({ group: false, viewOnly: false }).registry.refusal('draw', 'handler')).toBeNull()
  })

  it('lets the first active gate of a surface decide alone', () => {
    const both = gates({ group: true, viewOnly: true }).registry.deciding('toolbar')
    expect(both?.gate).toBe('group-buttons')
    // The view-only gate would refuse `pan`; the deciding gate lets it through.
    expect(both?.refusal('pan')).toBeNull()
    expect(both?.refusal('draw')).toBe('')
    const viewOnly = gates({ group: false, viewOnly: true }).registry.deciding('toolbar')
    expect(viewOnly?.refusal('pan')).toBe('view only (toolbar)')
    expect(gates({ group: false, viewOnly: false }).registry.deciding('toolbar')).toBeNull()
  })
})
