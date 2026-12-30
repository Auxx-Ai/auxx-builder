/**
 * The second slope above a roof's break: one method for every outline, so each shape is checked
 * against the same rules.
 */
import { describe, expect, it } from 'vitest'
import { slabLayerInputs } from './slab-layer-inputs'
import {
  closedMeshVolumeMm3,
  planeZ,
  slabFaceLines,
  slabFaces,
  slabMesh,
  slabSurfaceAt,
  slabSurfaceProblem,
  type SlabEdgeInput,
  type SlabSurfaceInput,
} from './slab-surface'
import type { Point2 } from './vec2'

const pitch = (rise: number) => Math.atan(rise / 12)
const ring = (points: [number, number][]): Point2[] => points.map(([x, y]) => ({ x, y }))
const rect = (w: number, d: number) =>
  ring([
    [0, 0],
    [w, 0],
    [w, d],
    [0, d],
  ]) // prettier-ignore
const turned = (points: Point2[], by: number): Point2[] =>
  points.map(({ x, y }) => ({
    x: x * Math.cos(by) - y * Math.sin(by) + 1234.5,
    y: x * Math.sin(by) + y * Math.cos(by) - 777.7,
  }))
const circle = (r: number, n: number): Point2[] =>
  Array.from({ length: n }, (_, i) => ({
    x: r * Math.cos((2 * Math.PI * i) / n),
    y: r * Math.sin((2 * Math.PI * i) / n),
  }))
const L = ring([
  [0, 0],
  [12000, 0],
  [12000, 6000],
  [7000, 6000],
  [7000, 13000],
  [0, 13000],
]) // prettier-ignore
const T = ring([
  [0, 0],
  [16000, 0],
  [16000, 7000],
  [11000, 7000],
  [11000, 12000],
  [5000, 12000],
  [5000, 7000],
  [0, 7000],
]) // prettier-ignore
const U = ring([
  [0, 0],
  [18000, 0],
  [18000, 12000],
  [12500, 12000],
  [12500, 6000],
  [5500, 6000],
  [5500, 12000],
  [0, 12000],
]) // prettier-ignore

const REFERENCE = 3000
/** An edge sloping `low` in 12 up to `atMm` and `high` in 12 above it. */
const edge = (low: number | null, high: number | null, atMm: number, overhangMm = 0) =>
  ({
    ...(low === null ? {} : { slopeRadians: pitch(low) }),
    ...(high === null ? {} : { above: { slopeRadians: pitch(high), atMm } }),
    ...(overhangMm ? { overhangMm } : {}),
  }) satisfies SlabEdgeInput
const every = (points: Point2[], ...args: Parameters<typeof edge>) =>
  points.map(() => edge(...args))
const roof = (
  outer: Point2[],
  edges: (SlabEdgeInput | undefined)[],
  more: Partial<SlabSurfaceInput> = {},
): SlabSurfaceInput => ({
  outer,
  edges,
  referenceMm: REFERENCE,
  thicknessMm: 250,
  layers: 'above',
  ...more,
})
const courtyard = ring([
  [6000, 5000],
  [6000, 9000],
  [10000, 9000],
  [10000, 5000],
]) // prettier-ignore

/** Shape, break height and the roof with a flatter (24/6) or steeper (4/12) slope above it. */
const SHAPES: Record<string, (low: number, high: number, at: number) => SlabSurfaceInput> = {
  gable: (l, h, at) =>
    roof(rect(12000, 9000), [edge(l, h, at, 400), { overhangMm: 300 }, edge(l, h, at, 400), {}]),
  hip: (l, h, at) => roof(rect(12000, 9000), every(rect(1, 1), l, h, at, 400)),
  pyramid: (l, h, at) => roof(rect(9000, 9000), every(rect(1, 1), l, h, at)),
  shed: (l, h, at) => roof(rect(12000, 6000), [edge(l, h, at)]),
  'shed over an L': (l, h, at) => roof(L, [edge(l, h, at)]),
  L: (l, h, at) => roof(L, every(L, l, h, at, 400)),
  'L with gables': (l, h, at) =>
    roof(L, [edge(l, h, at), {}, edge(l, h, at), edge(l, h, at), {}, edge(l, h, at)]),
  'L turned': (l, h, at) => roof(turned(L, 0.4), every(L, l, h, at, 400)),
  T: (l, h, at) => roof(T, every(T, l, h, at, 400)),
  'U turned': (l, h, at) => roof(turned(U, 1.1), every(U, l, h, at, 300)),
  courtyard: (l, h, at) =>
    roof(rect(16000, 14000), every(rect(1, 1), l, h, at, 400), {
      holes: [courtyard],
      holeEdges: [every(courtyard, l, h, at, 200)],
    }),
  round: (l, h, at) => roof(circle(2500, 64), every(circle(1, 64), l, h, at, 300)),
  'six sides': (l, h, at) => roof(circle(3000, 6), every(circle(1, 6), l, h, at)),
}

describe('a second slope above the break', () => {
  it('gives one closed roof on every outline, flatter and steeper above, in every layer', () => {
    for (const [name, build] of Object.entries(SHAPES))
      for (const [low, high, at] of [
        [24, 6, 1800],
        [4, 12, 400],
      ]) {
        const input = build(low, high, at),
          key = `${name} ${low}/${high}`
        expect(slabSurfaceProblem(input), key).toBeNull()
        const lines = slabFaceLines(input)
        expect(
          lines.some((line) => line.kind === 'break'),
          key,
        ).toBe(true)
        // Every break line lies at the break's height, between the two slopes.
        for (const line of lines.filter(({ kind }) => kind === 'break')) {
          expect(line.a[2], key).toBeCloseTo(REFERENCE + at, 3)
          expect(line.b[2], key).toBeCloseTo(REFERENCE + at, 3)
          expect(line.faces.filter((face) => face.endsWith('^')).length, key).toBe(1)
        }
        const total = closedMeshVolumeMm3(slabMesh(input))
        expect(total, key).toBeGreaterThan(0)
        const layers = slabLayerInputs(input, [50, 200])
        let stacked = 0
        for (const layer of layers) {
          expect(slabSurfaceProblem(layer), `${key} layer`).toBeNull()
          stacked += closedMeshVolumeMm3(slabMesh(layer))
        }
        expect(Math.abs(stacked / total - 1), `${key} layers fill the roof`).toBeLessThan(1e-6)
      }
  })

  it('carries a gambrel to the ridge its two slopes give, with upright gables', () => {
    // 30 ft wide at 24/12 up to 8 ft, then 6/12: 4 ft of run, then 11 ft.
    const foot = 304.8,
      input = roof(rect(40 * foot, 30 * foot), [
        edge(24, 6, 8 * foot),
        {},
        edge(24, 6, 8 * foot),
        {},
      ])
    const at = (y: number) =>
      (slabSurfaceAt(input, 'reference', { x: 5000, y: y * foot }) ?? NaN) - REFERENCE
    expect(at(0)).toBeCloseTo(0, 6)
    expect(at(2)).toBeCloseTo(4 * foot, 6)
    expect(at(4)).toBeCloseTo(8 * foot, 6)
    expect(at(15)).toBeCloseTo(13.5 * foot, 6)
    expect(slabFaces(input).map(({ id, above }) => [id, above])).toEqual([
      ['e0', undefined],
      ['e2', undefined],
      ['e0^', true],
      ['e2^', true],
    ])
    const kinds = slabFaceLines(input).map(({ id, kind }) => `${kind} ${id}`)
    expect(kinds).toEqual(
      expect.arrayContaining(['break e0|e0^', 'break e2|e2^', 'ridge e0^|e2^', 'gable e0^@o1']),
    )
  })

  it('keeps a steeper slope above its first one, where the lowest plane is the wrong one', () => {
    const input = roof(rect(12000, 9000), [edge(4, 12, 400), {}, edge(4, 12, 400), {}])
    expect(slabSurfaceAt(input, 'reference', { x: 6000, y: 1200 })).toBeCloseTo(REFERENCE + 400, 6)
    expect(slabSurfaceAt(input, 'reference', { x: 6000, y: 2200 })).toBeCloseTo(REFERENCE + 1400, 6)
  })

  it('makes a half-hip of an edge that slopes above the break only', () => {
    for (const overhang of [0, 300]) {
      const side = edge(10, 10, 2200, overhang),
        end = edge(null, 10, 2200, overhang)
      const input = roof(rect(12000, 9000), [side, end, side, end])
      expect(slabSurfaceProblem(input)).toBeNull()
      // The gable below, the eave of the small hip on it, and no break line around the roof.
      const kinds = new Set(slabFaceLines(input).map(({ kind }) => kind))
      expect(kinds).toEqual(new Set(['ridge', 'hip', 'eave', 'gable']))
      expect(slabSurfaceAt(input, 'reference', { x: 12000, y: 4500 })).toBeCloseTo(
        REFERENCE + 2200,
        6,
      )
      expect(slabFaces(input).find(({ id }) => id === 'e1')).toBeUndefined()
    }
  })

  it('lets each edge have its own slopes and start at its own height', () => {
    const input = roof(L, [
      edge(24, 6, 2000),
      { ...edge(18, 4, 2000), offsetMm: 300 },
      edge(24, 6, 2000),
      edge(24, 5, 2000),
      edge(20, 6, 2000),
      edge(24, 4, 2000),
    ])
    expect(slabSurfaceProblem(input)).toBeNull()
    for (const line of slabFaceLines(input).filter(({ kind }) => kind === 'break'))
      expect(line.a[2]).toBeCloseTo(REFERENCE + 2000, 3)
  })

  it('uses only the upper slope on an edge that starts at or above the break', () => {
    const high = { ...edge(12, 4, 1000, 300), offsetMm: 1400 }
    const input = roof(rect(12000, 9000), [edge(12, 4, 1000, 300), {}, high, {}])
    expect(slabSurfaceProblem(input)).toBeNull()
    const ids = slabFaces(input).map(({ id }) => id)
    expect(ids).toContain('e2^')
    expect(ids).not.toContain('e2')
    expect(slabFaceLines(input).find(({ edge: at }) => at === 2)?.kind).toBe('eave')
  })

  it('does nothing at or above the ridge, and at a wing’s ridge stays one roof', () => {
    for (const at of [3000, 4500, 9000]) {
      const input = roof(L, every(L, 12, 4, at)),
        plain = roof(
          L,
          L.map(() => ({ slopeRadians: pitch(12) })),
        )
      expect(slabSurfaceProblem(input), String(at)).toBeNull()
      if (at > 3500)
        for (const p of [
          { x: 3500, y: 9000 },
          { x: 9000, y: 3000 },
          { x: 3000, y: 3000 },
        ]) // prettier-ignore
          expect(slabSurfaceAt(input, 'reference', p)).toBeCloseTo(
            slabSurfaceAt(plain, 'reference', p) as number,
            6,
          )
    }
  })

  it('keeps every layer’s thickness square to both slopes', () => {
    const input = roof(rect(12000, 9000), [edge(24, 6, 2500), {}, edge(24, 6, 2500), {}])
    const [top, bottom] = slabLayerInputs(input, [50, 200])
    for (const [layer, mm] of [
      [top, 50],
      [bottom, 200],
    ] as const) {
      const faces = new Map(slabFaces(layer, 'underside').map((face) => [face.id, face]))
      for (const face of slabFaces(layer, 'top')) {
        const under = faces.get(face.id)!,
          p = face.polygon[0]
        const vertical = planeZ(face.plane, p) - planeZ(under.plane, p)
        expect(vertical * Math.cos(face.slopeRadians), face.id).toBeCloseTo(mm, 6)
      }
    }
  })

  it('cuts the rafters of the lower slope only', () => {
    const edges = [edge(24, 6, 2500, 400), {}, edge(24, 6, 2500, 400), {}]
    const plumb = roof(rect(12000, 9000), edges),
      cut = roof(rect(12000, 9000), edges, { rafterCut: 'two-cut-plumb', fasciaDepthMm: 150 })
    const lost = closedMeshVolumeMm3(slabMesh(plumb)) - closedMeshVolumeMm3(slabMesh(cut))
    // A wedge under each eave: (plumb height − fascia)² ÷ (2 · rise) over the eave's length.
    const left = 250 * Math.hypot(1, 2) - 150
    expect(lost / (2 * 12000 * (left ** 2 / 4))).toBeCloseTo(1, 6)
  })
})
