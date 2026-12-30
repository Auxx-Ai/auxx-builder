/**
 * Linked items on the fits real sheets have: non-round moves, a hair of turn and scale between
 * sheets, at 1:96 and 1:192, where saved points differ at a seam by the page grid. Seeded, so a
 * failure repeats. `seam-items.test.ts` holds the behaviour on integer frames.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { measureValue } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { SeamCell, SeamFrame } from '../takeoff/seam-cut'
import { PdfHistory, runPdfCommand } from './history'
import { addMarkupsMutation, setMarkupGeometriesMutation } from './markups'
import { seamCutMutation, seamDraftRefusal, seamRecutMutation } from './seam-items'
import { markupHistory, T0 } from './test-fixtures'

/** Mulberry32: the same seed, the same run. */
function randoms(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
type Random = () => number
const between = (random: Random, low: number, high: number) => low + (high - low) * random()

interface Fit {
  toGrid(point: Point2): Point2
  toPage(point: Point2): Point2
}

function fitOf(ratio: number, turn: number, stretch: number, x: number, y: number): Fit {
  const scale = ratio * (1 + stretch)
  const cos = Math.cos(turn)
  const sin = Math.sin(turn)
  return {
    toGrid: (p) => ({
      x: scale * (p.x * cos - p.y * sin) + x,
      y: scale * (p.x * sin + p.y * cos) + y,
    }),
    toPage: (p) => {
      const dx = (p.x - x) / scale
      const dy = (p.y - y) / scale
      return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos }
    },
  }
}

const SEAM_X = 30_000.123
const WIDE = 60_000
const TALL = 40_000

/** Two sheets meeting at x = `SEAM_X` in grid mm, each cell through its own page and back. */
function sheets(random: Random, ratio: number, exact: boolean) {
  const left = fitOf(ratio, 0, 0, between(random, -40, 40), between(random, -40, 40))
  const right = exact
    ? fitOf(ratio, 0, 0, SEAM_X - between(random, 30, 90), between(random, -40, 40))
    : fitOf(
        ratio,
        between(random, -3.5e-4, 3.5e-4),
        between(random, -2e-4, 2e-4),
        SEAM_X - between(random, 30, 90),
        between(random, -40, 40),
      )
  const rectangle = (x0: number, x1: number) => [
    { x: x0, y: -TALL },
    { x: x1, y: -TALL },
    { x: x1, y: TALL * 2 },
    { x: x0, y: TALL * 2 },
  ]
  const cell = (key: string, pageId: string, fit: Fit, polygon: Point2[]): SeamCell => ({
    key,
    documentId: 'd',
    pageId,
    sheetNumber: key,
    polygon: polygon.map((point) => fit.toGrid(fit.toPage(point))),
    holes: [],
    ...fit,
  })
  const frame: SeamFrame = {
    groupId: 'g',
    activeKey: 'a',
    cells: [
      cell('a', 'page-1', left, rectangle(-WIDE, SEAM_X)),
      cell('b', 'page-2', right, rectangle(SEAM_X, WIDE * 2)),
    ],
  }
  return { frame, left, right }
}

function history(ratio: number) {
  const document: PdfDocument = structuredClone(markupHistory().document)
  for (const pageId of ['page-1', 'page-2'])
    document.records.calibrations.push(
      createCalibration(
        {
          pageId,
          ratio,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('metric'),
        },
        () => `scale-${pageId}`,
      ),
    )
  return new PdfHistory(document)
}

const drawnOn = (document: PdfDocument, kind: PdfMarkup['kind'], geometry: unknown): PdfMarkup =>
  createMeasurementMarkup(
    document,
    { kind, pageId: 'page-1', geometry, author: 'Ann', at: T0 } as never,
    () => 'drawn',
  ) as PdfMarkup

let nextId = 0
const ids = () => `id-${++nextId}`

function draw(on: PdfHistory, kind: PdfMarkup['kind'], geometry: unknown, frame: SeamFrame) {
  const markup = drawnOn(on.document, kind, geometry)
  return runPdfCommand(on, seamCutMutation(addMarkupsMutation([markup]), frame, { newId: ids }))
}

/** The records as a project tab gives them: by sheet, so a run from the last sheet comes first. */
function bySheetLastFirst(document: PdfDocument) {
  const reversed = structuredClone(document)
  reversed.records.markups.reverse()
  return new PdfHistory(reversed)
}

const pieces = (document: PdfDocument) =>
  document.records.markups.filter((markup) => markup.seamItemId || markup.id === 'drawn')

const sum = (document: PdfDocument, pick: 'lengthMm' | 'areaMm2') =>
  pieces(document).reduce(
    (total, markup) =>
      total +
      (measureValue(document, markup as PdfMeasurementMarkup).quantities?.[pick] ?? Number.NaN),
    0,
  )

const CASES = [
  { ratio: 96, exact: false },
  { ratio: 96, exact: true },
  { ratio: 192, exact: false },
  { ratio: 192, exact: true },
]
const TRIES = 60

const pathOf = (points: readonly Point2[], map: (point: Point2) => Point2) => points.map(map)
const lengthOf = (points: readonly Point2[]) =>
  points
    .slice(1)
    .reduce((total, b, i) => total + Math.hypot(b.x - points[i].x, b.y - points[i].y), 0)

describe('a Linear reshaped, its records in reversed order', () => {
  for (const { ratio, exact } of CASES)
    it(`keeps its length at 1:${ratio}, ${exact ? 'exact fits' : 'imperfect fits'}`, () => {
      const random = randoms(ratio + (exact ? 1 : 0))
      let split = 0
      for (let run = 0; run < TRIES; run++) {
        const { frame, left, right } = sheets(random, ratio, exact)
        const grid = [
          { x: SEAM_X - between(random, 8_000, 20_000), y: between(random, 500, 9_000) },
          { x: SEAM_X - between(random, 1_000, 6_000), y: between(random, 500, 9_000) },
          { x: SEAM_X + between(random, 1_000, 6_000), y: between(random, 500, 9_000) },
          { x: SEAM_X + between(random, 8_000, 20_000), y: between(random, 500, 9_000) },
        ]
        const first = history(ratio)
        const drawn = draw(
          first,
          'measure-polylength',
          { points: pathOf(grid, left.toPage) },
          frame,
        )
        expect(drawn.status).toBe('committed')
        const on = bySheetLastFirst(first.document)
        const before = sum(on.document, 'lengthMm')
        expect(before).toBeCloseTo(lengthOf(grid), -1.5)
        // Records now read the last run first: its end vertex takes the grip.
        const last = pieces(on.document)[0] as Extract<PdfMarkup, { kind: 'measure-polylength' }>
        expect(last.pageId).toBe('page-2')
        const moved = [...last.geometry.points]
        const end = moved[moved.length - 1]
        moved[moved.length - 1] = { ...end, x: end.x + 1 }
        const edit = setMarkupGeometriesMutation([{ id: last.id, geometry: { points: moved } }])
        const result = runPdfCommand(on, seamRecutMutation(edit, frame, { newId: ids }))
        expect(result.status).toBe('committed')
        const after = sum(on.document, 'lengthMm')
        const wanted = lengthOf([...grid.slice(0, 3), right.toGrid(moved[moved.length - 1])])
        expect(Math.abs(after - wanted)).toBeLessThan(wanted * 1e-3)
        expect(pieces(on.document)).toHaveLength(2)
        split++
      }
      expect(split).toBe(TRIES)
    })
})

/** A six-sided outline across the seam, grid mm, drawn on the left page. */
function outlineOf(random: Random): Point2[] {
  const x0 = SEAM_X - between(random, 4_000, 18_000)
  const x1 = SEAM_X + between(random, 4_000, 18_000)
  const y0 = between(random, 500, 3_000)
  const y1 = between(random, 12_000, 20_000)
  return [
    { x: x0, y: y0 },
    { x: (x0 + SEAM_X) / 2 + between(random, -500, 500), y: y0 - between(random, 0, 400) },
    { x: x1, y: y0 + between(random, -300, 300) },
    { x: x1 - between(random, 0, 1_500), y: y1 },
    { x: (x1 + SEAM_X) / 2, y: y1 + between(random, 0, 800) },
    { x: x0 + between(random, 0, 1_500), y: y1 },
  ]
}

const shoelace = (ring: readonly Point2[]) =>
  Math.abs(
    ring.reduce((total, a, i) => {
      const b = ring[(i + 1) % ring.length]
      return total + (a.x * b.y - a.y * b.x) / 2
    }, 0),
  )

describe('a region reshaped', () => {
  for (const { ratio, exact } of CASES)
    it(`is never refused at 1:${ratio}, ${exact ? 'exact fits' : 'imperfect fits'}`, () => {
      const random = randoms(ratio * 7 + (exact ? 1 : 0))
      for (let run = 0; run < TRIES; run++) {
        const { frame, left } = sheets(random, ratio, exact)
        const grid = outlineOf(random)
        const on = history(ratio)
        const drawn = draw(on, 'measure-area', { loops: [pathOf(grid, left.toPage)] }, frame)
        expect(drawn.status).toBe('committed')
        const area = sum(on.document, 'areaMm2')
        expect(Math.abs(area - shoelace(grid))).toBeLessThan(shoelace(grid) * 1e-3)
        // Again and again, a corner of the page's outer edge a page mm out, then back.
        for (const step of [1, -1, 1, -1]) {
          const piece = pieces(on.document)[0] as Extract<PdfMarkup, { kind: 'measure-area' }>
          const loop = piece.geometry.loops[0]
          const corner = loop.findIndex((vertex, i) => {
            const next = loop[(i + 1) % loop.length]
            const prior = loop[(i + loop.length - 1) % loop.length]
            return !vertex.seamEdge && !next.seamEdge && !prior.seamEdge
          })
          const moved = loop.map((vertex, i) =>
            i === corner ? { ...vertex, y: vertex.y + step } : vertex,
          )
          const edit = setMarkupGeometriesMutation([{ id: piece.id, geometry: { loops: [moved] } }])
          const result = runPdfCommand(on, seamRecutMutation(edit, frame, { newId: ids }))
          expect(result).toMatchObject({ status: 'committed' })
          expect(pieces(on.document).length).toBe(2)
        }
        expect(Math.abs(sum(on.document, 'areaMm2') - area)).toBeLessThan(area * 1e-3)
      }
    })
})

describe('a finish', () => {
  for (const { ratio, exact } of CASES)
    it(`that the check lets through is saved at 1:${ratio}, ${exact ? 'exact fits' : 'imperfect fits'}`, () => {
      const random = randoms(ratio * 13 + (exact ? 1 : 0))
      for (let run = 0; run < TRIES; run++) {
        const { frame, left } = sheets(random, ratio, exact)
        const on = history(ratio)
        const geometry = { loops: [pathOf(outlineOf(random), left.toPage)] }
        const shape = drawnOn(on.document, 'measure-area', geometry)
        const refusal = seamDraftRefusal(on.document, [shape], frame)
        const result = draw(on, 'measure-area', geometry, frame)
        expect(result.status).toBe(refusal ? 'rejected' : 'committed')
      }
    })
})
