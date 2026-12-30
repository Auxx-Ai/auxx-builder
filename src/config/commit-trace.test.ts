import { createBruProfile } from './bru-profile'
import { afterEach, describe, expect, it } from 'vitest'
import {
  setCommitTracing,
  summarizeCommitTrace,
  takeCommitTrace,
  traceCount,
  traceEnd,
  traceNote,
  traceRender,
  traceStart,
} from './commit-trace'

afterEach(() => setCommitTracing(false))

describe('commit trace', () => {
  it('attributes late changes and draws to the right revision while resetting step totals', () => {
    const profile = createBruProfile()
    const { api } = profile
    const old = { revisionId: 'old' },
      next = { revisionId: 'next' }
    const canvas = {}
    const frame = {
      revisionId: 'old',
      at: 1,
      view: 'Plan',
      detail: 'Fine',
      preview: false,
      selectedIds: ['door'],
      mode: 'full',
      tier: 'full',
      calls: 1,
      triangles: 2,
      textures: 3,
      geometries: 4,
    }
    profile.commit(old)
    profile.draw(canvas, frame)
    profile.commit(next)
    profile.changed(old, {
      fields: [],
      full: false,
      records: { walls: { added: ['w'], removed: [], changed: [] } },
    })
    expect(api.changes()).toBeNull()
    expect(api.document()).toBe(next)
    expect(api.frame(canvas)?.revisionId).toBe('old')
    profile.changed(next, {
      fields: [],
      full: false,
      records: { instances: { added: [], removed: ['a'], changed: ['b'] } },
    })
    for (const at of [2, 3, 4]) profile.draw(canvas, { ...frame, ...next, at })
    profile.add('derived', 2)
    const step = api.take()
    expect(step.commits.map((c) => c.changed)).toEqual([{ walls: 1 }, { instances: 2 }])
    expect(step.frames.map((f) => f.at)).toEqual([1, 2, 4])
    expect(api.frame(canvas)?.firstAt).toBe(2)
    expect(api.changes()).toEqual({ instances: 2 })
    expect(step.counts.derived).toBe(2)
    expect(api.take()).toMatchObject({ counts: {}, commits: [], frames: [] })
  })
  it('carries the pending evaluation count across boundaries until replies drain', () => {
    const profile = createBruProfile()
    profile.familyPending(4)
    const open = profile.api.take()
    const waiting = profile.api.take()
    profile.familyPending(0)
    const loaded = profile.api.take()
    expect(open.counts['family.pendingEnd']).toBe(4)
    expect(waiting.counts).toMatchObject({ 'family.pendingStart': 4, 'family.pendingEnd': 4 })
    expect(loaded.counts).toMatchObject({ 'family.pendingStart': 4, 'family.pendingEnd': 0 })
    expect(profile.api.take().counts).toEqual({})
  })
  it('clips overlapping work to the first current draw on the requested canvas', () => {
    const profile = createBruProfile()
    const { api } = profile
    const canvas = {}
    const frame = {
      view: 'Plan',
      detail: 'Fine',
      preview: false,
      selectedIds: [],
      mode: 'full',
      tier: 'full',
      calls: 1,
      triangles: 1,
      geometries: 1,
      textures: 1,
      revisionId: 'next',
    }
    profile.commit(frame)
    const t = api.committedAt()!
    profile.span('domRender', t - 5, t + 10)
    profile.span('sceneDerivation', t + 2, t + 6)
    profile.span('sceneDerivation', t + 4, t + 7)
    profile.span('geometryPublication', t + 11, t + 15)
    profile.span('shaderWait', t + 14, t + 19)
    profile.span('shaderWait', t + 18, t + 21)
    profile.draw({}, { ...frame, at: t + 5 })
    profile.draw(canvas, { ...frame, preview: true, at: t + 8 })
    profile.draw(canvas, { ...frame, revisionId: 'old', at: t + 9 })
    expect(api.commitToDraw(canvas)).toBeNull()
    profile.draw(canvas, { ...frame, at: t + 22 })
    profile.span('rendererSubmission', t + 18, t + 30)
    profile.draw(canvas, { ...frame, at: t + 42 })
    const window = api.commitToDraw(canvas)!
    expect(window.ms.wall).toBeCloseTo(22)
    expect(window.ms.domRender).toBeCloseTo(10)
    expect(window.ms.sceneDerivation).toBeCloseTo(5)
    expect(window.ms.shaderWait).toBeCloseTo(7)
    expect(window.ms.covered).toBeCloseTo(21)
    expect(window.ms.residual).toBeCloseTo(1)
    profile.commit({ revisionId: 'undo' })
    expect(api.commitToDraw(canvas)).toBeNull()
  })

  it('attributes only submitted draws on the armed pane until the first committed frame', () => {
    const profile = createBruProfile()
    const { api } = profile
    const canvas = {}
    const other = {}
    const source = {
      revisionId: 'base',
      view: 'Isometric:a',
      detail: 'Fine',
      selectedIds: ['wall'],
      preview: true,
      at: 0,
      mode: 'full',
      tier: 'full',
      calls: 1,
      triangles: 1,
      geometries: 1,
      textures: 1,
    }
    const next = { ...source, revisionId: 'placed' }
    profile.commit(source)
    profile.draw(canvas, source)
    profile.draw(other, source)
    api.beginEdit(0, canvas)
    expect(profile.pendingPriorDraw(canvas, source)).toBe(false)
    profile.commit(next)
    const t = api.committedAt()!
    expect(profile.pendingPriorDraw(other, source)).toBe(false)
    for (const mismatch of [next, { view: 'other' }, { detail: 'Coarse' }, { selectedIds: [] }])
      expect(profile.pendingPriorDraw(canvas, { ...source, ...mismatch })).toBe(false)
    profile.draw(other, { ...next, preview: false, at: t + 1 }, 1)
    expect(profile.pendingPriorDraw(canvas, source)).toBe(true)
    profile.feedbackCallback(other, 'base', source.view)
    profile.feedbackCallback(canvas, 'obsolete', source.view)
    profile.draw(canvas, { ...source, at: t + 2 }, 5)
    expect(profile.pendingPriorDraw(canvas, { ...source, preview: false })).toBe(true)
    profile.feedbackCallback(canvas, 'base', source.view)
    profile.draw(canvas, { ...source, preview: false, at: t + 5 }, 3)
    expect(profile.pendingPriorDraw(canvas, source)).toBe(false)
    profile.draw(canvas, { ...next, at: t + 9 }, 4)
    profile.draw(canvas, { ...next, preview: false, at: t + 14 }, 5)
    profile.draw(canvas, { ...next, preview: false, at: t + 20 }, 6)
    expect(api.edit()).toMatchObject({
      counts: {
        'se24.draw.priorPreview': 1,
        'se24.draw.prior': 1,
        'se24.draw.currentPreview': 1,
        'se24.draw.current': 1,
      },
      ms: {
        'se24.beforeFeedback.priorPreviewMs': 2,
        'se24.afterFeedback.priorMs': 3,
        'se24.afterFeedback.currentPreviewMs': 4,
        'se24.afterFeedback.currentMs': 5,
        'se24.draw.currentMs': 5,
      },
    })
    expect(api.commitToDraw(canvas)?.at).toBe(t + 14)
    // A switch away and back is no longer the same interaction.
    profile.draw(canvas, next)
    api.beginEdit(0, canvas)
    profile.commit(source)
    profile.draw(canvas, { ...next, view: 'other' })
    profile.draw(canvas, next)
    expect(profile.pendingPriorDraw(canvas, next)).toBe(false)
    expect(api.edit()?.ms).toEqual({})
  })

  it('isolates edit visits before publication, prior replies, completion and undo', () => {
    const profile = createBruProfile()
    const { api } = profile
    const before = { revisionId: 'before' }
    const after = { revisionId: 'after' }
    profile.commit(before)
    profile.add('visits', 900)
    profile.familyPending(1)
    const at = performance.now()
    api.beginEdit(at)
    profile.add('visits', 3)
    profile.commit(after)
    profile.familyApplied(at - 1)
    profile.familyApplied(at)
    profile.familyPending(0)
    profile.findingsDone(before, true)
    profile.findingsDone(after, false)
    const first = api.edit()
    api.beginEdit(performance.now())
    expect(api.edit()).toBeNull()
    profile.commit(before)
    profile.add('visits', 4)
    expect(first).toMatchObject({
      from: 'before',
      to: 'after',
      counts: {
        visits: 3,
        'family.pendingAtInput': 1,
        'family.pendingAtRead': 0,
        'family.preexistingApplied': 1,
        'family.newApplied': 1,
        'findings.completed': 1,
        'findings.changed': 0,
      },
    })
    expect(api.edit()).toMatchObject({ from: 'after', to: 'before', counts: { visits: 4 } })
    profile.commit(after)
    expect(api.edit()).toBeNull()
    expect(api.take().counts.visits).toBe(907)
  })

  it('records nothing while off', () => {
    expect(traceStart('step')).toBeNull()
    traceCount('copied')
    traceNote('path', 'full')
    traceRender('editor', 'update', 5, 0, 5)
    setCommitTracing(true)
    const log = takeCommitTrace()
    expect(log.spans.length + log.notes.length + log.renders.length).toBe(0)
    expect(log.outside).toEqual({})
  })

  it('nests spans, keeps counters on the innermost span and notes its name', () => {
    setCommitTracing(true)
    const outer = traceStart('commit')
    traceCount('copied', 2)
    const inner = traceStart('rooms')
    traceCount('levels', 3)
    traceNote('rooms.path', 'every level')
    traceEnd(inner)
    traceEnd(outer)
    traceCount('loose')
    const summary = summarizeCommitTrace(takeCommitTrace())
    const commit = summary.steps.find((step) => step.name === 'commit')!
    const rooms = summary.steps.find((step) => step.name === 'rooms')!
    expect(commit.top).toBe(true)
    expect(rooms.top).toBe(false)
    expect(commit.counts).toEqual({ copied: 2 })
    expect(rooms.counts).toEqual({ levels: 3 })
    expect(summary.counts).toEqual({ copied: 2, levels: 3, loose: 1 })
    expect(summary.notes[0]).toMatchObject({ name: 'rooms.path', step: 'rooms' })
    // Self time leaves out the span inside; the top-level sum counts the outer span once.
    expect(commit.selfMs).toBeLessThanOrEqual(commit.ms - rooms.ms + 1e-9)
    expect(summary.topMs).toBe(commit.ms)
  })

  it('closes a span left open inside one that ends (a step that threw)', () => {
    setCommitTracing(true)
    const outer = traceStart('preview')
    traceStart('command')
    traceEnd(outer)
    const after = traceStart('commit')
    traceEnd(after)
    const summary = summarizeCommitTrace(takeCommitTrace())
    expect(summary.steps.map((step) => [step.name, step.top])).toEqual([
      ['preview', true],
      ['command', false],
      ['commit', true],
    ])
  })

  it('sums React renders per Profiler id', () => {
    setCommitTracing(true)
    traceRender('viewport', 'mount', 4, 0, 4)
    traceRender('viewport', 'update', 2, 10, 12)
    const [viewport] = summarizeCommitTrace(takeCommitTrace()).react
    expect(viewport).toEqual({ id: 'viewport', renders: 2, mounts: 1, actualMs: 6 })
  })
})
