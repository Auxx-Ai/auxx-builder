import { describe, expect, it } from 'vitest'
import { runPdfCommand, PdfHistory } from '../commands/history'
import { autoSetupOf } from '../auto-setup/model'
import { testIndex, testLabelStep } from '../auto-setup/test-fixtures'
import { autoSetupMark, withAutoSetupMarkOnPage } from '../model/auto-setup-mark'
import { createPdfDocument } from '../model/factory'
import type { PdfDocument } from '../model/document'
import { carryAcrossFilesMutation } from './carry-forward'
import {
  issueSetupGroup,
  issueSetupMutation,
  issueSetupPages,
  issueSetupRowText,
} from './issue-setup'

function pdf(documentId: string, pageIds: readonly string[]): PdfDocument {
  const document = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: `${documentId}.pdf`,
    byteLength: 10,
    pageCount: pageIds.length,
    pages: pageIds.map((_, i) => ({
      sourceIndex: i,
      widthMm: 400,
      heightMm: 300,
      rotation: 0 as const,
    })),
    documentId,
  })
  pageIds.forEach((id, i) => {
    document.pages[i].id = id
    document.pages[i].label = String(i + 1)
  })
  return document
}

describe('the Setup section of What changed (PJ-8)', () => {
  it('lists the pages an issue brought in, by PDF', () => {
    const pages = issueSetupPages(
      {
        sheets: [
          {
            id: 's1',
            number: 'A-101',
            revisions: [
              { documentId: 'bid', pageId: 'p1', issueId: 'i0' },
              { documentId: 'add', pageId: 'q1', issueId: 'i1' },
            ],
          },
          {
            id: 's2',
            number: 'A-102',
            revisions: [{ documentId: 'add', pageId: 'q2', issueId: 'i1' }],
          },
          {
            id: 's3',
            number: 'A-103',
            revisions: [{ documentId: 'bid', pageId: 'p3', issueId: 'i0' }],
          },
        ],
      },
      'i1',
    )
    expect([...pages.entries()].map(([id, set]) => [id, [...set]])).toEqual([['add', ['q1', 'q2']]])
  })

  it('offers the add and update rows on the issue pages and applies only them', () => {
    const document = pdf('add', ['q1', 'q2', 'q3'])
    // q2 was labelled by Auto-setup before (an update); q3 by hand (a replace, left out).
    document.pages[1].label = 'OLD'
    document.pages[1].autoSetup = autoSetupMark('labels', 'q2')
    document.pages[2].label = 'mine'
    const index = testIndex(document, [
      { pageId: 'q1', sheetNumber: 'A-101' },
      { pageId: 'q2', sheetNumber: 'A-102' },
      { pageId: 'q3', sheetNumber: 'A-103' },
    ])
    const setup = autoSetupOf({ document, index }, [testLabelStep()])
    const group = issueSetupGroup(setup, new Set(['q1', 'q2', 'q3']), 'add.pdf')!
    expect(group.rows.map((row) => [row.id, row.kind])).toEqual([
      ['labels:q1', 'add'],
      ['labels:q2', 'update'],
    ])
    expect(issueSetupRowText(group.rows[1], 'Page labels')).toBe('Page labels: A-102 (was OLD)')
    // Pages outside the issue give no group.
    expect(issueSetupGroup(setup, new Set(['zz']), 'add.pdf')).toBeNull()

    const plan = issueSetupMutation(group)
    if (typeof plan === 'string') throw new Error(plan)
    const history = new PdfHistory(document)
    expect(runPdfCommand(history, plan.mutate).status).toBe('committed')
    expect(history.document.pages.map((page) => page.label)).toEqual(['A-101', 'A-102', 'mine'])
    expect(issueSetupMutation(group, ['labels:q3'])).toBe('Auto-setup has nothing to apply.')
  })
})

describe('carried Auto-setup marks', () => {
  it('re-keys page scale and scale region marks to the new page', () => {
    const scale = { autoSetup: autoSetupMark('page-scales', 'p1') }
    const region = { autoSetup: autoSetupMark('scale-regions', 'p1:5') }
    const other = { autoSetup: autoSetupMark('scale-regions', 'p9:5') }
    expect(withAutoSetupMarkOnPage(scale, 'p1', 'q1').autoSetup).toEqual({
      step: 'page-scales',
      key: 'q1',
    })
    expect(withAutoSetupMarkOnPage(region, 'p1', 'q1').autoSetup).toEqual({
      step: 'scale-regions',
      key: 'q1:5',
    })
    expect(withAutoSetupMarkOnPage(other, 'p1', 'q1')).toBe(other)
    const plain = {}
    expect(withAutoSetupMarkOnPage(plain, 'p1', 'q1')).toBe(plain)
  })

  it('keeps the mark on a calibration Bring in issue carries forward', () => {
    const older = pdf('bid', ['p1'])
    older.records.calibrations.push({
      id: 'cal-1',
      pageId: 'p1',
      region: null,
      autoSetup: autoSetupMark('page-scales', 'p1'),
    } as unknown as PdfDocument['records']['calibrations'][number])
    const newer = pdf('add', ['q1'])
    const mutation = carryAcrossFilesMutation(older, 'p1', 'q1', { newId: () => 'cal-2' })!
    const candidate = structuredClone(newer)
    mutation(candidate, newer)
    expect(candidate.records.calibrations).toHaveLength(1)
    expect(candidate.records.calibrations[0]).toMatchObject({
      id: 'cal-2',
      pageId: 'q1',
      autoSetup: { step: 'page-scales', key: 'q1' },
    })
  })
})
