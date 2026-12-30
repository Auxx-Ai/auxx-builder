import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { edgeSegmentPoints } from '../markups/geometry/edge-hits'
import type { SideSlopeEdge } from '../measure/side-slope'
import {
  badgeEdgeId,
  EDGE_BADGE_EDITOR_WIDTH_PX,
  edgeBadgeTicks,
  type EdgeBadgePicks,
  lastPickedEdge,
  openVaryingTargets,
  paneDirection,
  pathMiddle,
  prepareSideSlopeBadges,
  prepareVaryingBadges,
  projectEdgeBadges,
  selectedAreaBadgeLayout,
  type SelectedAreaBadgeInput,
  sideSlopeBadgeHome,
  sideSlopeBadgeInputs,
  sideSlopeBadgeKey,
  varyingBadgeCenter,
  varyingBadgeHome,
  varyingBadgeInputs,
  varyingBadgeKey,
  varyingFixedPlaces,
} from './edge-badge-inputs'
import { arrangeEdgeBadges, type ArrangedEdgeBadge } from './edge-badge-layout'
import { pageToStack, stackToScreen } from '../view/page-layout'
import { edgeBadgeWidthPx, varyingTargets, varyingTargetText } from './varying-badges'

const pane = (point: Point2) => point
const write = (mm: number) => `${mm}`
const NO_PICKS: EdgeBadgePicks = { picked: [], last: null }

const square = (w: number) => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: w },
  { x: 0, y: w },
]

/** A 400 px square with one value on its first corner. */
const heldLoop = square(400).map((point, at) => ({
  ...point,
  ...(at === 0 ? { varying: { d: 100 } } : {}),
}))

const inputsOf = (
  overrides: { open?: readonly string[]; picks?: EdgeBadgePicks; loop?: typeof heldLoop } = {},
) => {
  const targets = varyingTargets({ loops: [overrides.loop ?? heldLoop] }, 'd')
  return {
    targets,
    inputs: varyingBadgeInputs({
      targets,
      open: openVaryingTargets(targets, overrides.open ?? []),
      picks: overrides.picks ?? NO_PICKS,
      textOf: (target) => varyingTargetText(target, write, pane),
      center: varyingBadgeCenter(targets.points, pane),
      toPane: pane,
    }),
  }
}

const slopeEdge = (index: number, run: number | undefined): SideSlopeEdge => ({
  loop: 0,
  index,
  middle: { x: 200, y: 0 },
  center: { x: 200, y: 200 },
  run,
})

const slopeInputsOf = (
  edges: readonly SideSlopeEdge[],
  overrides: { openKey?: string | null; picks?: EdgeBadgePicks } = {},
) =>
  sideSlopeBadgeInputs({
    markupId: 'm',
    edges,
    loops: [square(400)],
    openKey: overrides.openKey ?? null,
    picks: overrides.picks ?? NO_PICKS,
    toPane: pane,
  })

describe('varyingBadgeInputs', () => {
  const rankOf = (inputs: readonly SelectedAreaBadgeInput[], key: string) =>
    inputs.find((input) => input.key === varyingBadgeKey(key))?.rank

  it('ranks a value 3 and a blank 4, namespaced, on its edge', () => {
    const { inputs } = inputsOf({
      loop: [
        { x: 0, y: 0, varying: { d: 100 } },
        { x: 400, y: 0, varying: { d: 100 } },
        { x: 400, y: 400 },
        { x: 0, y: 400 },
      ],
    })
    const first = inputs[0]
    expect(first.key).toBe('varying:edge:0.0:0.1')
    expect(first.edge).toBe('0.0')
    expect(first.height).toBe(18)
    expect(first.width).toBe(edgeBadgeWidthPx('100'))
    // Two points with no value read no plane, so the far edge is blank.
    expect(first.rank).toBe(3)
    expect(first.tone).toBe('saved')
    expect(inputs[2].rank).toBe(4)
    expect(inputs[2].tone).toBe('blank')
  })

  it('marks a worked-out value as such, still with a value', () => {
    const loop = [
      { x: 0, y: 0, varying: { d: 100 } },
      { x: 400, y: 0, varying: { d: 200 } },
      { x: 400, y: 400, varying: { d: 300 } },
      { x: 0, y: 400 },
    ]
    const { inputs } = inputsOf({ loop })
    expect(inputs[2].worked).toBe(true)
    expect(inputs[2].rank).toBe(3)
    expect(inputs[2].tone).toBe('worked-out')
    expect(inputs[0].worked).toBe(false)
  })

  it('takes rank 0 for the open editor, at its width, and rank 1 for the other Shift targets', () => {
    const { inputs } = inputsOf({ open: ['edge:0.1:0.2', 'edge:0.2:0.3'] })
    expect(rankOf(inputs, 'edge:0.1:0.2')).toBe(0)
    expect(inputs.find((input) => input.rank === 0)?.width).toBe(EDGE_BADGE_EDITOR_WIDTH_PX)
    expect(rankOf(inputs, 'edge:0.2:0.3')).toBe(1)
  })

  it('ranks the last picked edge 1 and another picked edge 2, whatever its value', () => {
    const { inputs } = inputsOf({
      picks: {
        picked: [
          { loop: 0, index: 1 },
          { loop: 0, index: 2 },
        ],
        last: { loop: 0, index: 2 },
      },
    })
    expect(rankOf(inputs, 'edge:0.1:0.2')).toBe(2)
    expect(rankOf(inputs, 'edge:0.2:0.3')).toBe(1)
  })

  it('gives a point editor a badge of its own, rank 0, with no edge to slide along', () => {
    const { inputs, targets } = inputsOf({ open: ['point:0.1'] })
    const editor = inputs.find((input) => input.key === varyingBadgeKey('point:0.1'))
    const home = varyingBadgeHome(targets.points[1], { x: 200, y: 200 }, pane)
    expect(editor?.rank).toBe(0)
    expect(editor?.home).toEqual(home)
    expect(editor?.from).toEqual(home)
    expect(editor?.to).toEqual(home)
    expect(inputs).toHaveLength(5)
  })

  it('stands no editor for a point that is only a further Shift target', () => {
    const { inputs } = inputsOf({ open: ['edge:0.0:0.1', 'point:0.2'] })
    expect(inputs).toHaveLength(4)
  })

  it('finds a curved edge’s middle on its line', () => {
    const loop = [
      { x: 0, y: 0, bulge: 1 },
      { x: 100, y: 0 },
      { x: 100, y: 200 },
    ]
    const arcs = varyingTargets({ loops: [loop] }, 'd')
    const { middle } = varyingBadgeInputs({
      targets: arcs,
      open: [],
      picks: NO_PICKS,
      textOf: () => '—',
      center: { x: 50, y: 50 },
      toPane: pane,
    })[0]
    expect(middle.x).toBeCloseTo(50)
    expect(Math.abs(middle.y)).toBeCloseTo(50)
  })
})

describe('sideSlopeBadgeInputs', () => {
  it('ranks a slope 3 and a Vertical as blank (EB6), its tick muted, not a warning', () => {
    const [slope, vertical, zero] = slopeInputsOf([
      slopeEdge(0, 2),
      slopeEdge(1, undefined),
      slopeEdge(2, 0),
    ])
    expect(slope.rank).toBe(3)
    expect(slope.tone).toBe('saved')
    expect(vertical.rank).toBe(4)
    expect(vertical.tone).toBe('worked-out')
    expect(zero.rank).toBe(4)
    expect(slope.worked).toBe(false)
  })

  it('names its key apart from a varying badge’s, and shares the varying edge id', () => {
    const [input] = slopeInputsOf([slopeEdge(1, 2)])
    expect(input.key).toBe(sideSlopeBadgeKey('m', { loop: 0, index: 1 }))
    expect(input.key).not.toBe(varyingBadgeKey('edge:0.1:0.2'))
    expect(input.edge).toBe(inputsOf().inputs[1].edge)
    expect(input.edge).toBe(badgeEdgeId({ loop: 0, index: 1 }))
  })

  it('reaches both ends, wrapping round the loop', () => {
    const [input] = slopeInputsOf([slopeEdge(3, 2)])
    expect(input.from).toEqual({ x: 0, y: 400 })
    expect(input.to).toEqual({ x: 0, y: 0 })
  })

  it('takes rank 0 open, and the pick ranks', () => {
    const open = sideSlopeBadgeKey('m', { loop: 0, index: 0 })
    const [editor, last, other] = slopeInputsOf(
      [slopeEdge(0, undefined), slopeEdge(1, undefined), slopeEdge(2, undefined)],
      {
        openKey: open,
        picks: {
          picked: [
            { loop: 0, index: 1 },
            { loop: 0, index: 2 },
          ],
          last: { loop: 0, index: 1 },
        },
      },
    )
    expect(editor.rank).toBe(0)
    expect(editor.width).toBe(EDGE_BADGE_EDITOR_WIDTH_PX)
    expect(last.rank).toBe(1)
    expect(other.rank).toBe(2)
  })

  it('skips an edge on a loop that is gone', () => {
    expect(slopeInputsOf([{ ...slopeEdge(0, 2), loop: 7 }])).toEqual([])
  })
})

describe('lastPickedEdge', () => {
  const edge = (index: number) => ({ loop: 0, index })

  it('is a lone edge, and one that joined', () => {
    expect(lastPickedEdge(NO_PICKS, [edge(2)])).toEqual(edge(2))
    expect(lastPickedEdge({ picked: [edge(4)], last: edge(4) }, [edge(1), edge(4)])).toEqual(
      edge(1),
    )
  })

  it('keeps the one before while several join at once and it stays picked', () => {
    const before = { picked: [edge(4)], last: edge(4) }
    expect(lastPickedEdge(before, [edge(1), edge(2), edge(4)])).toEqual(edge(4))
    expect(lastPickedEdge(NO_PICKS, [edge(1), edge(2)])).toBeNull()
  })

  it('names none where the last left and several stay', () => {
    const before = { picked: [edge(1), edge(2), edge(3)], last: edge(3) }
    expect(lastPickedEdge(before, [edge(1), edge(2)])).toBeNull()
    expect(lastPickedEdge(before, [])).toBeNull()
  })
})

describe('pathMiddle', () => {
  it('finds a straight edge’s middle, and an arc’s', () => {
    expect(
      pathMiddle([
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ]),
    ).toEqual({ x: 5, y: 0 })
    const arc = edgeSegmentPoints({ x: 0, y: 0, bulge: 1 }, { x: 100, y: 0 })
    const middle = pathMiddle(arc)
    expect(middle.x).toBeCloseTo(50)
    expect(Math.abs(middle.y)).toBeCloseTo(50)
  })

  it('stays on a path with no length', () => {
    expect(
      pathMiddle([
        { x: 3, y: 4 },
        { x: 3, y: 4 },
      ]),
    ).toEqual({ x: 3, y: 4 })
  })
})

describe('edgeBadgeTicks', () => {
  const badge = (
    key: string,
    edge: string,
    tone: SelectedAreaBadgeInput['tone'],
  ): SelectedAreaBadgeInput => ({
    key,
    edge,
    rank: 3,
    worked: false,
    from: { x: 0, y: 0 },
    to: { x: 20, y: 0 },
    home: { x: 10, y: 16 },
    width: 30,
    height: 18,
    tone,
    middle: { x: 10, y: 0 },
  })
  const state = (of: 'full' | 'tick'): ArrangedEdgeBadge => ({
    state: of,
    at: { x: 0, y: 0 },
    share: 0,
    rank: 3,
    length: 20,
  })

  it('draws one tick across the edge at the line’s middle', () => {
    const ticks = edgeBadgeTicks([badge('a', '0.0', 'saved')], new Map([['a', state('tick')]]))
    expect(ticks).toEqual([{ edge: '0.0', tone: 'saved', a: { x: 10, y: -5 }, b: { x: 10, y: 5 } }])
  })

  it('draws one tick for two collapsed badges on an edge, in the tone that asks more', () => {
    const ticks = edgeBadgeTicks(
      [badge('a', '0.0', 'worked-out'), badge('b', '0.0', 'blank'), badge('c', '0.1', 'saved')],
      new Map([
        ['a', state('tick')],
        ['b', state('tick')],
        ['c', state('tick')],
      ]),
    )
    expect(ticks.map((tick) => [tick.edge, tick.tone])).toEqual([
      ['0.0', 'blank'],
      ['0.1', 'saved'],
    ])
  })

  it('draws none for a full badge, and one where only one of two collapsed', () => {
    const inputs = [badge('a', '0.0', 'saved'), badge('b', '0.0', 'blank')]
    expect(
      edgeBadgeTicks(
        inputs,
        new Map([
          ['a', state('full')],
          ['b', state('full')],
        ]),
      ),
    ).toEqual([])
    const [tick] = edgeBadgeTicks(
      inputs,
      new Map([
        ['a', state('full')],
        ['b', state('tick')],
      ]),
    )
    expect(tick.tone).toBe('blank')
  })
})

describe('varyingFixedPlaces', () => {
  const base = {
    center: { x: 200, y: 200 },
    corners: [{ x: 0, y: 0 }],
    arrow: null,
    fieldNames: ['Depth'],
    edgeBadges: [],
    labelBoxes: [],
    pane: { width: 800, height: 800 },
  }

  it('keeps clear of the corner points, and stands no switcher for one field', () => {
    const places = varyingFixedPlaces(base)
    expect(places.switcherAt).toBeNull()
    expect(places.arrowBadgeAt).toBeNull()
    expect(places.boxes).toEqual([{ left: -5.5, top: -5.5, right: 5.5, bottom: 5.5 }])
  })

  it('places the switcher and the arrow badge, which join the fixed boxes', () => {
    const places = varyingFixedPlaces({
      ...base,
      fieldNames: ['Depth', 'Floor'],
      arrow: { tail: { x: 300, y: 300 }, head: { x: 500, y: 300 }, text: '1 → 2' },
    })
    expect(places.switcherAt).toEqual({ x: 200, y: 200 })
    expect(places.arrowBadgeAt).toEqual({ x: 400, y: 300 })
    expect(places.boxes).toHaveLength(3)
  })

  it('moves the switcher off a badge’s closed home', () => {
    const places = varyingFixedPlaces({
      ...base,
      fieldNames: ['Depth', 'Floor'],
      edgeBadges: [{ home: { x: 200, y: 200 }, width: 40, height: 18 }],
    })
    expect(places.switcherAt).not.toEqual({ x: 200, y: 200 })
  })
})

describe('selectedAreaBadgeLayout', () => {
  /** A small square, shorter than any badge: every badge a tick (EB5). */
  const small = square(10)
  const tiny = () => {
    const targets = varyingTargets({ loops: [small] }, 'd')
    const toInputs = (open: readonly string[]) =>
      varyingBadgeInputs({
        targets,
        open: openVaryingTargets(targets, open),
        picks: NO_PICKS,
        textOf: (target) => varyingTargetText(target, write, pane),
        center: { x: 5, y: 5 },
        toPane: pane,
      })
    return { targets, toInputs }
  }
  const slopes = sideSlopeBadgeInputs({
    markupId: 'm',
    edges: [slopeEdge(0, 2)],
    loops: [small],
    openKey: null,
    picks: NO_PICKS,
    toPane: pane,
  })
  const run = (
    varying: readonly SelectedAreaBadgeInput[],
    sideSlope: readonly SelectedAreaBadgeInput[],
    previous: ReadonlyMap<string, ArrangedEdgeBadge> | null = null,
  ) =>
    selectedAreaBadgeLayout({
      varying,
      sideSlope,
      places: null,
      labelBoxes: [],
      previous,
      moving: false,
    })

  it('places both kinds in one pass, with one tick on an edge holding both', () => {
    const { toInputs } = tiny()
    const layout = run(toInputs([]), slopes)
    expect(layout.arranged.get(varyingBadgeKey('edge:0.0:0.1'))?.state).toBe('tick')
    expect(layout.arranged.get(slopes[0].key)?.state).toBe('tick')
    expect(layout.ticks.filter((tick) => tick.edge === '0.0')).toHaveLength(1)
    expect(layout.ticks).toHaveLength(4)
  })

  it('opens an editor on a tick, in full, and takes its tick away if it stands alone', () => {
    const { toInputs } = tiny()
    const closed = run(toInputs([]), [])
    const opened = run(toInputs(['edge:0.0:0.1']), [], closed.arranged)
    expect(opened.arranged.get(varyingBadgeKey('edge:0.0:0.1'))?.state).toBe('full')
    expect(opened.ticks.some((tick) => tick.edge === '0.0')).toBe(false)
  })

  it('leaves a point editor at its home, and every edge as it was', () => {
    const { targets, toInputs } = tiny()
    const closed = run(toInputs([]), [])
    const opened = run(toInputs(['point:0.1']), [], closed.arranged)
    const home = varyingBadgeHome(targets.points[1], { x: 5, y: 5 }, pane)
    expect(opened.arranged.get(varyingBadgeKey('point:0.1'))?.at).toEqual(home)
    expect(opened.ticks).toHaveLength(4)
  })

  it('keeps every badge clear of the fixed boxes it is given', () => {
    const inputs = inputsOf().inputs
    const box = { left: 190, top: -20, right: 210, bottom: 40 }
    const layout = selectedAreaBadgeLayout({
      varying: inputs,
      sideSlope: [],
      places: { arrowBadgeAt: null, switcherAt: { x: 1, y: 2 }, boxes: [box] },
      labelBoxes: [],
      previous: null,
      moving: false,
    })
    expect(layout.switcherAt).toEqual({ x: 1, y: 2 })
    const at = layout.arranged.get(inputs[0].key)
    expect(at?.state).toBe('full')
    expect(Math.abs((at?.at.x ?? 200) - 200)).toBeGreaterThan(10)
  })

  it('gives what the pass alone gives: the tone and middle change nothing', () => {
    const inputs = inputsOf().inputs
    const layout = run(inputs, [])
    expect(layout.arranged).toEqual(
      arrangeEdgeBadges({ badges: inputs, fixed: [], previous: null, moving: false }),
    )
  })

  it('stands still when run on its own result', () => {
    const inputs = inputsOf().inputs
    const first = run(inputs, [])
    expect(run(inputs, [], first.arranged).arranged).toEqual(first.arranged)
  })
})

describe('prepared badges and the camera', () => {
  /** A square whose four corners hold four values: every edge reads two, in some direction. */
  const rising = square(400).map((point, at) => ({ ...point, varying: { d: 100 * (at + 1) } }))
  const cameras = [
    { zoom: 1, pan: { x: 0, y: 0 } },
    { zoom: 7.3, pan: { x: -500, y: 320 } },
    { zoom: 0.05, pan: { x: 9000, y: -4000 } },
  ]
  const size = { width: 1200, height: 800 }
  const slotOf = (rotation: 0 | 90 | 180 | 270) => ({
    left: -150,
    top: 900,
    rotation,
    pageSize: { widthMm: 420, heightMm: 297 },
  })

  it('reads an edge’s two values as the screen does, at any camera, on a page turned any way', () => {
    const { edges } = varyingTargets({ loops: [rising] }, 'd')
    const read = new Set<string>()
    for (const rotation of [0, 90, 180, 270] as const) {
      const slot = slotOf(rotation)
      for (const camera of cameras) {
        const screen = (point: Point2) => stackToScreen(camera, size, pageToStack(slot, point))
        for (const edge of edges) {
          const text = varyingTargetText(edge, write, paneDirection(slot))
          expect(text).toBe(varyingTargetText(edge, write, screen))
          read.add(text)
        }
      }
    }
    // Turning the page turns some edge's reading: the direction is not ignored.
    expect(read.size).toBeGreaterThan(edges.length)
  })

  it('projects one preparation through any camera, its sizes, ranks and tones kept', () => {
    const slot = slotOf(90)
    const targets = varyingTargets({ loops: [rising] }, 'd')
    const prepared = prepareVaryingBadges({
      targets,
      open: openVaryingTargets(targets, [targets.points[2].key, targets.edges[1].key]),
      picks: { picked: [targets.edges[3].points[0]], last: null },
      textOf: (target) => varyingTargetText(target, write, paneDirection(slot)),
    })
    const views = cameras.map((camera) => {
      const toPane = (point: Point2) => stackToScreen(camera, size, pageToStack(slot, point))
      const center = varyingBadgeCenter(targets.points, toPane)
      return { toPane, center, inputs: projectEdgeBadges(prepared, { toPane, center }) }
    })
    const kept = ({ key, rank, width, tone, worked }: SelectedAreaBadgeInput) => ({
      key,
      rank,
      width,
      tone,
      worked,
    })
    for (const { toPane, center, inputs } of views) {
      expect(inputs.map(kept)).toEqual(views[0].inputs.map(kept))
      targets.edges.forEach((edge, at) => {
        expect(inputs[at].from).toEqual(toPane(edge.from))
        expect(inputs[at].to).toEqual(toPane(edge.to))
        expect(inputs[at].middle).toEqual(toPane(pathMiddle(edge.path)))
        expect(inputs[at].home).toEqual(varyingBadgeHome(edge, center, toPane))
      })
      // The point's editor stands at its home, with no edge.
      const editor = inputs[inputs.length - 1]
      expect(editor.rank).toBe(0)
      expect(editor.from).toEqual(editor.home)
      expect(editor.to).toEqual(editor.home)
    }
  })

  it('projects a Side slope badge off its loop’s middle at any camera', () => {
    const edge = slopeEdge(0, 2)
    const prepared = prepareSideSlopeBadges({
      markupId: 'm',
      edges: [edge],
      loops: [square(400)],
      openKey: null,
      picks: NO_PICKS,
    })
    for (const camera of cameras) {
      const toPane = (point: Point2) => stackToScreen(camera, size, point)
      const [input] = projectEdgeBadges(prepared, { toPane, center: { x: 0, y: 0 } })
      expect(input.home).toEqual(sideSlopeBadgeHome(edge, toPane))
      expect(input.from).toEqual(toPane({ x: 0, y: 0 }))
      expect(input.to).toEqual(toPane({ x: 400, y: 0 }))
    }
  })
})
