import { describe, expect, it } from 'vitest'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import type { PdfMarkup } from '../model/markup'
import type { ProjectHistoryDocument } from '../store/project-history'
import type { ProjectSheetContent } from '../store/project-types'
import { runPdfCommand } from './history'
import {
  pdfReviewerRefusal,
  projectSheetsReviewerRefusal,
  REVIEWER_REFUSAL,
  reviewerAllowsTool,
} from './reviewer'
import { reviewerMayChangeSheetRecords } from '../../cloud/contract/reviewer-markups'
import { markupHistory, testMarkup, testRectangle } from './test-fixtures'

const SLAB = defaultMeasurementTypeId('measure-area')
const area = (id: string): PdfMarkup =>
  ({
    ...testMarkup(
      'measure-area',
      {
        loops: [
          [
            { x: 0, y: 0 },
            { x: 50, y: 0 },
            { x: 50, y: 50 },
          ],
        ],
      },
      id,
    ),
    typeId: SLAB,
    overrides: {},
  }) as PdfMarkup
const cloud = (id: string): PdfMarkup =>
  testMarkup(
    'cloud',
    {
      points: [
        { x: 10, y: 10 },
        { x: 60, y: 10 },
        { x: 60, y: 40 },
      ],
      arcLengthMm: 5,
    } as never,
    id,
  )

/** A history of a PDF with an area and a rectangle, gated as a reviewer's. */
function reviewerHistory() {
  const history = markupHistory([area('area'), testRectangle('rect')])
  history.setEditGate((before, after) => pdfReviewerRefusal(before, after))
  return history
}

describe('the reviewer gate (project-team-and-access.md, PA6)', () => {
  it('lets a reviewer add, change and delete plain markups', () => {
    const history = reviewerHistory()
    expect(
      runPdfCommand(history, (draft) => {
        draft.records.markups.push(cloud('c1'))
      }).status,
    ).toBe('committed')
    expect(
      runPdfCommand(history, (draft) => {
        const rect = draft.records.markups.find((m) => m.id === 'rect')!
        rect.style.strokeColor = '#00ff00'
      }).status,
    ).toBe('committed')
    expect(
      runPdfCommand(history, (draft) => {
        draft.records.markups = draft.records.markups.filter((m) => m.id !== 'c1')
      }).status,
    ).toBe('committed')
  })

  it('lets a reviewer comment on and set the status of a takeoff markup, nothing else', () => {
    const history = reviewerHistory()
    expect(
      runPdfCommand(history, (draft) => {
        const takeoff = draft.records.markups.find((m) => m.id === 'area')!
        takeoff.comments.push({
          id: 'k',
          author: 'Erik',
          text: 'Check',
          createdAt: '2026-10-23T10:00:00.000Z',
        })
        takeoff.statusId = 'accepted'
        takeoff.modifiedAt = '2026-10-23T10:00:00.000Z'
      }).status,
    ).toBe('committed')
    const moved = runPdfCommand(history, (draft) => {
      const takeoff = draft.records.markups.find((m) => m.id === 'area')!
      if (takeoff.kind === 'measure-area') takeoff.geometry.loops[0][0] = { x: 5, y: 5 }
    })
    expect(moved).toEqual({ status: 'rejected', errors: [REVIEWER_REFUSAL] })
  })

  it('refuses a new takeoff markup, deleting one, and a scale', () => {
    const history = reviewerHistory()
    const document = history.document
    for (const mutate of [
      (draft: typeof document) => void draft.records.markups.push(area('a2')),
      (draft: typeof document) => {
        draft.records.markups = draft.records.markups.filter((m) => m.id !== 'area')
      },
      (draft: typeof document) => {
        draft.records.calibrations.push({ id: 'cal' } as never)
      },
      (draft: typeof document) => {
        draft.pages[0].label = 'A-101'
      },
    ])
      expect(runPdfCommand(history, mutate).status).toBe('rejected')
    expect(history.document).toEqual(document)
  })

  it('lets a reviewer manage the statuses, and Undo their own steps', () => {
    const history = reviewerHistory()
    expect(
      runPdfCommand(history, (draft) => {
        draft.markupStatuses.push({ id: 'checked', name: 'Checked' })
      }).status,
    ).toBe('committed')
    expect(history.undo()).not.toBeNull()
    expect(history.document.markupStatuses.some((status) => status.id === 'checked')).toBe(false)
  })

  it('does not undo a step a reviewer may not make (made before the gate)', () => {
    const history = markupHistory([testRectangle('rect')])
    runPdfCommand(history, (draft) => void draft.records.markups.push(area('a')))
    history.setEditGate((before, after) => pdfReviewerRefusal(before, after))
    expect(history.undo()).toBeNull()
    expect(history.document.records.markups.map((m) => m.id)).toEqual(['rect', 'a'])
    history.setEditGate(null)
    expect(history.undo()).not.toBeNull()
  })

  it('keeps a reviewer to selecting and the markup tools in the PDF app', () => {
    const tools = [{ tool: 'pdf-cloud' }, { tool: 'pdf-text-box' }]
    expect(reviewerAllowsTool('pdf-cloud', tools)).toBe(true)
    expect(reviewerAllowsTool('select', tools)).toBe(true)
    expect(reviewerAllowsTool('pdf-stamp', tools)).toBe(true)
    expect(reviewerAllowsTool('measure-area', tools)).toBe(false)
  })
})

describe('the reviewer gate on project sheets', () => {
  const sheet = (markups: PdfMarkup[]): ProjectSheetContent => ({
    setupRevision: 1,
    markups,
    groups: [],
    calibrations: [],
  })
  const doc = (sheets: Record<string, ProjectSheetContent>): ProjectHistoryDocument =>
    ({
      revisionId: 'r',
      parentRevisionId: null,
      projectId: 'p',
      setupRevision: 1,
      setup: { a: 1 },
      register: { sheets: [], issues: [] },
      sheets,
    }) as unknown as ProjectHistoryDocument
  const loaded = new Map([['s1', sheet([area('area')])]])
  const loadedOf = (id: string) => loaded.get(id)

  it('takes a markup added on a sheet first edited, against its loaded records', () => {
    const before = doc({})
    const after = doc({ s1: sheet([area('area'), cloud('c')]) })
    expect(projectSheetsReviewerRefusal(before, after, loadedOf)).toBeNull()
  })

  it('refuses a takeoff on a sheet, a scale and a setup change', () => {
    const before = doc({})
    expect(
      projectSheetsReviewerRefusal(
        before,
        doc({ s1: sheet([area('area'), area('a2')]) }),
        loadedOf,
      ),
    ).toBe(REVIEWER_REFUSAL)
    expect(
      projectSheetsReviewerRefusal(
        before,
        doc({ s1: { ...sheet([area('area')]), calibrations: [{ id: 'c' } as never] } }),
        loadedOf,
      ),
    ).toBe(REVIEWER_REFUSAL)
    expect(
      projectSheetsReviewerRefusal(before, { ...before, setup: { a: 2 } } as never, loadedOf),
    ).toBe(REVIEWER_REFUSAL)
  })
})

describe('reviewerMayChangeSheetRecords (the Worker’s half)', () => {
  const area = { id: 'm', kind: 'measure-area', points: [1] }
  const sheet = (over: object = {}) => ({
    pdfSchemaVersion: 5,
    markups: [area],
    groups: [],
    calibrations: [{ id: 'c' }],
    ...over,
  })

  it('takes a plain markup, a comment on a measurement, and a first sheet of markups', () => {
    expect(
      reviewerMayChangeSheetRecords(
        sheet(),
        sheet({ markups: [area, { id: 'p', kind: 'cloud' }] }),
      ),
    ).toBe(true)
    expect(
      reviewerMayChangeSheetRecords(sheet(), sheet({ markups: [{ ...area, comments: ['x'] }] })),
    ).toBe(true)
    expect(
      reviewerMayChangeSheetRecords(null, {
        markups: [{ id: 'p', kind: 'cloud' }],
        calibrations: [],
      }),
    ).toBe(true)
  })

  it('refuses a changed scale, a measurement moved or removed, or a first sheet with takeoff', () => {
    expect(reviewerMayChangeSheetRecords(sheet(), sheet({ calibrations: [] }))).toBe(false)
    expect(reviewerMayChangeSheetRecords(sheet(), sheet({ markups: [] }))).toBe(false)
    expect(
      reviewerMayChangeSheetRecords(sheet(), sheet({ markups: [{ ...area, points: [2] }] })),
    ).toBe(false)
    expect(reviewerMayChangeSheetRecords(null, { markups: [area], calibrations: [] })).toBe(false)
    expect(reviewerMayChangeSheetRecords(sheet(), { markups: 'x' })).toBe(false)
  })

  it('does not judge markups across a schema step, which may rewrite them', () => {
    expect(
      reviewerMayChangeSheetRecords(
        sheet(),
        sheet({ pdfSchemaVersion: 6, markups: [{ ...area, points: [2] }] }),
      ),
    ).toBe(true)
    expect(
      reviewerMayChangeSheetRecords(sheet(), sheet({ pdfSchemaVersion: 6, calibrations: [] })),
    ).toBe(false)
  })
})
