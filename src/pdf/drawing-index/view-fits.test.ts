/**
 * The project grid and a fit per view: the grid derived from the plan views (names, families,
 * spacings, origin), each view's fit with its residual, the fallback of one crossing and the scale,
 * unaligned views and a two-point pick saved as a fit, view-to-view transforms composed from two
 * fits (a saved link read first), links derived from fits, the refit on a new revision and what
 * changed between two revisions.
 */
import { describe, expect, it } from 'vitest'
import { projectGridErrors } from '../../persistence/project-levels'
import type { ProjectSheet } from '../../persistence/project-register'
import {
  findingErrors,
  type SetFinding,
  type SetSheetToSheetLink,
} from '../../persistence/set-findings'
import { applySheetTransform } from '../project/sheet-links'
import type { DocumentIndex, IndexedSheet, IndexedView } from './index-view'
import { linkableViews } from './linked-sheets'
import {
  deriveProjectGrid,
  gridPoint,
  parseGridSpot,
  projectGridOf,
  savedGridOf,
} from './project-grid'
import {
  fitFromPicks,
  fitText,
  fitToConfirm,
  gridToView,
  judgeFitsLink,
  linkFitFromViews,
  readViewFits,
  VIEW_FITS,
  viewRevisionChanges,
  viewToGrid,
  viewToView,
  viewTransformBetween,
  withoutSavedFit,
  withSavedFit,
} from './view-fits'
import { readViewTags } from './view-tags'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const PT = 72 / 25.4

/** The building's grid, real mm: 1–4 run north (x), A–C run east (y). */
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

interface Placement {
  /** Real mm per paper mm. */
  ratio: number
  /** Where real (0, 0) lands on the page, page mm. */
  at: { x: number; y: number }
  /** The drawing's turn on the page, degrees. */
  turnDeg?: number
  numbers?: string[]
  letters?: string[]
  /** Moves one crossing off (a misread), page mm. */
  nudge?: { at: [string, string]; dx: number; dy: number }
}

const SCALES: Record<number, string> = {
  96: '1/8" = 1\'-0"',
  192: '1/16" = 1\'-0"',
  48: '1/4" = 1\'-0"',
}

/** A plan view drawing part of the building's grid, placed on its page. */
function plan(id: string, title: string, placement: Placement, scale?: string | null): IndexedView {
  const turn = ((placement.turnDeg ?? 0) * Math.PI) / 180
  const page = (x: number, y: number) => {
    const px = x / placement.ratio
    const py = y / placement.ratio
    return {
      x: placement.at.x + px * Math.cos(turn) - py * Math.sin(turn),
      y: placement.at.y + px * Math.sin(turn) + py * Math.cos(turn),
    }
  }
  const numbers = NUMBERS.filter(([name]) => !placement.numbers || placement.numbers.includes(name))
  const letters = LETTERS.filter(([name]) => !placement.letters || placement.letters.includes(name))
  const crossings = numbers.flatMap(([n, x]) =>
    letters.map(([l, y]) => {
      const point = page(x, y)
      const nudge = placement.nudge
      if (nudge && nudge.at[0] === n && nudge.at[1] === l) {
        point.x += nudge.dx
        point.y += nudge.dy
      }
      return { grids: [n, l] as [string, string], point }
    }),
  )
  const deg = placement.turnDeg ?? 0
  return {
    entryId: `view:${id}`,
    id,
    number: id.replace(/\D/g, '') || null,
    title,
    kind: 'plan',
    planType: 'framing',
    level: /LEVEL (\d+)/.exec(title)?.[0] ?? null,
    scale: scale === undefined ? (SCALES[placement.ratio] ?? null) : scale,
    boxMm: box(
      placement.at.x - 20,
      placement.at.y - 20,
      placement.at.x + 400,
      placement.at.y + 300,
    ),
    confidence: 'high',
    grids: {
      names: [...numbers.map(([n]) => n), ...letters.map(([l]) => l)],
      families: [
        { angleDeg: (((90 + deg) % 180) + 180) % 180, names: numbers.map(([n]) => n) },
        { angleDeg: ((deg % 180) + 180) % 180, names: letters.map(([l]) => l) },
      ],
      crossings,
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

/** S-104 overall at 1/16", its north half at 1/8", A-104 at 1/8" turned 90°, a core plan at 1/4". */
function tower(): DocumentIndex[] {
  return [
    index('pdf-s', [
      sheet('s1', 'S-104', [
        plan('v1', 'LEVEL 4 FRAMING PLAN', { ratio: 192, at: { x: 100, y: 100 } }),
      ]),
      sheet('s2', 'S-104A', [
        plan('v2', 'LEVEL 4 FRAMING PLAN - AREA A', {
          ratio: 96,
          at: { x: 80, y: 60 },
          numbers: ['1', '2', '3'],
        }),
      ]),
      sheet('s3', 'S-501', [
        plan('v3', 'ENLARGED CORE PLAN', {
          ratio: 48,
          at: { x: 50, y: 50 },
          numbers: ['2', '3'],
          letters: ['B'],
        }),
      ]),
    ]),
    index('pdf-a', [
      sheet('a1', 'A-104', [
        plan('v1', 'LEVEL 4 FLOOR PLAN', { ratio: 96, at: { x: 400, y: 50 }, turnDeg: 90 }),
      ]),
    ]),
  ]
}

describe('the project grid (LG-3)', () => {
  it('derives names, families, real spacings and an origin at 1/A from the plan views', () => {
    const grid = readViewFits(tower()).grid!
    expect(grid.source).toBe('derived')
    expect(grid.names).toEqual(['1', '2', '3', '4', 'A', 'B', 'C'])
    expect(grid.origin).toEqual(['1', 'A'])
    expect(grid.families.map((family) => family.lines.map((line) => line.name))).toEqual([
      ['1', '2', '3', '4'],
      ['A', 'B', 'C'],
    ])
    expect(grid.families[0].spacings.map((s) => Math.round(s.spacingMm))).toEqual([
      6000, 6000, 6000,
    ])
    expect(grid.families[1].spacings.map((s) => Math.round(s.spacingMm))).toEqual([7000, 7000])
    expect(grid.families[0].angleDeg).toBeCloseTo(90, 6)
    expect(gridPoint(grid, '1', 'A')!.x).toBeCloseTo(0, 3)
    expect(gridPoint(grid, '3', 'b')!.x).toBeCloseTo(12000, 3)
    expect(gridPoint(grid, 'B', '3')!.y).toBeCloseTo(7000, 3)
    expect(gridPoint(grid, '1', '2')).toBeNull()
    expect(grid.builtFrom).toHaveLength(4)
  })

  it('leaves out names read on one view only and views off their own scale', () => {
    const lone = plan('v9', 'LEVEL 4 PLAN', { ratio: 96, at: { x: 0, y: 0 } })
    lone.grids!.names.push('X')
    lone.grids!.crossings.push({ grids: ['1', 'X'], point: { x: 0, y: 500 } })
    const mislabelled = plan('v8', 'LEVEL 5 PLAN', { ratio: 96, at: { x: 0, y: 0 } }, SCALES[48])
    const grid = deriveProjectGrid(
      [lone, plan('v7', 'LEVEL 3 PLAN', { ratio: 192, at: { x: 0, y: 0 } }), mislabelled].map(
        (view) => ({
          key: view.entryId,
          crossings: view.grids!.crossings,
          families: view.grids!.families,
          ratio: view === mislabelled ? 48 : view.entryId === 'view:v7' ? 192 : 96,
        }),
      ),
    )!
    expect(grid.names).not.toContain('X')
    expect(grid.builtFrom).toEqual(['view:v7', 'view:v9'])
  })

  it('places a line by its crossings with other families only, past a misread of one family', () => {
    // A diagonal misread as "1" crossing 4 (TOWER1's E2.17: "1" crossing 8): the point lies on 4.
    const misread = plan('v9', 'LEVEL 4 PLAN', { ratio: 96, at: { x: 0, y: 0 } })
    const on4 = misread.grids!.crossings.find(
      (crossing) => crossing.grids.includes('4') && crossing.grids.includes('A'),
    )!
    misread.grids!.crossings.push({ grids: ['1', '4'], point: { ...on4.point } })
    const views = [
      misread,
      plan('v7', 'LEVEL 3 PLAN', { ratio: 96, at: { x: 0, y: 0 } }),
      plan('v6', 'LEVEL 2 PLAN', { ratio: 96, at: { x: 0, y: 0 } }),
    ]
    const grid = deriveProjectGrid(
      views.map((view) => ({
        key: view.entryId,
        crossings: view.grids!.crossings,
        families: view.grids!.families,
        ratio: 96,
      })),
    )!
    expect(grid.families[0].spacings.map((each) => Math.round(each.spacingMm))).toEqual([
      6000, 6000, 6000,
    ])
    expect(gridPoint(grid, '2', 'A')!.x - gridPoint(grid, '1', 'A')!.x).toBeCloseTo(6000, 0)
  })

  it('parses a grid spot', () => {
    expect(parseGridSpot('D/5')).toEqual(['D', '5'])
    expect(parseGridSpot(' c.5 × 3 ')).toEqual(['C.5', '3'])
    expect(parseGridSpot('D')).toBeNull()
  })
})

describe('a fit per view (LG-3)', () => {
  it('fits every plan view on its crossings, residual under 25 mm, the core plan too', () => {
    const fits = readViewFits(tower())
    expect(fits.fits).toHaveLength(4)
    for (const fit of fits.fits) {
      expect(fit.status).toBe('grid')
      if (fit.viewId === 'view:v3') continue
      expect(fit.residualMm!).toBeLessThan(VIEW_FITS.goodResidualMm)
      expect(fit.quality).toBe('good')
    }
    // Two crossings fix the core plan exactly: nothing checks it.
    const core = fits.fit('pdf-s', 'view:v3')!
    expect(core.pairs).toHaveLength(2)
    expect(core).toMatchObject({ residualMm: null, quality: null })
    expect(core.scale).toBeCloseTo(48, 6)
    const arch = fits.fit('pdf-a', 'view:v1')!
    expect(arch.rotationDeg).toBeCloseTo(-90, 6)
    // The grid spot 3/B on the architectural plan, mapped into the grid and back.
    const spot = gridToView(arch)!(gridPoint(fits.grid!, '3', 'B')!)
    expect(viewToGrid(arch)!(spot).x).toBeCloseTo(12000, 3)
    expect(fitText(core)).toBe('2 crossings')
    expect(fitText(arch)).toBe('12 crossings · 0 mm')
  })

  it('composes view-to-view transforms from two fits', () => {
    const fits = readViewFits(tower())
    const half = fits.fit('pdf-s', 'view:v2')!
    const overall = fits.fit('pdf-s', 'view:v1')!
    const between = viewToView(half, overall)!
    expect(between.scale).toBeCloseTo(0.5, 6)
    expect(between.source).toBe('fits')
    // Crossing 2/B: on the half at 80 + 6000/96, 60 + 7000/96; on the overall at 100 + 6000/192, …
    const at = applySheetTransform(between.transform, { x: 80 + 6000 / 96, y: 60 + 7000 / 96 })
    expect(at.x).toBeCloseTo(100 + 6000 / 192, 6)
    expect(at.y).toBeCloseTo(100 + 7000 / 192, 6)
    // Across disciplines, the turned architectural plan.
    const arch = fits.fit('pdf-a', 'view:v1')!
    const across = viewToView(overall, arch)!
    expect(across.rotationDeg).toBeCloseTo(90, 6)
    expect(across.quality).toBe('good')
  })

  it('reads a saved sheet-to-sheet link first', () => {
    const fits = readViewFits(tower())
    const link: SetSheetToSheetLink = {
      id: 'link-1',
      kind: 'sheet',
      pdf: { documentId: 'pdf-s', pageId: 's2', viewId: 'view:v2' },
      to: { documentId: 'pdf-s', pageId: 's1' },
      assetId: 'a',
      toAssetId: 'a',
      transform: [0.5, 0, 0, 0.5, 10, 20],
      residualPt: 1,
    }
    const from = { documentId: 'pdf-s', viewId: 'view:v2' }
    const to = { documentId: 'pdf-s', viewId: 'view:v1' }
    const forward = viewTransformBetween(fits, [link], from, to)!
    expect(forward.source).toBe('link')
    const expected = [0.5, 0, 0, 0.5, 10 / PT, 20 / PT]
    forward.transform.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 9))
    expect(forward.residualMm).toBeCloseTo((1 / PT) * 192, 6)
    const back = viewTransformBetween(fits, [link], to, from)!
    expect(back.scale).toBeCloseTo(2, 6)
    expect(viewTransformBetween(fits, [], from, to)!.source).toBe('fits')
  })

  it('derives a sheet link from two fits, judged without counting shared crossings', () => {
    const indexes = tower()
    const fits = readViewFits(indexes)
    const half = fits.fit('pdf-s', 'view:v2')!
    const overall = fits.fit('pdf-s', 'view:v1')!
    const fit = linkFitFromViews(half, overall)!
    expect(fit.pairs).toHaveLength(9)
    expect(fit.residualPt).toBeLessThan(0.01)
    expect(fit.scale).toBeCloseTo(0.5, 6)
    const views = linkableViews(indexes)
    const candidate = {
      from: views.find((view) => view.viewId === 'view:v2')!,
      to: views.find((view) => view.viewId === 'view:v1')!,
    }
    expect(judgeFitsLink(candidate, half, overall, fit)).toEqual({ ok: true })
    expect(judgeFitsLink({ from: candidate.to, to: candidate.from }, half, overall, fit).ok).toBe(
      false,
    )
  })

  it('falls back to one crossing and the scale, no turn (LG8)', () => {
    const indexes = [
      ...tower(),
      index('pdf-m', [
        sheet('m1', 'M-104', [
          plan('v1', 'LEVEL 4 MECHANICAL PLAN', {
            ratio: 96,
            at: { x: 30, y: 30 },
            numbers: ['2'],
            letters: ['B'],
          }),
        ]),
      ]),
    ]
    const fit = readViewFits(indexes).fit('pdf-m', 'view:v1')!
    expect(fit.status).toBe('crossing')
    expect(fit.residualMm).toBeNull()
    expect(fit.quality).toBeNull()
    expect(fit.reason).toBe('one crossing (2/B) and the scale')
    expect(viewToGrid(fit)!({ x: 30 + 6000 / 96, y: 30 + 7000 / 96 }).x).toBeCloseTo(6000, 6)
    expect(fitText(fit)).toBe('One crossing and the scale')
  })

  it('takes one crossing when the grid fit misses, and is unaligned when that misses too', () => {
    // Two crossings of the core plan, one misread 2 m off at its scale: a 1 m residual.
    const misread = tower()
    misread[0].sheets![2].views![0] = plan('v3', 'ENLARGED CORE PLAN', {
      ratio: 48,
      at: { x: 50, y: 50 },
      numbers: ['2', '3'],
      letters: ['B'],
      nudge: { at: ['3', 'B'], dx: 0, dy: 2000 / 48 },
    })
    const fit = readViewFits(misread).fit('pdf-s', 'view:v3')!
    expect(fit.status).toBe('unaligned')
    expect(fit.reason).toMatch(/one crossing and the scale miss by 2000 mm/)
    // Without a scale nothing checks two crossings: they fit, unchecked.
    const unscaled = tower()
    unscaled[0].sheets![2].views![0] = { ...misread[0].sheets![2].views![0], scale: null }
    const loose = readViewFits(unscaled).fit('pdf-s', 'view:v3')!
    expect(loose).toMatchObject({ status: 'grid', residualMm: null, quality: null })
    // No gridlines at all.
    const bare = tower()
    bare[0].sheets![2].views![0] = { ...bare[0].sheets![2].views![0], grids: null }
    const none = readViewFits(bare).fit('pdf-s', 'view:v3')!
    expect(none).toMatchObject({ status: 'unaligned', reason: 'no grid crossings read' })
    expect(fitText(none)).toBe('Unaligned')
    expect(viewToView(none, readViewFits(bare).fits[0])).toBeNull()
  })

  it('saves a two-point pick as a fit, with the grid it is measured in', () => {
    const bare = tower()
    bare[0].sheets![2].views![0] = { ...bare[0].sheets![2].views![0], grids: null }
    const fits = readViewFits(bare)
    const core = fits.fit('pdf-s', 'view:v3')!
    // Two points of the core plan at 1/4" with the grid points they lie on.
    const picks = [
      { pageMm: { x: 50 + 6000 / 48, y: 50 + 7000 / 48 }, gridMm: { x: 6000, y: 7000 } },
      { pageMm: { x: 50 + 12000 / 48, y: 50 + 7000 / 48 }, gridMm: { x: 12000, y: 7000 } },
    ]
    const picked = fitFromPicks(picks)!
    expect(picked.residualMm).toBeNull()
    const saved = withSavedFit({}, core, { method: 'points', ...picked, picks }, fits.grid, {
      newId: (() => {
        let n = 0
        return () => `f${++n}`
      })(),
    })
    if ('refusal' in saved) throw new Error(saved.refusal)
    expect(saved.findings.map((finding) => finding.kind)).toEqual(['fit'])
    for (const finding of saved.findings) expect(findingErrors(finding)).toEqual([])
    expect(saved.findings[0]).toMatchObject({ source: 'user', confirmed: true, method: 'points' })
    // The grid in force is saved on the project (its `grid`), confirmed by the user's fit.
    expect(saved.grid).toEqual(savedGridOf(fits.grid!, 'confirmed'))
    expect(projectGridErrors(saved.grid)).toEqual([])
    const again = readViewFits(bare, { findings: saved.findings, grid: saved.grid })
    expect(again.grid!.source).toBe('saved')
    expect(again.grid!.saved).toBe(saved.grid)
    expect(again.grid!.names).toEqual(fits.grid!.names)
    const fit = again.fit('pdf-s', 'view:v3')!
    expect(fit.status).toBe('saved')
    expect(fit.method).toBe('points')
    expect(fit.reason).toBe('points picked by hand')
    expect(viewToGrid(fit)!({ x: 50 + 18000 / 48, y: 50 }).x).toBeCloseTo(18000, 3)
    expect(fitText(fit)).toBe('Picked')
    // Saving again replaces it; the grid is not saved twice; clearing goes back to unaligned.
    const confirmed = withSavedFit(
      saved,
      fit,
      fitToConfirm(again.fit('pdf-s', 'view:v1')!)!,
      again.grid,
    )
    if ('refusal' in confirmed) throw new Error(confirmed.refusal)
    expect(confirmed.findings.filter((finding) => finding.kind === 'fit')).toHaveLength(1)
    expect(confirmed.grid).toBe(saved.grid)
    const cleared = withoutSavedFit(saved.findings, fit)
    expect(
      readViewFits(bare, { findings: cleared, grid: saved.grid }).fit('pdf-s', 'view:v3')!.status,
    ).toBe('unaligned')
    // The agent's first fit saves the grid proposed (until the person confirms it).
    const agents = withSavedFit({}, core, { method: 'points', ...picked, picks }, fits.grid, {
      by: 'agent',
    })
    expect('grid' in agents && agents.grid?.status).toBe('proposed')
    expect(withSavedFit({}, core, { method: 'points', ...picked }, null)).toEqual({
      refusal: 'There is no project grid to fit the view to.',
    })
  })

  it('refits a new revision from its own grids and keeps the old fit until it stands', () => {
    // S-104 rev 1 in one PDF, rev 2 in another; the first fit saved by hand.
    const rev2 = (grids: boolean, dx = 0) =>
      index('pdf-s2', [
        sheet('n1', 'S-104', [
          grids
            ? plan('v1', 'LEVEL 4 FRAMING PLAN', { ratio: 192, at: { x: 100 + dx, y: 100 } })
            : {
                ...plan('v1', 'LEVEL 4 FRAMING PLAN', { ratio: 192, at: { x: 100, y: 100 } }),
                grids: null,
              },
        ]),
      ])
    const register: ProjectSheet[] = [
      {
        id: 'sh-104',
        number: 'S-104',
        revisions: [
          { issueId: 'issue-1', documentId: 'pdf-s', pageId: 's1' },
          { issueId: 'issue-1', documentId: 'pdf-s2', pageId: 'n1' },
        ],
      },
    ]
    const first = readViewFits(tower(), { register })
    const overall = first.fit('pdf-s', 'view:v1')!
    expect(overall.target.sheet).toEqual({ sheetId: 'sh-104', view: '1' })
    const saved = withSavedFit({}, overall, fitToConfirm(overall)!, first.grid)
    if ('refusal' in saved) throw new Error(saved.refusal)
    const findings: SetFinding[] = saved.findings
    // The new revision reads its own grids: its fit wins, the saved one kept as previous.
    const own = readViewFits([...tower(), rev2(true)], { findings, register }).fit(
      'pdf-s2',
      'view:v1',
    )!
    expect(own.status).toBe('grid')
    expect(own.previous?.id).toBe(findings[0].id)
    // Without grids on the new revision: the saved fit of the one before stands.
    const kept = readViewFits([...tower(), rev2(false)], { findings, register }).fit(
      'pdf-s2',
      'view:v1',
    )!
    expect(kept.status).toBe('saved')
    expect(kept.reason).toBe('grid crossings, saved on an earlier revision')
    expect(fitText(kept)).toBe('Saved (earlier revision) · 0 mm')

    // What changed: the drawing moved 40 mm on the sheet (7.68 m at 1/16").
    const moved = [...tower(), rev2(true, 40)]
    const tags = readViewTags(moved, { register })
    const changes = viewRevisionChanges(
      moved,
      readViewFits(moved, { register }),
      tags,
      { documentId: 'pdf-s', pageId: 's1' },
      { documentId: 'pdf-s2', pageId: 'n1' },
    )
    expect(changes).toHaveLength(1)
    expect(Math.round(changes[0].movedMm!)).toBe(40 * 192)
    expect(changes[0].text).toBe(`fit moved ${40 * 192} mm`)
    // Nothing changed: no row.
    const same = [...tower(), rev2(true)]
    expect(
      viewRevisionChanges(
        same,
        readViewFits(same, { register }),
        null,
        { documentId: 'pdf-s', pageId: 's1' },
        { documentId: 'pdf-s2', pageId: 'n1' },
      ),
    ).toEqual([])
  })

  it('names gridlines added and a fit lost between revisions', () => {
    const older = tower()
    const newer = index('pdf-s2', [
      sheet('n1', 'S-104', [
        {
          ...plan('v1', 'LEVEL 5 FRAMING PLAN', { ratio: 192, at: { x: 100, y: 100 } }),
          grids: {
            names: ['1', '2', '3', '4', 'A', 'B', 'C', 'C.5'],
            families: [],
            crossings: [],
            range: null,
          },
        },
      ]),
    ])
    const indexes = [...older, newer]
    const changes = viewRevisionChanges(
      indexes,
      readViewFits(indexes),
      readViewTags(indexes),
      { documentId: 'pdf-s', pageId: 's1' },
      { documentId: 'pdf-s2', pageId: 'n1' },
    )
    expect(changes[0].text).toBe('grids C.5 added, level LEVEL 4 → LEVEL 5, now unaligned')
  })
})

describe('saved fits and grids as findings (LG-3)', () => {
  const base = { id: 'f1', source: 'user', confidence: 1 } as const
  it('validates a fit', () => {
    const fit = {
      ...base,
      kind: 'fit',
      entry: { documentId: 'pdf-s', pageId: 's1', entryId: 'view:v1' },
      sheet: { sheetId: 'sh-1', view: '1' },
      method: 'points',
      transform: [1, 0, 0, 1, 0, 0],
      pairs: [{ point: { x: 1, y: 2 }, grid: { x: 3, y: 4 }, at: ['1', 'A'] }],
    }
    expect(findingErrors(fit)).toEqual([])
    expect(findingErrors({ ...fit, method: 'guess' })).toEqual([
      'A finding needs a method (grid, crossing, points).',
    ])
    expect(findingErrors({ ...fit, transform: [1, 0] })).toEqual([
      'A finding needs a transform of six numbers.',
    ])
    expect(findingErrors({ ...fit, pairs: [{ point: { x: 1 } }] })).toHaveLength(1)
  })

  it('saves a grid the project validates, and a grid finding is no kind', () => {
    const grid = deriveProjectGrid(
      tower()[0].sheets![0].views!.map((view) => ({
        key: view.entryId,
        crossings: view.grids!.crossings,
        families: view.grids!.families,
        ratio: 192,
      })),
    )!
    const saved = savedGridOf(grid, 'confirmed')
    expect(projectGridErrors(saved)).toEqual([])
    expect(saved.origin).toEqual(['1', 'A'])
    // Read back as saved: the same names, offsets and origin.
    const read = projectGridOf([], saved)!
    expect(read.source).toBe('saved')
    expect(read.names).toEqual(grid.names)
    expect(read.origin).toEqual(grid.origin)
    expect(findingErrors({ ...base, kind: 'grid', grid: saved })).not.toEqual([])
  })
})
