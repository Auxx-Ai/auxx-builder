/**
 * Batch Link with the register's callout targets: a callout naming a register sheet links to the
 * sheet's current revision, a sheet file's page without its index read (its views from the
 * reading), as a `document` action naming the revision; a re-run after a new revision updates the
 * link to the current one; a scoped PDF's page is its own target, and a page skipped there gets
 * none.
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import type { DrawingView } from '../drawing/views'
import type { CalloutTarget, IndexedCallout } from '../drawing-index/passes'
import type { ProjectSheet } from '../../persistence/project-register'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import {
  type BatchLinkReading,
  batchLinkMutation,
  batchLinkReview,
  batchLinkRowCheckable,
  batchLinkTargets,
} from './review'

function documentOf(id: string, labels: readonly string[]): PdfDocument {
  const document = createPdfDocument({
    assetId: 'e'.repeat(64),
    fileName: `${id}.pdf`,
    byteLength: 10,
    pageCount: labels.length,
    pages: labels.map((_, sourceIndex) => ({
      sourceIndex,
      widthMm: 900,
      heightMm: 600,
      rotation: 0 as const,
    })),
  })
  document.documentId = id
  document.name = id
  document.pages.forEach((page, index) => {
    page.id = `${id}-p${index + 1}`
    page.label = labels[index]
  })
  return document
}

const callout = (reference: string, x: number, target: CalloutTarget): IndexedCallout => {
  const slash = reference.indexOf('/')
  return {
    id: `callout:${reference}:${x}`,
    text: `SEE ${reference}`,
    detail: slash > 0 ? reference.slice(0, slash) : null,
    sheet: target.sheet,
    boxMm: { minX: x - 30, minY: 467, maxX: x + 30, maxY: 473 },
    reference,
    hotspot: { center: { x, y: 470 }, widthMm: 20, heightMm: 5, rotationDeg: 0 },
    targets: [target],
  }
}

const C = 'c'.repeat(64)
const D = 'd'.repeat(64)
const sfC = sheetFileDocumentId(C)
const sfD = sheetFileDocumentId(D)
const identity = () => ({ author: 'Tester', now: '2026-10-22T00:00:00.000Z' })

describe('Batch Link with register targets (PS-11)', () => {
  it('links to the current revision’s sheet file and follows a new revision on a re-run', () => {
    const front = documentOf('front', ['F-001'])
    const history = new PdfHistory(front)
    const register: ProjectSheet[] = [
      {
        id: 's2',
        number: 'A-501',
        revisions: [
          { issueId: 'issue-1', documentId: sfC, pageId: sheetFilePageId(C, 0), sha256: C },
        ],
      },
    ]
    const key = (sha: string): CalloutTarget => ({
      sheet: 'A-501',
      documentId: sheetFileDocumentId(sha),
      pageId: sheetFilePageId(sha, 0),
      sheetId: 's2',
    })
    const view = {
      id: 'v',
      number: '5',
      title: null,
      scale: null,
      boxMm: { minX: 10, minY: 20, maxX: 110, maxY: 120 },
    }
    const reading = (sha: string, sheets: ProjectSheet[]): Map<string, BatchLinkReading> =>
      new Map([
        [
          'front',
          {
            callouts: new Map([['front-p1', [callout('5/A-501', 300, key(sha))]]]),
            targetViews: new Map([
              [
                `${sheetFileDocumentId(sha)}:${sheetFilePageId(sha, 0)}`,
                [view as unknown as DrawingView],
              ],
            ]),
            sheets,
          },
        ],
      ])
    const targets = batchLinkTargets([front])
    const rows = batchLinkReview([front], targets, reading(C, register))
    expect(rows).toHaveLength(1)
    expect(rows[0].target).toMatchObject({ documentId: sfC, label: 'A-501', pageIndex: 0 })
    expect(rows[0].action).toMatchObject({
      kind: 'document',
      documentId: sfC,
      fileName: 'A-501.pdf',
      pageIndex: 0,
      region: { boxMm: view.boxMm },
    })
    expect(
      runPdfCommand(
        history,
        batchLinkMutation(rows.filter(batchLinkRowCheckable), 'run-1', identity()),
      ).status,
    ).toBe('committed')

    // A new revision: the callout now names sf-D; the earlier link to sf-C is updated in place.
    const revised: ProjectSheet[] = [
      {
        ...register[0],
        revisions: [
          ...register[0].revisions,
          { issueId: 'issue-1', documentId: sfD, pageId: sheetFilePageId(D, 0), sha256: D },
        ],
      },
    ]
    const again = batchLinkReview([history.document], targets, reading(D, revised))
    expect(
      again.map((row) => [row.state, row.action?.kind === 'document' && row.action.documentId]),
    ).toEqual([['update', sfD]])
    // Without the register the older link is not known as the sheet's: a new row, the link kept.
    const unknown = batchLinkReview(
      [history.document],
      targets,
      new Map([['front', { ...reading(D, revised).get('front')!, sheets: undefined }]]),
    )
    expect(unknown.map((row) => row.state)).toEqual(['new'])
  })

  it('takes a scoped PDF’s page for a register sheet in it, and none when that page is skipped', () => {
    const front = documentOf('front', ['F-001'])
    const arch = documentOf('arch', ['A-101', 'A-201'])
    const target: CalloutTarget = {
      sheet: 'A-201',
      documentId: 'arch',
      pageId: 'arch-p2',
      sheetId: 's1',
    }
    const readings = new Map<string, BatchLinkReading>([
      ['front', { callouts: new Map([['front-p1', [callout('A-201', 200, target)]]]) }],
      ['arch', { callouts: new Map() }],
    ])
    const all = batchLinkTargets([front, arch])
    const rows = batchLinkReview([front, arch], all, readings)
    expect(rows.map((row) => row.target?.key)).toEqual(['arch:arch-p2'])
    expect(rows[0].action).toMatchObject({ kind: 'document', documentId: 'arch', pageIndex: 1 })
    const skipped = batchLinkReview(
      [front, arch],
      all.filter((t) => t.key !== 'arch:arch-p2'),
      readings,
    )
    expect(skipped).toEqual([])
  })
})
