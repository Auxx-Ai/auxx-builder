import { describe, expect, it } from 'vitest'
import type { SketchChain } from '../../../geometry/sketch'
import { CLOSED_LOOP_POLICY, OPEN_CHAIN_POLICY } from '../policy'
import { PLAIN_SKETCH_MACHINE } from './machine'
import {
  coreSessionAccept,
  coreSessionAddOutput,
  coreSessionApply,
  coreSessionDirty,
  coreSessionRedo,
  coreSessionUndo,
  createCoreSession,
  PLAIN_SKETCH_LAYER,
  type SketchCoreSession,
  type SketchSessionLayer,
} from './session'

const square: SketchChain = {
  id: 'c',
  closed: true,
  vertices: [
    { id: 'a', x: 0, y: 0 },
    { id: 'b', x: 100, y: 0 },
    { id: 'd', x: 100, y: 100 },
    { id: 'e', x: 0, y: 100 },
  ],
}

describe('sketch session core (PSM-3)', () => {
  it('runs a session with no layer: steps, undo, redo, Accept', () => {
    const start = createCoreSession(PLAIN_SKETCH_LAYER, CLOSED_LOOP_POLICY, [square])
    const moved = coreSessionApply(PLAIN_SKETCH_LAYER, start, [
      { ...square, vertices: square.vertices.map((v) => (v.id === 'd' ? { ...v, x: 120 } : v)) },
    ])
    expect(coreSessionDirty(PLAIN_SKETCH_LAYER, moved)).toBe(true)
    const undone = coreSessionUndo(PLAIN_SKETCH_LAYER, moved)
    expect(undone.chains).toEqual([square])
    expect(coreSessionDirty(PLAIN_SKETCH_LAYER, undone)).toBe(false)
    expect(coreSessionRedo(PLAIN_SKETCH_LAYER, undone).chains[0].vertices[2].x).toBe(120)
    const accepted = coreSessionAccept(PLAIN_SKETCH_LAYER, moved)
    expect(accepted.status).toBe('accepted')
    // No layer: nothing beside the core fields.
    expect(Object.keys(start).sort()).toEqual(
      [
        'policy',
        'original',
        'chains',
        'past',
        'future',
        'validation',
        'lastPickChainId',
        'dimensions',
        'originalDimensions',
        'dimensionPast',
        'dimensionFuture',
      ].sort(),
    )
  })

  it('lets a layer refuse a step and carries its fields through undo', () => {
    type Counted = SketchCoreSession & { readonly steps: number; readonly stepPast: number[] }
    const layer: SketchSessionLayer<Counted, { refuse: boolean }> = {
      create: () => ({ steps: 0, stepPast: [] }),
      step: (session, next, extra, request) =>
        extra?.refuse
          ? { refused: { chains: next, lastPickChainId: request.lastPickChainId } }
          : {
              fields: { steps: session.steps + 1, stepPast: [...session.stepPast, session.steps] },
            },
      undo: (session) => ({
        steps: session.stepPast.at(-1) ?? 0,
        stepPast: session.stepPast.slice(0, -1),
      }),
      redo: (session) => ({ steps: session.steps + 1 }),
      accept: (session) => ({ steps: session.steps }),
      dirty: (session) => session.steps > 0,
    }
    const start = createCoreSession(layer, CLOSED_LOOP_POLICY, [square])
    const refused = coreSessionApply(layer, start, [], null, undefined, { refuse: true })
    expect(refused.chains).toEqual([square])
    expect(refused.refusedStep?.chains).toEqual([])
    const taken = coreSessionApply(layer, refused, [square])
    expect(taken.refusedStep).toBeUndefined()
    expect(taken.steps).toBe(1)
    expect(coreSessionUndo(layer, taken).steps).toBe(0)
  })

  it('joins an Arc output to the open chain it continues', () => {
    const line: SketchChain = {
      id: 'l',
      closed: false,
      vertices: [
        { id: 'p', x: 0, y: 0 },
        { id: 'q', x: 50, y: 0 },
      ],
    }
    const start = createCoreSession(
      PLAIN_SKETCH_LAYER,
      { ...CLOSED_LOOP_POLICY, openChains: true },
      [line],
    )
    const joined = coreSessionAddOutput(
      PLAIN_SKETCH_LAYER,
      start,
      {
        tool: 'arc',
        closed: false,
        joins: true,
        vertices: [
          { id: 'r', x: 50, y: 0, curve: { kind: 'arc', bulge: 0.5 } },
          { id: 's', x: 100, y: 0 },
        ],
      },
      () => 'n',
    )
    expect(joined.chains).toHaveLength(1)
    expect(joined.chains[0].vertices).toHaveLength(3)
  })

  describe('a Line run from or to an open end extends the chain (owner, October 23)', () => {
    const poly: SketchChain = {
      id: 'p',
      closed: false,
      vertices: [
        { id: 'a', x: 0, y: 0 },
        { id: 'b', x: 100, y: 0 },
        { id: 'c', x: 100, y: 100 },
      ],
    }
    const run = (...points: [number, number][]) => ({
      tool: 'chain' as const,
      closed: false,
      vertices: points.map(([x, y], index) => ({ id: `n${index}`, x, y })),
    })
    const add = (
      chains: SketchChain[],
      output: ReturnType<typeof run>,
      policy = OPEN_CHAIN_POLICY,
    ) =>
      coreSessionAddOutput(
        PLAIN_SKETCH_LAYER,
        createCoreSession(PLAIN_SKETCH_LAYER, policy, chains),
        output,
        () => 'new',
      )
    const xy = (chain: SketchChain) => chain.vertices.map((v) => [v.x, v.y])

    it('from the last point: appended', () => {
      const next = add([poly], run([100, 100], [0, 100]))
      expect(next.chains).toHaveLength(1)
      expect(xy(next.chains[0])).toEqual([
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
      ])
      expect(next.chains[0].id).toBe('p')
      expect(next.past).toHaveLength(1)
    })

    it('from the first point: prepended, the chain keeps its direction', () => {
      const next = add([poly], run([0, 0], [-50, 0], [-50, 50]))
      expect(next.chains).toHaveLength(1)
      expect(xy(next.chains[0])).toEqual([
        [-50, 50],
        [-50, 0],
        [0, 0],
        [100, 0],
        [100, 100],
      ])
    })

    it('a run ending on an end joins too, and one between both ends closes the chain', () => {
      expect(xy(add([poly], run([-50, -50], [0, 0])).chains[0])).toEqual([
        [-50, -50],
        [0, 0],
        [100, 0],
        [100, 100],
      ])
      const closed = add([poly], run([100, 100], [0, 100], [0, 0])).chains
      expect(closed).toHaveLength(1)
      expect(closed[0].closed).toBe(true)
      expect(xy(closed[0])).toEqual([
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
      ])
    })

    it('a run between the ends of two lines joins them into one', () => {
      const other: SketchChain = {
        id: 'q',
        closed: false,
        vertices: [
          { id: 'q1', x: 300, y: 100 },
          { id: 'q2', x: 300, y: 0 },
        ],
      }
      const next = add([poly, other], run([100, 100], [300, 100]))
      expect(next.chains).toHaveLength(1)
      expect(xy(next.chains[0])).toEqual([
        [0, 0],
        [100, 0],
        [100, 100],
        [300, 100],
        [300, 0],
      ])
    })

    it('a run that touches no end, and closed-loop sessions, add a chain of their own', () => {
      expect(add([poly], run([10, 50], [50, 50])).chains).toHaveLength(2)
      expect(add([poly], run([100, 100], [0, 100]), CLOSED_LOOP_POLICY).chains).toHaveLength(2)
    })
  })

  it('drives the plain machine with the builder tools', () => {
    let n = 0
    const context = {
      mode: 'session' as const,
      policy: CLOSED_LOOP_POLICY,
      newVertexId: () => `v${++n}`,
      newChainId: () => `c${++n}`,
      chains: [],
    }
    let machine = PLAIN_SKETCH_MACHINE.openSketchMachine(context, 'rectangle')
    const pointer = (x: number, y: number) => ({
      input: { x, y },
      mmPerPixel: 1,
      targets: { points: [], segments: [] },
    })
    machine = PLAIN_SKETCH_MACHINE.machineToolEvent(
      machine,
      { type: 'click', pointer: pointer(0, 0) },
      context,
    ).machine
    machine = PLAIN_SKETCH_MACHINE.machineToolEvent(
      machine,
      { type: 'click', pointer: pointer(40, 30) },
      context,
    ).machine
    expect(machine.session?.chains).toHaveLength(1)
    expect(machine.session?.chains[0].closed).toBe(true)
  })
})
