/**
 * Areas and the level stack: areas made by grids, drawn on a fitted plan and from a detected
 * region, edited on the project; the area clipped from each level's covering view (the finest
 * covering one, a partial one, an unaligned one with its pick, a missing one), rows by level and
 * columns by discipline, the row's aspect, a view chosen by hand, the gridlines' bubbles at the
 * clip's edges, the shared camera and the scrub's ghost and onion skin; Save as board (a
 * level-stack board whose clips put each grid point at one board point per cell) and its clips
 * following an edit of the area.
 */
import { describe, expect, it } from 'vitest'
import { applyAffine } from '../../geometry/affine2'
import { signedArea } from '../../geometry/vec2'
import { type ProjectArea, projectAreasErrors } from '../../persistence/project-levels'
import {
  areaFromGrids,
  areaFromPagePoints,
  areaFromRegion,
  areaGridRange,
  areaNamed,
  newAreaId,
  parseGridRange,
  regionChoices,
  withArea,
  withoutArea,
} from './areas'
import type { DocumentIndex, IndexedSheet, IndexedView } from './index-view'
import { readLevelList } from './level-list'
import {
  areaClips,
  cellKey,
  clipToBox,
  fitStackCamera,
  gridBubbles,
  gridToScreen,
  LEVEL_STACK,
  pageToScreen,
  panStackCamera,
  readLevelStack,
  scrubClips,
  scrubLayers,
  shareInside,
  zoomStackCamera,
} from './level-stack'
import { readViewFits } from './view-fits'
import { boardDocumentErrors, createBoardDocument } from '../../board/document'
import { pageToBoard } from '../../board/geometry'
import type { BoardClip } from '../../board/model'
import { levelStackRecipe, withAreaRegions } from '../board/level-stack-board'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })

/** The building's grid, real mm: 1–4 (x, 6 m apart) and A–C (y, 7 m apart). */
const NUMBERS: [string, number][] = [
  ['1', 0],
  ['2', 6000],
  ['3', 12000],
  ['4', 18000],
]
const LETTERS: [string, number][] = [
  ['A', 0],
  ['B', 7000],
  ['C', 14000],
]
const SCALES: Record<number, string> = {
  48: '1/4" = 1\'-0"',
  96: '1/8" = 1\'-0"',
  192: '1/16" = 1\'-0"',
}

/** A plan of `title` at `ratio` (real mm per paper mm), real (0, 0) at page `at`. */
function plan(
  id: string,
  title: string,
  ratio: number,
  at: { x: number; y: number },
  options: { numbers?: string[]; letters?: string[]; grids?: false; size?: [number, number] } = {},
): IndexedView {
  const numbers = NUMBERS.filter(([n]) => !options.numbers || options.numbers.includes(n))
  const letters = LETTERS.filter(([l]) => !options.letters || options.letters.includes(l))
  const page = (x: number, y: number) => ({ x: at.x + x / ratio, y: at.y + y / ratio })
  const [w, h] = options.size ?? [400, 300]
  return {
    entryId: `view:${id}`,
    id,
    number: '1',
    title,
    kind: 'plan',
    planType: 'framing',
    level: /LEVEL \d+/.exec(title)?.[0] ?? null,
    scale: SCALES[ratio] ?? null,
    boxMm: box(at.x - 20, at.y - 20, at.x - 20 + w, at.y - 20 + h),
    confidence: 'high',
    grids:
      options.grids === false
        ? null
        : {
            names: [...numbers.map(([n]) => n), ...letters.map(([l]) => l)],
            families: [
              { angleDeg: 90, names: numbers.map(([n]) => n) },
              { angleDeg: 0, names: letters.map(([l]) => l) },
            ],
            crossings: numbers.flatMap(([n, x]) =>
              letters.map(([l, y]) => ({ grids: [n, l] as [string, string], point: page(x, y) })),
            ),
            range: null,
          },
  }
}

function sheet(pageId: string, number: string, views: IndexedView[]): IndexedSheet {
  return {
    entryId: `sheet:${pageId}`,
    pageId,
    pageNumber: 1,
    sourceIndex: 0,
    sheetNumber: number,
    title: '',
    discipline: number.startsWith('S') ? 'structural' : 'architectural',
    scale: null,
    confidence: 'high',
    titleBlockMm: null,
    views,
  }
}

function index(documentId: string, sheets: IndexedSheet[]): DocumentIndex {
  return {
    documentId,
    name: documentId,
    pageCount: sheets.length,
    indexedPages: sheets.length,
    state: 'current',
    sheets,
    tables: [],
    tags: [],
    callouts: [],
    shapePages: [],
    shapes: [],
    tagLinks: {},
    unclaimed: [],
    spots: [],
    counts: [],
  }
}

/**
 * Level 4: S-104 overall at 1/16", S-104A (area A, grids 1–3) at 1/8", A-104 at 1/8"; level 5:
 * S-105 at 1/16" and its rebar top mat S-105T; level 6: S-106 whose grids were not read.
 */
function tower(): DocumentIndex[] {
  return [
    index('pdf-s', [
      sheet('s4', 'S-104', [plan('v4', 'LEVEL 4 FRAMING PLAN', 192, { x: 100, y: 100 })]),
      sheet('s4a', 'S-104A', [
        plan(
          'v4a',
          'LEVEL 4 FRAMING PLAN - AREA A',
          96,
          { x: 80, y: 60 },
          {
            numbers: ['1', '2', '3'],
            size: [160, 160],
          },
        ),
      ]),
      sheet('s5', 'S-105', [plan('v5', 'LEVEL 5 FRAMING PLAN', 192, { x: 100, y: 100 })]),
      sheet('s5t', 'S-105T', [plan('v5t', 'LEVEL 5 TOP REINFORCING PLAN', 192, { x: 110, y: 90 })]),
      sheet('s6', 'S-106', [
        plan('v6', 'LEVEL 6 FRAMING PLAN', 192, { x: 100, y: 100 }, { grids: false }),
      ]),
    ]),
    index('pdf-a', [
      sheet('a4', 'A-104', [plan('v1', 'LEVEL 4 FLOOR PLAN', 96, { x: 60, y: 50 })]),
    ]),
  ]
}

function setup(indexes = tower()) {
  const fits = readViewFits(indexes)
  const list = readLevelList(indexes)
  return { indexes, fits, list }
}

/** "2–3 / A–B" with a 500 mm margin: x 5500 to 12500, y −500 to 7500. */
function core(): ProjectArea {
  const { fits } = setup()
  const made = areaFromGrids(fits.grid, '2–3 / A–B', 500)
  if ('refusal' in made) throw new Error(made.refusal)
  return { id: 'area-1', name: 'Core', tags: ['core'], polygon: made.polygon }
}

describe('areas in grid space (LG-6)', () => {
  it('parses grid ranges', () => {
    expect(parseGridRange('C–E / 4–6')).toEqual([
      ['C', 'E'],
      ['4', '6'],
    ])
    expect(parseGridRange('c-e/4 to 6')).toEqual([
      ['C', 'E'],
      ['4', '6'],
    ])
    expect(parseGridRange('C / 4–6')).toEqual([['C'], ['4', '6']])
    expect(parseGridRange('C–E')).toBeNull()
    expect(parseGridRange('A-B-C / 1')).toBeNull()
  })

  it('makes an area of grid ranges with a margin, counterclockwise', () => {
    const area = core()
    const xs = area.polygon.map((p) => p.x)
    const ys = area.polygon.map((p) => p.y)
    expect(Math.min(...xs)).toBeCloseTo(5500, 0)
    expect(Math.max(...xs)).toBeCloseTo(12500, 0)
    expect(Math.min(...ys)).toBeCloseTo(-500, 0)
    expect(Math.max(...ys)).toBeCloseTo(7500, 0)
    expect(signedArea(area.polygon)).toBeGreaterThan(0)
    const { fits } = setup()
    expect(areaGridRange(fits.grid, area.polygon)).toBe('2–3 / A–B')
    const band = areaFromGrids(fits.grid, 'B / 1–2', 0)
    expect('refusal' in band).toBe(true)
    const thin = areaFromGrids(fits.grid, 'B / 1–2', 300)
    expect('refusal' in thin ? thin.refusal : thin.source).toBe('B / 1–2 + 300 mm')
    for (const [text, why] of [
      ['2–9 / A–B', /no gridline 9/],
      ['2–A / A–B', /not gridlines of one direction/],
      ['1–2 / 3–4', /run the same way/],
      ['C–E', /two grid ranges/],
    ] as const) {
      const refused = areaFromGrids(fits.grid, text)
      expect('refusal' in refused && refused.refusal).toMatch(why)
    }
    expect(areaFromGrids(null, '1–2 / A–B')).toEqual({
      refusal: expect.stringMatching(/no project grid/),
    })
  })

  it('maps a polygon drawn on a fitted plan into the grid, through the view holding it', () => {
    const { fits } = setup()
    // On S-104 (1/16", real 0 at page 100, 100): page (100 + 6000/192, 100) is grid 2/A.
    const made = areaFromPagePoints(fits, { documentId: 'pdf-s', pageId: 's4' }, [
      { x: 100 + 6000 / 192, y: 100 },
      { x: 100 + 12000 / 192, y: 100 },
      { x: 100 + 12000 / 192, y: 100 + 7000 / 192 },
    ])
    if ('refusal' in made) throw new Error(made.refusal)
    expect(made.source).toBe('drawn on S-104')
    expect(made.polygon[0].x).toBeCloseTo(6000, 0)
    expect(made.polygon[0].y).toBeCloseTo(0, 0)
    expect(made.polygon[2].y).toBeCloseTo(7000, 0)
    // S-106's plan is not fitted; a page without plans takes none.
    const unfitted = areaFromPagePoints(fits, { documentId: 'pdf-s', pageId: 's6' }, made.polygon)
    expect('refusal' in unfitted && unfitted.refusal).toMatch(/not fitted/)
    const none = areaFromPagePoints(fits, { documentId: 'pdf-s', pageId: 'nope' }, made.polygon)
    expect('refusal' in none && none.refusal).toMatch(/plan view/)
  })

  it('offers the detected regions and openings of fitted plans', () => {
    const indexes = tower()
    const outline = [
      { x: 140, y: 110 },
      { x: 160, y: 110 },
      { x: 160, y: 130 },
      { x: 140, y: 130 },
    ]
    indexes[0].regions = [
      {
        pageId: 's4',
        id: 'r1',
        text: '8" SLAB',
        role: 'thickness',
        thicknessMm: 203,
        boxMm: box(145, 115, 150, 118),
        dot: null,
        leader: [],
        arrows: [],
        candidates: [{ outline, status: 'closed', closedBy: [], chords: [], gaps: [] }],
        confidence: 0.9,
      } as never,
    ]
    indexes[0].openings = [
      {
        pageId: 's6',
        id: 'o1',
        outline,
        diagonals: [],
        kind: 'x',
        holeKind: null,
        confidence: 0.9,
      } as never,
    ]
    const fits = readViewFits(indexes)
    const choices = regionChoices(indexes, fits)
    // The opening is on S-106, which is not fitted.
    expect(choices.map((choice) => choice.label)).toEqual(['S-104 · 8" SLAB'])
    const made = areaFromRegion(fits, choices[0])
    if ('refusal' in made) throw new Error(made.refusal)
    expect(made.polygon[0].x).toBeCloseTo(40 * 192, 0)
    expect(made.source).toBe('S-104 · 8" SLAB')
  })

  it('adds, renames and removes areas, each checked', () => {
    const area = core()
    const added = withArea(undefined, {
      ...area,
      name: '  Core ',
      tags: ['Core', ' shaft ', 'core'],
    })
    if ('refusal' in added) throw new Error(added.refusal)
    expect(added.areas).toHaveLength(1)
    expect(added.areas[0]).toMatchObject({ name: 'Core', tags: ['core', 'shaft'] })
    expect(projectAreasErrors(added.areas)).toEqual([])
    expect(newAreaId(added.areas)).toBe('area-2')
    const renamed = withArea(added.areas, { ...added.areas[0], name: 'Core walls' })
    expect('areas' in renamed && renamed.areas.map((each) => each.name)).toEqual(['Core walls'])
    expect('refusal' in withArea(added.areas, { ...area, id: 'area-2', name: ' ' })).toBe(true)
    expect(areaNamed(added.areas, 'core')?.id).toBe('area-1')
    expect(areaNamed(added.areas, 'area-1')?.name).toBe('Core')
    expect(withoutArea(added.areas, 'area-1')).toEqual({ areas: [] })
  })
})

describe('the level stack (LG-6)', () => {
  it('clips the area from each level’s finest covering view, rows highest first', () => {
    const { fits, list } = setup()
    const stack = readLevelStack(core(), { list, fits })
    expect(stack.rows.map((row) => row.level.name)).toEqual(['LEVEL 6', 'LEVEL 5', 'LEVEL 4'])
    expect(stack.disciplines).toEqual(['architectural', 'structural'])
    const [l6, l5, l4] = stack.rows
    // Level 4: the area A plan at 1/8" covers the core and is finer than the overall plan.
    const s4 = l4.cells.structural!
    expect(s4).toMatchObject({ status: 'aligned', view: { sheetNumber: 'S-104A' } })
    expect(s4.coverage).toBeCloseTo(1, 6)
    expect(s4.others.map((other) => other.sheetNumber)).toEqual(['S-104'])
    expect(s4.fitQuality).toBe('good')
    // Its region on the page maps back onto the area through its fit.
    const back = s4.regionMm!.map((p) => applyAffine(s4.transform!, p))
    back.forEach((p, i) => {
      expect(p.x).toBeCloseTo(stack.area.polygon[i].x, 3)
      expect(p.y).toBeCloseTo(stack.area.polygon[i].y, 3)
    })
    expect(l4.cells.architectural).toMatchObject({
      status: 'aligned',
      view: { sheetNumber: 'A-104' },
    })
    // Level 5 in General: S-105 (S-105T is the rebar top mat); no architectural plan.
    expect(l5.cells.structural?.view?.sheetNumber).toBe('S-105')
    expect(l5.aspects).toEqual(['general', 'rebar-top'])
    expect(l5.cells.architectural).toMatchObject({ status: 'missing', view: null })
    // Level 6: its plan is not fitted, so the cell offers a pick.
    expect(l6.cells.structural).toMatchObject({
      status: 'unaligned',
      view: { sheetNumber: 'S-106', viewId: 'view:v6' },
      regionMm: null,
    })
  })

  it('switches a row’s aspect and takes a view chosen by hand', () => {
    const { fits, list } = setup()
    const level5 = list.levels.find((level) => level.name === 'LEVEL 5')!
    const level4 = list.levels.find((level) => level.name === 'LEVEL 4')!
    const stack = readLevelStack(core(), {
      list,
      fits,
      rowAspects: { [level5.id]: 'rebar-top' },
      choices: { [cellKey(level4.id, 'structural')]: 'pdf-s|view:v4' },
    })
    const row = (name: string) => stack.rows.find((each) => each.level.name === name)!
    expect(row('LEVEL 5')).toMatchObject({ aspect: 'rebar-top' })
    expect(row('LEVEL 5').cells.structural?.view?.sheetNumber).toBe('S-105T')
    // The chosen view: the overall S-104 instead of the finer S-104A.
    const chosen = row('LEVEL 4').cells.structural!
    expect(chosen.view?.sheetNumber).toBe('S-104')
    expect(chosen.others.map((other) => other.sheetNumber)).toEqual(['S-104A'])
  })

  it('shows a partial view where none covers the area', () => {
    const { fits, list } = setup()
    // 3–4 / B–C: S-104A (grids 1–3, its box to 13.4 m real) shows a part of it only.
    const made = areaFromGrids(fits.grid, '3–4 / B–C', 500)
    if ('refusal' in made) throw new Error(made.refusal)
    const clips = areaClips(
      { id: 'a', name: 'East', polygon: made.polygon },
      { list, fits, disciplines: ['structural'] },
    )
    const level4 = clips.find((clip) => clip.level.name === 'LEVEL 4')!
    // S-104 covers it.
    expect(level4.view?.sheetNumber).toBe('S-104')
    expect(level4.coverage).toBeGreaterThanOrEqual(LEVEL_STACK.coverShare)
    // Without S-104, the part S-104A shows.
    const partial = areaClips(
      { id: 'a', name: 'East', polygon: made.polygon },
      { list, fits, disciplines: ['structural'], choices: {} },
    ).find((clip) => clip.level.name === 'LEVEL 4')!
    expect(partial.others.map((other) => other.sheetNumber)).toEqual(['S-104A'])
    const only = level4.others[0]
    expect(only.sheetNumber).toBe('S-104A')
    const chosen = areaClips(
      { id: 'a', name: 'East', polygon: made.polygon },
      {
        list,
        fits,
        disciplines: ['structural'],
        choices: { [cellKey(level4.level.id, 'structural')]: `${only.documentId}|${only.viewId}` },
      },
    ).find((clip) => clip.level.name === 'LEVEL 4')!
    expect(chosen.status).toBe('aligned')
    expect(chosen.coverage).toBeGreaterThan(0)
    expect(chosen.coverage).toBeLessThan(LEVEL_STACK.coverShare)
    expect(chosen.reason).toMatch(/S-104A shows \d+ % of the area/)
    expect(clips.every((clip) => clip.discipline === 'structural')).toBe(true)
    // Far off every view: missing.
    const far = areaClips(
      {
        id: 'b',
        name: 'Far',
        polygon: [
          { x: 900000, y: 900000 },
          { x: 901000, y: 900000 },
          { x: 901000, y: 901000 },
        ],
      },
      { list, fits, disciplines: ['structural'] },
    )
    expect(far.find((clip) => clip.level.name === 'LEVEL 4')).toMatchObject({
      status: 'missing',
      reason: 'Its views do not show the area.',
    })
  })

  it('clips polygons to boxes and measures what lies inside', () => {
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ]
    expect(shareInside(square, box(0, 0, 10, 10))).toBeCloseTo(1, 9)
    expect(shareInside(square, box(5, 0, 20, 20))).toBeCloseTo(0.5, 9)
    expect(shareInside(square, box(20, 20, 30, 30))).toBe(0)
    expect(clipToBox(square, box(5, 5, 20, 20))).toHaveLength(4)
  })

  it('puts gridline bubbles where the lines leave the clip', () => {
    const { fits } = setup()
    const bubbles = gridBubbles(fits.grid, { x: 5000, y: -1000, width: 8000, height: 9000 })
    const names = bubbles.map((bubble) => bubble.name)
    // 2 and 3 cross it (x 6000 and 12000), each with two ends; A and B (y 0 and 7000) too.
    expect(names.sort()).toEqual(['2', '2', '3', '3', 'A', 'A', 'B', 'B'])
    const two = bubbles.filter((bubble) => bubble.name === '2')
    expect(two.map((bubble) => bubble.side).sort()).toEqual(['bottom', 'top'])
    expect(two[0].at.x).toBeCloseTo(6000, 6)
    expect(gridBubbles(null, { x: 0, y: 0, width: 1, height: 1 })).toEqual([])
  })

  it('draws every cell through one camera: the same grid point on the same screen point', () => {
    const { fits, list } = setup()
    const stack = readLevelStack(core(), { list, fits })
    const camera = fitStackCamera(stack.boundsMm, 300, 300)
    const toScreen = gridToScreen(camera, 300, 300)
    // The area's centre is the cell's centre.
    const c = applyAffine(toScreen, camera.center)
    expect(c.x).toBeCloseTo(150, 6)
    expect(c.y).toBeCloseTo(150, 6)
    // Crossing 2/B on S-104 and on S-104A lands on one screen point.
    const s104 = fits.fits.find((fit) => fit.sheetNumber === 'S-104')!
    const s104a = fits.fits.find((fit) => fit.sheetNumber === 'S-104A')!
    const on = (fit: typeof s104, page: { x: number; y: number }) =>
      applyAffine(pageToScreen(fit, toScreen)!, page)
    const a = on(s104, { x: 100 + 6000 / 192, y: 100 + 7000 / 192 })
    const b = on(s104a, { x: 80 + 6000 / 96, y: 60 + 7000 / 96 })
    expect(a.x).toBeCloseTo(b.x, 4)
    expect(a.y).toBeCloseTo(b.y, 4)
    // Zoom keeps the point under the pointer; a drag moves the grid with it.
    const zoomed = zoomStackCamera(camera, 2, { x: 30, y: 40 }, 300, 300)
    expect(zoomed.pxPerMm).toBeCloseTo(camera.pxPerMm * 2, 9)
    const before = applyAffine(gridToScreen(camera, 300, 300), { x: 7000, y: 2000 })
    const panned = panStackCamera(camera, 12, -5)
    const after = applyAffine(gridToScreen(panned, 300, 300), { x: 7000, y: 2000 })
    expect(after.x - before.x).toBeCloseTo(12, 6)
    expect(after.y - before.y).toBeCloseTo(-5, 6)
  })

  it('scrubs one discipline through its fitted levels with a ghost and an onion skin', () => {
    const { fits, list } = setup()
    const stack = readLevelStack(core(), { list, fits })
    const clips = scrubClips(stack, 'structural')
    expect(clips.map((clip) => clip.level.name)).toEqual(['LEVEL 4', 'LEVEL 5'])
    expect(scrubLayers(clips, 1, 'plain').map((layer) => layer.alpha)).toEqual([1])
    const ghost = scrubLayers(clips, 1, 'ghost')
    expect(ghost.map((layer) => [layer.clip.level.name, layer.alpha])).toEqual([
      ['LEVEL 4', LEVEL_STACK.ghostAlpha],
      ['LEVEL 5', 1],
    ])
    expect(scrubLayers(clips, 0, 'onion')).toHaveLength(1)
    expect(scrubLayers([], 0, 'ghost')).toEqual([])
  })
})

describe('Save as board (LG-6)', () => {
  const recipeOf = () => {
    const { fits, list } = setup()
    const stack = readLevelStack(core(), { list, fits })
    const recipe = levelStackRecipe(stack, { projectId: 'project-1' })
    if (typeof recipe === 'string') throw new Error(recipe)
    return { stack, recipe, fits }
  }

  it('makes a level-stack board of the aligned cells, each clip naming the area', () => {
    const { recipe } = recipeOf()
    expect(recipe).toMatchObject({
      name: 'Core level stack',
      type: 'level-stack',
      subject: { kind: 'area', projectId: 'project-1', areaId: 'area-1', name: 'Core' },
    })
    const clips = recipe.items as BoardClip[]
    expect(clips.map((clip) => clip.name)).toEqual([
      'LEVEL 5 · Structural · S-105',
      'LEVEL 4 · Architectural · A-104',
      'LEVEL 4 · Structural · S-104A',
    ])
    expect(clips.map((clip) => clip.source.area)).toEqual([
      { areaId: 'area-1', levelId: 'level-5', discipline: 'structural' },
      { areaId: 'area-1', levelId: 'level-4', discipline: 'architectural' },
      { areaId: 'area-1', levelId: 'level-4', discipline: 'structural' },
    ])
    // One real scale: the 1/8" views at their printed size, the 1/16" one at twice it.
    expect(clips.map((clip) => Number(clip.placement.zoom.toFixed(6)))).toEqual([2, 1, 1])
    const board = createBoardDocument({
      name: recipe.name,
      type: recipe.type,
      subject: recipe.subject,
      items: recipe.items,
    })
    expect(boardDocumentErrors(board)).toEqual([])
  })

  it('puts a grid point at the same place in each cell', () => {
    const { recipe, fits, stack } = recipeOf()
    const clips = recipe.items as BoardClip[]
    const fitOf = (clip: BoardClip) =>
      fits.fits.find(
        (fit) => fit.documentId === clip.source.documentId && fit.pageId === clip.source.pageId,
      )!
    // Grid point 2/B through each clip, relative to the area's centre's board point.
    const centre = {
      x: stack.boundsMm.x + stack.boundsMm.width / 2,
      y: stack.boundsMm.y + stack.boundsMm.height / 2,
    }
    const offsets = clips.map((clip) => {
      const back = (p: { x: number; y: number }) => {
        const t = fitOf(clip).transform!
        const det = t[0] * t[3] - t[1] * t[2]
        const x = p.x - t[4]
        const y = p.y - t[5]
        return { x: (t[3] * x - t[2] * y) / det, y: (-t[1] * x + t[0] * y) / det }
      }
      const m = pageToBoard(clip.source.region, clip.placement)
      const at = applyAffine(m, back({ x: 6000, y: 7000 }))
      const mid = applyAffine(m, back(centre))
      return { x: at.x - mid.x, y: at.y - mid.y }
    })
    for (const offset of offsets) {
      expect(offset.x).toBeCloseTo(offsets[0].x, 3)
      expect(offset.y).toBeCloseTo(offsets[0].y, 3)
    }
    // Board mm per real mm: 1/96 (the finest view's printed size).
    expect(offsets[0].x).toBeCloseTo((6000 - centre.x) / 96, 3)
  })

  it('makes the clips’ regions again when the area changes, the pages kept in place', () => {
    const { recipe, fits } = recipeOf()
    const board = createBoardDocument({ name: 'Stack', type: 'level-stack', items: recipe.items })
    const grown = { ...core(), name: 'Core walls' }
    grown.polygon = grown.polygon.map((p) => ({ x: p.x * 1.1, y: p.y * 1.1 }))
    const edit = withAreaRegions(board, grown, fits)
    expect(edit).not.toBeNull()
    const next = structuredClone(board)
    edit!(next, board)
    const before = board.items[0] as BoardClip
    const after = next.items[0] as BoardClip
    expect(after.source.region).not.toEqual(before.source.region)
    // A page point lands where it did.
    const p = { x: 120, y: 130 }
    const was = applyAffine(pageToBoard(before.source.region, before.placement), p)
    const now = applyAffine(pageToBoard(after.source.region, after.placement), p)
    expect(now.x).toBeCloseTo(was.x, 6)
    expect(now.y).toBeCloseTo(was.y, 6)
    expect(boardDocumentErrors(next)).toEqual([])
    // Another area's edit changes nothing.
    expect(withAreaRegions(board, { ...grown, id: 'area-9' }, fits)).toBeNull()
  })
})
