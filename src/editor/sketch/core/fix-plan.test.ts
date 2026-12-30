import { describe, expect, it } from 'vitest'
import type { SketchChain } from '../../../geometry/sketch'
import { CLOSED_LOOP_POLICY, validateSketch } from '../policy'
import {
  SKETCH_FIX_KINDS,
  sketchApplyFixes,
  sketchAutoCloseOnAccept,
  sketchFixPlan,
  sketchIssueTargets,
  sketchLandOnLooseEnd,
} from './fix-plan'
import { PLAIN_SKETCH_MACHINE } from './machine'

const policy = CLOSED_LOOP_POLICY

const chain = (id: string, points: [number, number][], closed = false): SketchChain => ({
  id,
  closed,
  vertices: points.map(([x, y], index) => ({ id: `${id}${index}`, x, y })),
})

let ids = 0
const idOptions = () => ({
  newVertexId: () => `nv${++ids}`,
  newChainId: () => `nc${++ids}`,
})

const square = (id = 'sq', size = 1000) =>
  chain(
    id,
    [
      [0, 0],
      [size, 0],
      [size, size],
      [0, size],
    ],
    true,
  )

/** A 1000 mm square as four lines, the bottom and right ones replaced by the caller. */
const sides = (bottom: [number, number][], right: [number, number][]) => [
  chain('b', bottom),
  chain('r', right),
  chain('t', [
    [1000, 1000],
    [0, 1000],
  ]),
  chain('l', [
    [0, 1000],
    [0, 0],
  ]),
]

const fixAll = (chains: SketchChain[], options = {}) => {
  const plan = sketchFixPlan(chains, policy, options)
  return { plan, ...sketchApplyFixes(chains, plan, policy, { ...idOptions(), ...options }) }
}
const valid = (chains: readonly SketchChain[]) => validateSketch(policy, chains).valid

describe('duplicates (SLP16)', () => {
  it('removes the later-drawn of two equal lines, even when it belongs to the loop (+1 related cases)', () => {
    {
      const line = chain('d', [
        [1000, 0],
        [0, 0],
      ])
      const chains = [line, square()]
      expect(valid(chains)).toBe(false)
      const { plan, chains: fixed, applied } = fixAll(chains)
      expect(plan.counts.duplicate).toBe(1)
      expect(plan.fixes[0]).toMatchObject({ kind: 'duplicate', segment: { chainId: 'sq' } })
      expect(applied).toBe(plan.fixes.length)
      expect(valid(fixed)).toBe(true)
    }
    {
      const inside = chain('in', [
        [200, 0],
        [400, 0],
      ])
      expect(sketchFixPlan([square(), inside], policy).counts.duplicate).toBe(1)
      const partial = chain('part', [
        [-100, 0],
        [400, 0],
      ])
      expect(sketchFixPlan([square(), partial], policy).counts.duplicate).toBe(0)
    }
  })
})

describe('strays (SLP13)', () => {
  it('deletes a lone line or two-segment line far from everything (+1 related cases)', () => {
    {
      const lone = chain('x', [
        [3000, 0],
        [3500, 0],
      ])
      const bent = chain('y', [
        [3000, 500],
        [3500, 500],
        [3500, 900],
      ])
      const { plan, chains: fixed } = fixAll([square(), lone, bent])
      expect(plan.counts.stray).toBe(2)
      expect(plan.counts.gap).toBe(0)
      expect(plan.preview.removed).toHaveLength(2)
      expect(valid(fixed)).toBe(true)
    }
    {
      const near = chain('n', [
        [1000.5, 300],
        [1500, 300],
      ])
      expect(sketchFixPlan([square(), near], policy).counts.stray).toBe(0)
    }
  })
})

describe('overshoots (SLP15)', () => {
  it('trims two lines that run past each other at a corner, so they join (+3 related cases)', () => {
    {
      const chains = sides(
        [
          [0, 0],
          [1005, 0],
        ],
        [
          [1000, -5],
          [1000, 1000],
        ],
      )
      const { plan, chains: fixed } = fixAll(chains)
      expect(plan.counts.overshoot).toBe(2)
      expect(plan.counts.gap).toBe(0)
      expect(plan.preview.trimmed).toHaveLength(2)
      expect(plan.preview.rings[0]).toEqual({ x: 1000, y: 0 })
      expect(valid(fixed)).toBe(true)
    }
    {
      const chains = sides(
        [
          [0, 0],
          [1060, 0],
        ],
        [
          [1000, -60],
          [1000, 1000],
        ],
      )
      expect(sketchFixPlan(chains, policy).counts.overshoot).toBe(0)
    }
    {
      const across = chain('a', [
        [500, 500],
        [500, -5],
      ])
      expect(sketchFixPlan([square(), across], policy).counts.overshoot).toBe(0)
    }
    {
      const chains = sides(
        [
          [0, 0],
          [1005, 0],
        ],
        [
          [1000, -5],
          [1000, 1000],
        ],
      )
      const pinned = (_chainId: string, vertexId: string) => vertexId === 'b1'
      expect(sketchFixPlan(chains, policy, { pinned }).counts.overshoot).toBe(0)
    }
  })
})

describe('T joins (SLP14)', () => {
  // The right side stops 0.5 mm short of the bottom, which runs 10 mm past it.
  const shortOfBottom = () =>
    sides(
      [
        [0, 0],
        [1010, 0],
      ],
      [
        [1000, 0.5],
        [1000, 1000],
      ],
    )

  it('moves the end onto the line and trims the short stub past it (+2 related cases)', () => {
    {
      const { plan, chains: fixed } = fixAll(shortOfBottom())
      expect(plan.counts['t-join']).toBe(1)
      expect(plan.fixes[0]).toMatchObject({
        kind: 't-join',
        end: { chainId: 'r', vertexId: 'r0' },
        segment: { chainId: 'b', startVertexId: 'b0' },
        at: { x: 1000, y: 0 },
      })
      expect(valid(fixed)).toBe(true)
    }
    {
      const stub = chain('s', [
        [500, 0.5],
        [500, 400],
      ])
      expect(sketchFixPlan([square(), stub], policy).counts['t-join']).toBe(0)
    }
    {
      const pinned = (_chainId: string, vertexId: string) => vertexId === 'b1'
      expect(sketchFixPlan(shortOfBottom(), policy, { pinned }).counts['t-join']).toBe(0)
    }
  })
})

describe('gaps and the run (SLP17)', () => {
  it('closes the gaps left with SCM16 pairing (+3 related cases)', () => {
    {
      const chains = sides(
        [
          [0, 0],
          [1000, 0],
        ],
        [
          [1000.4, 0],
          [1000, 1000],
        ],
      )
      const { plan, chains: fixed } = fixAll(chains)
      expect(plan.fixes).toEqual([expect.objectContaining({ kind: 'gap', gap: 'merge' })])
      expect(plan.preview.rings).toHaveLength(1)
      expect(valid(fixed)).toBe(true)
    }
    {
      const chains = [
        ...sides(
          [
            [0, 0],
            [1005, 0],
          ],
          [
            [1000, -5],
            [1000, 1000],
          ],
        ).slice(0, 3),
        // The left side 0.3 mm short of the bottom-left corner: a gap.
        chain('l', [
          [0, 1000],
          [0, 0.3],
        ]),
        chain('dup', [
          [1000, 1000],
          [0, 1000],
        ]),
        chain('far', [
          [5000, 0],
          [5200, 0],
        ]),
      ]
      const { plan, chains: fixed, applied } = fixAll(chains)
      const order = plan.fixes.map((fix) => SKETCH_FIX_KINDS.indexOf(fix.kind))
      expect(order).toEqual([...order].sort((a, b) => a - b))
      expect(plan.counts).toMatchObject({ duplicate: 1, stray: 1, overshoot: 2, gap: 1 })
      expect(applied).toBe(plan.fixes.length)
      expect(valid(fixed)).toBe(true)
    }
    {
      const chains = [
        square(),
        chain('far', [
          [5000, 0],
          [5200, 0],
        ]),
        chain('dup', [
          [0, 0],
          [1000, 0],
        ]),
      ]
      const plan = sketchFixPlan(chains, policy)
      const result = sketchApplyFixes(chains, plan, policy, { ...idOptions(), kinds: ['stray'] })
      expect(result.applied).toBe(1)
      expect(result.chains.map((c) => c.id)).toEqual(['sq', 'dup'])
    }
    {
      const plan = sketchFixPlan([square()], policy)
      expect(plan.fixes).toEqual([])
      expect(sketchApplyFixes([square()], plan, policy, idOptions()).applied).toBe(0)
    }
  })
})

describe("Accept's auto-close (SLP8)", () => {
  const gapOf = (gapMm: number) =>
    sides(
      [
        [0, 0],
        [1000, 0],
      ],
      [
        [1000 + gapMm, 0],
        [1000, 1000],
      ],
    )

  it('closes gaps under the merge distance when they are the only problem (+1 related cases)', () => {
    {
      const chains = gapOf(0.3)
      const result = sketchAutoCloseOnAccept(
        chains,
        validateSketch(policy, chains),
        policy,
        idOptions(),
      )
      expect(result?.closed).toBe(1)
      expect(valid(result!.chains)).toBe(true)
    }
    {
      const wide = gapOf(5)
      expect(sketchAutoCloseOnAccept(wide, validateSketch(policy, wide), policy, idOptions())).toBe(
        null,
      )
      const stray = [
        square(),
        chain('x', [
          [3000, 0],
          [3000.5, 0],
        ]),
      ]
      expect(
        sketchAutoCloseOnAccept(stray, validateSketch(policy, stray), policy, idOptions()),
      ).toBe(null)
      const crossing = [
        ...gapOf(0.3),
        chain(
          'c',
          [
            [200, 200],
            [800, 800],
          ],
          true,
        ),
        chain(
          'd',
          [
            [200, 800],
            [800, 200],
            [800, 800],
          ],
          true,
        ),
      ]
      const validation = validateSketch(policy, crossing)
      expect(validation.issues.some((issue) => issue.kind !== 'open-chain')).toBe(true)
      expect(sketchAutoCloseOnAccept(crossing, validation, policy, idOptions())).toBe(null)
    }
  })
})

describe('issue targets (SLP12)', () => {
  it('one target per loose end, nearest the view first, focused on the end segment (+1 related cases)', () => {
    {
      const chains = [
        chain('u', [
          [0, 0],
          [1000, 0],
          [1000, 1000],
          [0, 1000],
        ]),
      ]
      const validation = validateSketch(policy, chains)
      const targets = sketchIssueTargets(chains, validation, { x: 0, y: 900 })
      expect(targets.map((target) => target.point)).toEqual([
        { x: 0, y: 1000 },
        { x: 0, y: 0 },
      ])
      expect(targets[0].focus).toEqual([{ chainId: 'u', startVertexId: 'u2' }])
      expect(targets[1].focus).toEqual([{ chainId: 'u', startVertexId: 'u0' }])
      const { min, max } = targets[0].bounds
      expect(min.x < 0 && min.y < 1000 && max.x > 0 && max.y > 1000).toBe(true)
    }
    {
      const chains = [
        chain('o', [
          [3000, 0],
          [3000, 100],
          [3100, 100],
        ]),
        chain(
          'c',
          [
            [0, 0],
            [100, 100],
            [100, 0],
            [0, 100],
          ],
          true,
        ),
      ]
      const targets = sketchIssueTargets(chains, validateSketch(policy, chains), { x: 50, y: 50 })
      const kinds = targets.map((target) => target.kind)
      expect(kinds.lastIndexOf('open-chain')).toBeLessThan(kinds.indexOf('crossing'))
      const crossing = targets.find((target) => target.kind === 'crossing')!
      expect(crossing.focus).toHaveLength(2)
    }
  })
})

describe('landing on loose ends (SLP10)', () => {
  const open = chain('o', [
    [0, 0],
    [100, 0],
  ])

  it('lands exactly on a loose end within the snap distance, else stays (+1 related cases)', () => {
    {
      expect(sketchLandOnLooseEnd([open], { x: 101, y: 2 }, 5, policy)).toEqual({ x: 100, y: 0 })
      expect(sketchLandOnLooseEnd([open], { x: 110, y: 0 }, 5, policy)).toEqual({ x: 110, y: 0 })
      expect(sketchLandOnLooseEnd([open], { x: 101, y: 0 }, 0, policy)).toEqual({ x: 101, y: 0 })
    }
    {
      expect(sketchLandOnLooseEnd([open], { x: 101, y: 0 }, 5, policy, 'o')).toEqual({
        x: 101,
        y: 0,
      })
      expect(sketchLandOnLooseEnd([open], { x: 1, y: 0 }, 5, policy, 'o')).toEqual({ x: 0, y: 0 })
    }
  })
})

describe('the machine', () => {
  let n = 0
  const context = (landingSnapMm?: number) => ({
    mode: 'session' as const,
    policy,
    newVertexId: () => `mv${++n}`,
    newChainId: () => `mc${++n}`,
    chains: [],
    ...(landingSnapMm !== undefined ? { landingSnapMm } : {}),
  })
  const pointer = (x: number, y: number) => ({
    input: { x, y },
    mmPerPixel: 1,
    targets: { points: [], segments: [] },
  })

  it('fixes every issue as one session undo step', () => {
    const chains = [
      square(),
      chain('far', [
        [5000, 0],
        [5200, 0],
      ]),
      chain('dup', [
        [0, 0],
        [1000, 0],
      ]),
    ]
    const machine = PLAIN_SKETCH_MACHINE.openSketchMachine(
      { mode: 'session', policy },
      'modify',
      chains,
    )
    const before = machine.session!.past.length
    const step = PLAIN_SKETCH_MACHINE.machineFixIssues(machine, context())
    expect(step.applied).toBe(2)
    expect(step.machine.session!.past.length).toBe(before + 1)
    expect(step.machine.session!.past.at(-1)).toEqual(chains)
    expect(step.machine.session!.validation.valid).toBe(true)
    expect(PLAIN_SKETCH_MACHINE.machineFixIssues(step.machine, context()).applied).toBe(0)
  })

  it('lands a Line tool point on a loose end only with a landing distance', () => {
    const existing = chain('o', [
      [0, 0],
      [100, 0],
    ])
    const draw = (landingSnapMm?: number) => {
      let machine = PLAIN_SKETCH_MACHINE.openSketchMachine({ mode: 'session', policy }, 'chain', [
        existing,
      ])
      for (const [x, y] of [
        [50, 300],
        [102, 1],
      ] as const)
        machine = PLAIN_SKETCH_MACHINE.machineToolEvent(
          machine,
          { type: 'click', pointer: pointer(x, y) },
          context(landingSnapMm),
        ).machine
      machine = PLAIN_SKETCH_MACHINE.machineToolEvent(
        machine,
        { type: 'enter' },
        context(landingSnapMm),
      ).machine
      return machine.session!.chains.flatMap((c) => c.vertices.map(({ x, y }) => ({ x, y })))
    }
    expect(draw(5)).toContainEqual({ x: 100, y: 0 })
    expect(draw(5)).not.toContainEqual({ x: 102, y: 1 })
    expect(draw()).toContainEqual({ x: 102, y: 1 })
  })
})
