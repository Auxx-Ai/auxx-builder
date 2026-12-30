/**
 * Checks of levels and grids: grid spacings differing between disciplines and between the levels of
 * one, gridlines some disciplines lack with an alias proposed, aliases read by the fits, an
 * elevation difference unlike the other levels', plans at no level, a level missing a discipline,
 * columns that do not stack, and an exclusion dismissing a check.
 */
import { describe, expect, it } from 'vitest'
import type {
  ProjectGrid as SavedProjectGrid,
  ProjectLevel,
} from '../../persistence/project-levels'
import type { SetFinding } from '../../persistence/set-findings'
import type { IndexCheck } from './elements'
import type { DocumentIndex, IndexedSheet, IndexedView } from './index-view'
import { levelChecks } from './level-checks'
import { gridNameResolver, projectGridOf } from './project-grid'
import { readViewFits } from './view-fits'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const PT = 72 / 25.4
const RATIO = 96
const AT = { x: 50, y: 50 }

/** Real mm of the building's gridlines: numbers across x, letters across y. */
type Lines = [string, number][]
const NUMBERS: Lines = [
  ['1', 0],
  ['2', 6000],
  ['3', 12000],
  ['4', 18000],
]
const LETTERS: Lines = [
  ['A', 0],
  ['B', 7000],
  ['C', 14000],
]

/** Real mm to page mm of the plans (1/8", no turn). */
const page = (x: number, y: number) => ({ x: AT.x + x / RATIO, y: AT.y + y / RATIO })

let views = 0
/** A plan view at 1/8" drawing `numbers` × `letters`. */
function plan(title: string, numbers: Lines = NUMBERS, letters: Lines = LETTERS): IndexedView {
  const id = `v${++views}`
  return {
    entryId: `view:${id}`,
    id,
    number: '1',
    title,
    kind: 'plan',
    planType: /FRAMING/.test(title) ? 'framing' : 'floor',
    level: /LEVEL \d+/.exec(title)?.[0] ?? null,
    scale: '1/8" = 1\'-0"',
    boxMm: box(AT.x - 20, AT.y - 20, AT.x + 400, AT.y + 300),
    confidence: 'high',
    grids: {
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

function sheet(number: string, view: IndexedView): IndexedSheet {
  return {
    entryId: `sheet:${number}`,
    pageId: `p-${number}`,
    pageNumber: 1,
    sourceIndex: 0,
    sheetNumber: number,
    title: view.title ?? '',
    discipline: number.startsWith('S') ? 'structural' : 'architectural',
    scale: null,
    confidence: 'high',
    titleBlockMm: null,
    views: [view],
  }
}

function index(sheets: IndexedSheet[]): DocumentIndex {
  return {
    documentId: 'pdf-1',
    name: 'Set.pdf',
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

/** Architectural and structural plans of LEVEL 1 to 4 (`skip`: sheets left out). */
function building(
  options: { numbers?: (sheet: string) => Lines; skip?: string[]; extra?: IndexedSheet[] } = {},
): DocumentIndex[] {
  const sheets: IndexedSheet[] = []
  for (const level of [1, 2, 3, 4])
    for (const [prefix, kind] of [
      ['A', 'FLOOR'],
      ['S', 'FRAMING'],
    ] as const) {
      const number = `${prefix}-10${level}`
      if (options.skip?.includes(number)) continue
      sheets.push(sheet(number, plan(`LEVEL ${level} ${kind} PLAN`, options.numbers?.(number))))
    }
  return [index([...sheets, ...(options.extra ?? [])])]
}

const ofKind = (checks: readonly IndexCheck[], kind: IndexCheck['kind']) =>
  checks.filter((check) => check.kind === kind)

describe('checks of levels and grids (LG-9)', () => {
  it('finds nothing in a set whose plans agree', () => {
    expect(levelChecks(building())).toEqual([])
  })

  it('names a grid spacing that differs between disciplines', () => {
    const shifted: Lines = NUMBERS.map(([n, x]) => [n, n === '4' ? x + 300 : x])
    const checks = ofKind(
      levelChecks(building({ numbers: (s) => (s.startsWith('S') ? shifted : NUMBERS) })),
      'grid-spacing',
    )
    expect(checks.map((check) => check.id)).toEqual(['grid-spacing:3–4'])
    expect(checks[0].text).toMatch(/3–4 differs between disciplines: Architectural .*Structural/)
  })

  it('names the level of a discipline whose spacing differs from its other levels', () => {
    const shifted: Lines = NUMBERS.map(([n, x]) => [n, n === '4' ? x + 300 : x])
    const checks = ofKind(
      levelChecks(building({ numbers: (s) => (s === 'S-103' ? shifted : NUMBERS) })),
      'grid-spacing',
    )
    const level = checks.find((check) => check.id.startsWith('grid-spacing:3–4:structural'))
    expect(level?.text).toBe(
      'Grid spacing 3–4 on the structural plan of LEVEL 3 (S-103) is 20′-8″; at the other levels 19′-8 1/4″',
    )
    expect(level?.pageId).toBe('p-S-103')
  })

  it('names a gridline a discipline lacks and proposes the other discipline’s name as an alias', () => {
    const arch: Lines = [...NUMBERS, ['3.5', 15000]]
    const struct: Lines = [...NUMBERS, ['3A', 15000]]
    const checks = ofKind(
      levelChecks(building({ numbers: (s) => (s.startsWith('S') ? struct : arch) })),
      'grid-missing',
    )
    expect(checks.map((check) => check.text)).toEqual([
      'Gridline 3.5 is on Architectural plans and on no structural plan; they name 3A: an alias of 3.5?',
      'Gridline 3A is on Structural plans and on no architectural plan; they name 3.5: an alias of 3A?',
    ])
  })

  it('reads a saved gridline’s aliases in the fits and the checks', () => {
    const arch: Lines = [...NUMBERS, ['3.5', 15000]]
    const struct: Lines = [...NUMBERS, ['3A', 15000]]
    const indexes = building({ numbers: (s) => (s.startsWith('S') ? struct : arch) })
    const derived = readViewFits(indexes).grid
    if (!derived) throw new Error('no grid')
    const saved: SavedProjectGrid = {
      families: derived.families
        .map((family) => ({
          angleDeg: family.angleDeg,
          lines: family.lines
            .filter((line) => line.name !== '3A')
            .map((line) => ({
              name: line.name,
              ...(line.name === '3.5' ? { aliases: ['3A'] } : {}),
              offsetMm: line.offsetMm,
            })),
        }))
        .filter((family) => family.lines.length),
      ...(derived.origin ? { origin: derived.origin } : {}),
      status: 'proposed',
    }
    expect(gridNameResolver(saved)('3a')).toBe('3.5')
    const fits = readViewFits(indexes, { grid: saved })
    expect(fits.grid?.unlisted).toEqual([])
    const structural = fits.fits.find((fit) => fit.sheetNumber === 'S-101')
    expect(structural?.pairs.some((pair) => pair.at[0] === '3.5')).toBe(true)
    expect(ofKind(levelChecks(indexes, { grid: saved }), 'grid-missing')).toEqual([])
    // Without the alias the structural 3A is a name the saved grid lacks.
    const bare = structuredClone(saved)
    for (const family of bare.families) for (const line of family.lines) delete line.aliases
    expect(projectGridOf([], bare)?.names).toContain('3.5')
    const unlisted = ofKind(levelChecks(indexes, { grid: bare }), 'grid-missing')
    expect(unlisted.map((check) => check.text)).toContain(
      'Gridline 3A of the structural plans is not in the project grid: an alias of 3.5?',
    )
  })

  it('names a plan at no level and a level missing a discipline', () => {
    const checks = levelChecks(
      building({ skip: ['S-103'], extra: [sheet('S-501', plan('PARTIAL PLAN'))] }),
    )
    expect(ofKind(checks, 'view-without-level').map((check) => check.text)).toEqual([
      'Plan “PARTIAL PLAN” on S-501 is at no level',
    ])
    expect(ofKind(checks, 'level-missing-discipline').map((check) => check.text)).toEqual([
      'LEVEL 3 has no structural plan; structural plans run from LEVEL 1 to LEVEL 4',
    ])
  })

  it('names a level whose elevation difference between disciplines is unlike the others', () => {
    const levels: ProjectLevel[] = [1, 2, 3, 4].map((n, order) => ({
      id: `l${n}`,
      name: `LEVEL ${n}`,
      order,
      status: 'confirmed',
      elevations: [
        { discipline: 'architectural', elevationMm: order * 4000, source: 'user' },
        {
          discipline: 'structural',
          elevationMm: order * 4000 - (n === 4 ? 300 : 100),
          source: 'user',
        },
      ],
    }))
    const checks = ofKind(levelChecks(building(), { levels }), 'level-elevation')
    expect(checks.map((check) => check.id)).toEqual(['level-elevation:l4:architectural:structural'])
    expect(checks[0].text).toBe(
      'LEVEL 4: Structural is 0′-11 3/4″ below Architectural; at the other levels 0′-3 7/8″ below Architectural',
    )
  })

  it('names columns that do not stack between levels, through the fits', () => {
    const indexes = building()
    const at = (level: number, x: number, y: number) => ({
      documentId: 'pdf-1',
      pageId: `p-S-10${level}`,
      at: { x: page(x, y).x * PT, y: page(x, y).y * PT },
    })
    const column = (mark: string, occurrences: ReturnType<typeof at>[]): SetFinding => ({
      id: `f-${mark}`,
      kind: 'element',
      source: 'user',
      confidence: 1,
      elementKind: 'column',
      mark,
      occurrences,
    })
    const findings = [
      column('C1', [at(1, 6000, 7000), at(2, 6000, 7000)]),
      column('C2', [at(1, 12000, 7000)]),
    ]
    const checks = ofKind(levelChecks(indexes, { findings }), 'column-stack')
    expect(checks.map((check) => check.text)).toEqual([
      'Column C2 at 3/B on LEVEL 1 (S-101) has no column above it on LEVEL 2',
    ])
    expect(checks[0].pageId).toBe('p-S-101')
    // An exclusion over its place dismisses it.
    const exclusion: SetFinding = {
      id: 'x1',
      kind: 'exclusion',
      source: 'user',
      confidence: 1,
      reason: 'transfer column',
      scope: { documentId: 'pdf-1', pageId: 'p-S-101' },
    }
    expect(
      ofKind(levelChecks(indexes, { findings: [...findings, exclusion] }), 'column-stack'),
    ).toEqual([])
  })
})
