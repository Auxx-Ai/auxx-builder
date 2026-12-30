/**
 * View tags across a set: plan types and coverage from titles, the one discipline list, aspects
 * with the list in force, coverage against the level's grid range, and classifications kept against
 * the register sheet so a new revision in another PDF inherits them.
 */
import { describe, expect, it } from 'vitest'
import type { ProjectSheet } from '../../persistence/project-register'
import type { SetFinding } from '../../persistence/set-findings'
import { BUILT_IN_ASPECTS, withAspectWord } from './aspects'
import type { DocumentIndex, IndexedSheet, IndexedView } from './index-view'
import { coverageOfTitle, planTypeOf, setDisciplineOf } from './passes'
import { readViewTags } from './view-tags'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })

function view(
  id: string,
  title: string,
  extra: Partial<IndexedView> & { names?: string[] } = {},
): IndexedView {
  const { names, ...rest } = extra
  return {
    entryId: `view:${id}`,
    id,
    number: id.replace(/\D/g, '') || null,
    title,
    kind: 'plan',
    planType: planTypeOf(title, 'plan'),
    level: /LEVEL (\d+)/.exec(title) ? `LEVEL ${/LEVEL (\d+)/.exec(title)![1]}` : null,
    scale: '1/8" = 1\'-0"',
    boxMm: box(100, 100, 500, 400),
    confidence: 'high',
    ...(names ? { grids: { names, families: [], crossings: [], range: null } } : {}),
    ...rest,
  }
}

function sheet(pageId: string, number: string, views: IndexedView[], title = ''): IndexedSheet {
  return {
    entryId: `sheet:${pageId}`,
    pageId,
    pageNumber: 1,
    sourceIndex: 0,
    sheetNumber: number,
    title,
    discipline: setDisciplineOf(number),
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

describe('readings from titles and sheet numbers (LG-1)', () => {
  it('reads plan types', () => {
    expect(planTypeOf('LEVEL 2 FRAMING PLAN', 'plan')).toBe('framing')
    expect(planTypeOf('FOUNDATION PLAN', 'plan')).toBe('foundation')
    expect(planTypeOf('ROOF FRAMING PLAN', 'plan')).toBe('framing')
    expect(planTypeOf('ROOF PLAN', 'plan')).toBe('roof')
    expect(planTypeOf('ENLARGED CORE PLAN', 'plan')).toBe('enlarged')
    expect(planTypeOf('KEY PLAN', 'plan')).toBe('key')
    expect(planTypeOf('LEVEL 1 FLOOR FINISH PLAN', 'plan')).toBe('finish')
    expect(planTypeOf('LEVEL 1 PLAN', 'plan')).toBe('floor')
    expect(planTypeOf('LEVEL 1 RCP', 'rcp')).toBe('rcp')
    expect(planTypeOf('WALL SECTION', 'section')).toBeNull()
  })

  it('reads coverage words', () => {
    expect(coverageOfTitle('LEVEL 2 FRAMING PLAN - AREA A')).toEqual({
      coverage: 'partial',
      words: 'AREA A',
    })
    expect(coverageOfTitle('PARTIAL LEVEL 2 PLAN')?.coverage).toBe('partial')
    expect(coverageOfTitle('LEVEL 2 PART PLAN')?.coverage).toBe('partial')
    expect(coverageOfTitle('LEVEL 2 PLAN - NORTH HALF')?.coverage).toBe('partial')
    expect(coverageOfTitle('LEVEL 2 PLAN - WEST')?.coverage).toBe('partial')
    expect(coverageOfTitle('OVERALL LEVEL 2 FRAMING PLAN')?.coverage).toBe('overall')
    expect(coverageOfTitle('LEVEL 2 FRAMING PLAN')).toBeNull()
  })

  it('maps the UDS designators onto the one discipline list', () => {
    expect(setDisciplineOf('S-201')).toBe('structural')
    expect(setDisciplineOf('FP-101')).toBe('fire-protection')
    expect(setDisciplineOf('SK-1')).toBe('other')
    // The full UDS list (project schema 19, VS11): no longer collapsed to other.
    expect(setDisciplineOf('ID-101')).toBe('interiors')
    expect(setDisciplineOf('G-001')).toBe('general')
    expect(setDisciplineOf('FA-2')).toBe('fire-alarm')
    expect(setDisciplineOf('X-1')).toBe('other')
    expect(setDisciplineOf('3')).toBeNull()
  })
})

describe('readViewTags (LG-1)', () => {
  it('reads disciplines from the register, the member, then the sheet number', () => {
    const indexes = [
      index('pdf-a', [sheet('p1', 'A-101', [view('v1', 'LEVEL 1 PLAN')]), sheet('p2', 'X1', [])]),
    ]
    const register: ProjectSheet[] = [
      {
        id: 'sh-1',
        number: 'A-101',
        discipline: 'civil',
        revisions: [{ issueId: 'issue-1', documentId: 'pdf-a', pageId: 'p1' }],
      },
    ]
    const tags = readViewTags(indexes, {
      register,
      members: [{ documentId: 'pdf-a', discipline: 'landscape' }],
    })
    expect(tags.sheet('pdf-a', 'sheet:p1')).toMatchObject({
      discipline: { value: 'civil', read: 'civil', finding: null },
      sheetKey: { sheetId: 'sh-1' },
    })
    expect(tags.sheet('pdf-a', 'sheet:p2')?.discipline.value).toBe('landscape')
    expect(tags.view('pdf-a', 'view:v1')).toMatchObject({
      discipline: 'civil',
      sheetKey: { sheetId: 'sh-1', view: '1' },
    })
    const plain = readViewTags(indexes)
    expect(plain.sheet('pdf-a', 'sheet:p1')?.discipline.value).toBe('architectural')
  })

  it('reads aspects with the list in force, from the view’s title or its sheet’s', () => {
    const indexes = [
      index('pdf-s', [
        sheet('p1', 'S-201', [view('v1', 'LEVEL 2 TOP REINFORCING PLAN')]),
        sheet('p2', 'S-202', [view('v2', 'LEVEL 2 PLAN')], 'LEVEL 2 BOTTOM MAT PLAN'),
        sheet('p3', 'S-203', [view('v3', 'LEVEL 2 B.M. REBAR')]),
        sheet('p4', 'S-501', [view('v4', 'TOP MAT DETAIL', { kind: 'detail', planType: null })]),
      ]),
    ]
    const tags = readViewTags(indexes)
    expect(tags.view('pdf-s', 'view:v1')?.aspect.value).toBe('rebar-top')
    expect(tags.view('pdf-s', 'view:v1')?.aspectWord).toBe('TOP REINFORCING')
    expect(tags.view('pdf-s', 'view:v2')?.aspect.value).toBe('rebar-bottom')
    expect(tags.view('pdf-s', 'view:v3')?.aspect.value).toBe('general')
    // Only plans take an aspect.
    expect(tags.view('pdf-s', 'view:v4')?.aspect.value).toBeNull()
    const list = withAspectWord(BUILT_IN_ASPECTS, 'rebar-bottom', 'B.M. REBAR')
    expect(readViewTags(indexes, { aspects: list }).view('pdf-s', 'view:v3')?.aspect.value).toBe(
      'rebar-bottom',
    )
  })

  it('reads coverage from the page first, then the level’s grid range', () => {
    const all = ['1', '2', '3', '4', '5', '6', '7', 'A', 'B', 'C', 'D', 'E', 'F']
    const indexes = [
      index('pdf-s', [
        sheet('p1', 'S-201', [view('v1', 'LEVEL 2 FRAMING PLAN', { names: all })]),
        sheet('p2', 'S-202', [
          view('v2', 'LEVEL 2 FRAMING PLAN', { names: ['1', '2', '3', '4', 'A', 'B', 'C'] }),
        ]),
        sheet('p3', 'S-203', [
          view('v3', 'LEVEL 2 FRAMING PLAN - AREA B', {
            names: all,
            coverage: { coverage: 'partial', reason: 'title: AREA B' },
          }),
        ]),
        sheet('p4', 'S-301', [view('v4', 'LEVEL 3 FRAMING PLAN')]),
        sheet('p5', 'S-401', [
          view('v5', 'LEVEL 4 FRAMING PLAN'),
          view('v6', 'LEVEL 4 FRAMING PLAN', {
            coverage: { coverage: 'partial', reason: 'a match line to S-402', weak: true },
          }),
        ]),
        // Another discipline is another group.
        sheet('p6', 'A-201', [view('v7', 'LEVEL 2 PLAN', { names: ['1', '2'] })]),
      ]),
    ]
    const tags = readViewTags(indexes)
    const coverage = (id: string) => {
      const found = tags.view('pdf-s', `view:${id}`)
      return [found?.coverage.value, found?.coverageReason]
    }
    expect(coverage('v1')).toEqual(['overall', 'the level’s grid range'])
    expect(coverage('v2')).toEqual(['partial', 'a grid range smaller than the level’s'])
    expect(coverage('v3')).toEqual(['partial', 'title: AREA B'])
    expect(coverage('v4')).toEqual(['overall', 'the only plan of its level'])
    expect(coverage('v5')).toEqual([null, null])
    expect(coverage('v6')).toEqual(['partial', 'a match line to S-402'])
    expect(coverage('v7')).toEqual(['overall', 'the only plan of its level'])
  })

  it('applies classifications kept against the register sheet to a new revision', () => {
    const old = index('pdf-old', [
      sheet('p1', 'S-201', [view('v3', 'LEVEL 2 PLAN'), view('vx', 'PLAN', { number: null })]),
    ])
    const moved = view('vx', 'PLAN', { number: null, boxMm: box(110, 105, 510, 405) })
    const next = index('pdf-new', [sheet('q1', 'S-201', [view('v3', 'LEVEL 2 PLAN'), moved])])
    const register: ProjectSheet[] = [
      {
        id: 'sh-1',
        number: 'S-201',
        revisions: [
          { issueId: 'issue-1', documentId: 'pdf-old', pageId: 'p1' },
          { issueId: 'issue-1', documentId: 'pdf-new', pageId: 'q1' },
        ],
      },
    ]
    const ref = (entryId: string) => ({
      documentId: 'pdf-old',
      pageId: 'p1',
      entryId,
      box: { x: 283, y: 283, width: 1134, height: 850 },
    })
    const findings: SetFinding[] = [
      {
        id: 'f1',
        kind: 'classification',
        source: 'user',
        confidence: 1,
        confirmed: true,
        entry: ref('view:v3'),
        field: 'aspect',
        value: 'pt',
        sheet: { sheetId: 'sh-1', view: '3' },
      },
      {
        id: 'f2',
        kind: 'classification',
        source: 'user',
        confidence: 1,
        confirmed: true,
        entry: ref('view:vx'),
        field: 'level',
        value: 'LEVEL 9',
        sheet: { sheetId: 'sh-1' },
      },
      // Before LG-1: on the entry alone, so only the old page reads it.
      {
        id: 'f3',
        kind: 'classification',
        source: 'user',
        confidence: 1,
        confirmed: true,
        entry: ref('view:v3'),
        field: 'coverage',
        value: 'partial',
      },
    ]
    const tags = readViewTags([next, old], { findings, register })
    expect(tags.view('pdf-new', 'view:v3')?.aspect).toMatchObject({ value: 'pt', read: 'general' })
    expect(tags.view('pdf-new', 'view:vx')?.level.value).toBe('LEVEL 9')
    expect(tags.view('pdf-new', 'view:v3')?.coverage.finding).toBeNull()
    expect(tags.view('pdf-old', 'view:v3')?.coverage.value).toBe('partial')
    // Without the register, the new revision reads its own drawing.
    expect(readViewTags([next], { findings }).view('pdf-new', 'view:v3')?.aspect.value).toBe(
      'general',
    )
  })
})
