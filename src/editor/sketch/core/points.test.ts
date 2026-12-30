import { describe, expect, it } from 'vitest'
import type { SketchChain } from '../../../geometry/sketch'
import type { SketchSelection } from '../grip-edit'
import { CLOSED_LOOP_POLICY, OPEN_CHAIN_POLICY, validateSketch } from '../policy'
import { PLAIN_SKETCH_MACHINE } from './machine'
import {
  sketchChainSelection,
  sketchCloseGaps,
  sketchCloseGapsPlan,
  sketchConnectPlan,
  sketchLooseEnds,
  sketchMergePoints,
  sketchPointsMessages,
} from './points'

const chain = (id: string, points: [string, number, number][], closed = false): SketchChain => ({
  id,
  closed,
  vertices: points.map(([vid, x, y]) => ({ id: vid, x, y })),
})
const v = (chainId: string, vertexId: string): SketchSelection => ({
  kind: 'vertex',
  chainId,
  vertexId,
})
const messages = sketchPointsMessages()

/** An open U: three sides of a square. */
const u = chain('u', [
  ['a', 0, 0],
  ['b', 100, 0],
  ['c', 100, 100],
  ['d', 0, 100],
])

let ids = 0
const context = {
  newVertexId: () => `nv${++ids}`,
  newChainId: () => `nc${++ids}`,
  mode: 'session' as const,
  chains: [],
}

const open = (policy: typeof OPEN_CHAIN_POLICY, chains: SketchChain[]) =>
  PLAIN_SKETCH_MACHINE.openSketchMachine({ mode: 'session', policy }, 'modify', chains)

describe('Connect (SCM9, SCM10)', () => {
  it('refuses anything but two points, the same place and an existing straight line', () => {
    const pair = chain('p', [
      ['x', 0, 0],
      ['y', 50, 0],
    ])
    const other = chain('q', [
      ['z', 0, 0],
      ['w', 0, 80],
    ])
    const policy = CLOSED_LOOP_POLICY
    expect(sketchConnectPlan([u], [v('u', 'a')], policy)).toEqual({
      ok: false,
      reason: messages.selectTwo,
    })
    expect(
      sketchConnectPlan(
        [u],
        [v('u', 'a'), { kind: 'segment', chainId: 'u', startVertexId: 'b' }],
        policy,
      ),
    ).toMatchObject({ ok: false, reason: messages.selectTwo })
    expect(sketchConnectPlan([pair, other], [v('p', 'x'), v('q', 'z')], policy)).toMatchObject({
      ok: false,
      reason: messages.samePlace,
    })
    expect(sketchConnectPlan([pair], [v('p', 'y'), v('p', 'x')], policy)).toMatchObject({
      ok: false,
      reason: messages.connected,
    })
    expect(sketchConnectPlan([u], [v('u', 'd'), v('u', 'a')], policy)).toMatchObject({
      ok: true,
      from: { vertexId: 'd' },
      to: { vertexId: 'a' },
    })
  })

  it('refuses the axis line', () => {
    const axis = chain('axis', [
      ['s', 0, -50],
      ['t', 0, 50],
    ])
    const policy = { ...CLOSED_LOOP_POLICY, axis: { chainId: 'axis' } }
    expect(sketchConnectPlan([u, axis], [v('u', 'b'), v('axis', 't')], policy)).toMatchObject({
      ok: false,
      reason: messages.axis,
    })
  })

  it('closes an open chain onto its own start in a session of open lines, the new line selected', () => {
    const machine = open(OPEN_CHAIN_POLICY, [u])
    const selected = {
      ...machine,
      grip: { ...machine.grip, selection: [v('u', 'd'), v('u', 'a')] },
    }
    const { machine: next, error } = PLAIN_SKETCH_MACHINE.machineConnectPoints(selected, context)
    expect(error).toBe('')
    expect(next.session!.chains).toHaveLength(1)
    expect(next.session!.chains[0]).toMatchObject({ id: 'u', closed: true })
    expect(next.session!.chains[0].vertices.map((vertex) => vertex.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ])
    expect(next.grip.selection).toEqual([{ kind: 'segment', chainId: 'u', startVertexId: 'd' }])
  })

  it('joins two open chains into one in a session of open lines', () => {
    const left = chain('l', [
      ['a', 0, 0],
      ['b', 0, 100],
    ])
    const right = chain('r', [
      ['c', 100, 100],
      ['d', 100, 0],
    ])
    const machine = open(OPEN_CHAIN_POLICY, [left, right])
    const selected = {
      ...machine,
      grip: { ...machine.grip, selection: [v('l', 'b'), v('r', 'c')] },
    }
    const next = PLAIN_SKETCH_MACHINE.machineConnectPoints(selected, context).machine
    expect(next.session!.chains).toHaveLength(1)
    expect(next.session!.chains[0].vertices.map((vertex) => [vertex.x, vertex.y])).toEqual([
      [0, 0],
      [0, 100],
      [100, 100],
      [100, 0],
    ])
  })

  it('adds a line that makes a closed-loop session valid', () => {
    const machine = open(CLOSED_LOOP_POLICY, [u])
    expect(validateSketch(CLOSED_LOOP_POLICY, machine.session!.chains).valid).toBe(false)
    const selected = {
      ...machine,
      grip: { ...machine.grip, selection: [v('u', 'a'), v('u', 'd')] },
    }
    const next = PLAIN_SKETCH_MACHINE.machineConnectPoints(selected, context).machine
    expect(validateSketch(CLOSED_LOOP_POLICY, next.session!.chains).valid).toBe(true)
    expect(next.session!.past).toHaveLength(1)
  })

  it('leaves the machine as it was with the reason when it cannot run', () => {
    const machine = open(CLOSED_LOOP_POLICY, [u])
    const result = PLAIN_SKETCH_MACHINE.machineConnectPoints(machine, context)
    expect(result.machine).toBe(machine)
    expect(result.error).toBe(messages.selectTwo)
  })
})

describe('Merge points (SCM14)', () => {
  const policy = CLOSED_LOOP_POLICY

  it('closes an open chain whose two ends merge, at the first point selected', () => {
    const nearlyClosed = chain('n', [
      ['a', 0, 0],
      ['b', 100, 0],
      ['c', 100, 100],
      ['d', 0.4, 0.3],
    ])
    const step = sketchMergePoints([nearlyClosed], [v('n', 'd'), v('n', 'a')], policy)
    expect(step.ok).toBe(true)
    if (!step.ok) return
    const [closed] = step.chains
    expect(closed.closed).toBe(true)
    expect(closed.vertices).toHaveLength(3)
    expect(closed.vertices[0]).toMatchObject({ id: 'd', x: 0.4, y: 0.3 })
    expect(step.selection).toEqual([v('n', 'd')])
    expect(validateSketch(policy, step.chains).valid).toBe(true)
  })

  it('removes the segment between neighbours and refuses when the line would vanish', () => {
    const step = sketchMergePoints([u], [v('u', 'b'), v('u', 'c')], policy, { at: 'center' })
    expect(step.ok).toBe(true)
    if (step.ok) {
      expect(step.chains[0].vertices.map((vertex) => vertex.id)).toEqual(['a', 'b', 'd'])
      expect(step.chains[0].vertices[1]).toMatchObject({ x: 100, y: 50 })
    }
    const two = chain('t', [
      ['x', 0, 0],
      ['y', 10, 0],
    ])
    expect(sketchMergePoints([two], [v('t', 'x'), v('t', 'y')], policy)).toEqual({
      ok: false,
      reason: messages.vanish,
    })
  })

  it('joins the ends of two open chains into one chain', () => {
    const left = chain('l', [
      ['a', 0, 0],
      ['b', 0, 100],
    ])
    const right = chain('r', [
      ['c', 2, 101],
      ['d', 100, 100],
    ])
    const step = sketchMergePoints([left, right], [v('l', 'b'), v('r', 'c')], policy)
    expect(step.ok).toBe(true)
    if (!step.ok) return
    expect(step.chains).toHaveLength(1)
    expect(step.chains[0].vertices.map((vertex) => [vertex.id, vertex.x, vertex.y])).toEqual([
      ['a', 0, 0],
      ['b', 0, 100],
      ['d', 100, 100],
    ])
  })

  it('moves a point onto a middle point of another chain and keeps both chains', () => {
    const stub = chain('s', [
      ['x', 50, 50],
      ['y', 50, 10],
    ])
    const step = sketchMergePoints([u, stub], [v('u', 'b'), v('s', 'y')], policy)
    expect(step.ok).toBe(true)
    if (step.ok) {
      expect(step.chains).toHaveLength(2)
      expect(step.chains[1].vertices[1]).toMatchObject({ id: 'y', x: 100, y: 0 })
    }
  })

  it('keeps a pinned point where it is, whichever was selected first', () => {
    const left = chain('l', [
      ['a', 0, 0],
      ['b', 0, 100],
    ])
    const right = chain('r', [
      ['c', 10, 100],
      ['d', 100, 100],
    ])
    const step = sketchMergePoints([left, right], [v('l', 'b'), v('r', 'c')], policy, {
      at: 'center',
      pinned: (chainId) => chainId === 'r',
    })
    expect(step.ok).toBe(true)
    if (step.ok) {
      expect(step.chains).toHaveLength(1)
      expect(step.chains[0].vertices.find((vertex) => vertex.id === 'c')).toMatchObject({
        x: 10,
        y: 100,
      })
      expect(step.selection).toEqual([v('r', 'c')])
    }
  })
})

describe('Select chain (SCM15)', () => {
  it('selects every segment of the chains joined through coincident points, and no others', () => {
    const a = chain('a', [
      ['1', 0, 0],
      ['2', 100, 0],
    ])
    const b = chain('b', [
      ['3', 100, 0],
      ['4', 100, 100],
      ['5', 0, 0],
    ])
    const apart = chain('c', [
      ['6', 500, 500],
      ['7', 600, 500],
    ])
    const selection = sketchChainSelection([a, b, apart], 'b', CLOSED_LOOP_POLICY)
    expect(selection[0]).toEqual({ kind: 'segment', chainId: 'b', startVertexId: '3' })
    expect(selection).toHaveLength(3)
    expect(selection.some((item) => item.chainId === 'c')).toBe(false)
  })
})

describe('Close gaps (SCM16)', () => {
  const policy = CLOSED_LOOP_POLICY

  it('finds the loose ends the loop check reports', () => {
    const left = chain('l', [
      ['a', 0, 0],
      ['b', 0, 100],
    ])
    const top = chain('t', [
      ['c', 0, 100],
      ['d', 100, 100],
    ])
    expect(sketchLooseEnds([left, top], policy).map((end) => end.vertexId)).toEqual(['a', 'd'])
  })

  it('merges a tiny gap, connects a wide one, and leaves a valid loop', () => {
    // Three sides of a square drawn as separate lines: one corner 0.5 mm apart, one side missing.
    const bottom = chain('b', [
      ['a', 0, 0],
      ['b', 100, 0],
    ])
    const right = chain('r', [
      ['c', 100.5, 0],
      ['d', 100, 100],
    ])
    const top = chain('t', [
      ['e', 100, 100],
      ['f', 0, 100],
    ])
    const chains = [bottom, right, top]
    const plan = sketchCloseGapsPlan(chains, policy)
    expect(plan.map((gap) => gap.kind)).toEqual(['merge', 'connect'])
    const result = sketchCloseGaps(chains, plan, policy, context)
    expect(result.closed).toBe(2)
    expect(validateSketch(policy, result.chains).valid).toBe(true)
  })

  it('never pairs the two ends of one two-point line', () => {
    const lone = chain('l', [
      ['a', 0, 0],
      ['b', 100, 0],
    ])
    expect(sketchCloseGapsPlan([lone], policy)).toEqual([])
  })
})
