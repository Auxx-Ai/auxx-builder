import { describe, expect, it } from 'vitest'
import { applySimilarity } from '../model/page-alignment'
import { removePageAlignmentMutation, savePageAlignmentMutation } from './page-alignments'
import { deletePagesMutation } from './pages'
import { runPdfCommand } from './history'
import { markupHistory, T0, T1 } from './test-fixtures'

const OLDER = { documentId: 'older-doc', pageId: 'o1' }
const shift = (dx: number, dy: number) =>
  [
    { x: 10, y: 10 },
    { x: 200, y: 10 },
    { x: 200, y: 280 },
  ].map((p) => ({ older: p, newer: { x: p.x + dx, y: p.y + dy } }))

describe('page alignment commands', () => {
  it('save the fitted alignment on the newer document in one undo step and replace it per pair', () => {
    const history = markupHistory()
    const first = runPdfCommand(
      history,
      savePageAlignmentMutation({
        older: OLDER,
        newerPageId: 'page-1',
        points: shift(10, 10),
        now: T0,
        id: 'al-1',
      }),
    )
    expect(first.status).toBe('committed')
    const [saved] = history.document.records.pageAlignments
    expect(saved).toMatchObject({ id: 'al-1', older: OLDER, newerPageId: 'page-1', createdAt: T0 })
    expect(saved.transform.translateMm.x).toBeCloseTo(10, 9)
    expect(saved.transform.translateMm.y).toBeCloseTo(10, 9)
    expect(saved.residualMm).toBeLessThan(1e-9)
    expect(saved.points).toHaveLength(3)

    // Saved again for the same pair: replaced, id kept.
    runPdfCommand(
      history,
      savePageAlignmentMutation({
        older: OLDER,
        newerPageId: 'page-1',
        points: shift(-5, 2),
        now: T1,
      }),
    )
    expect(history.document.records.pageAlignments).toHaveLength(1)
    const replaced = history.document.records.pageAlignments[0]
    expect(replaced.id).toBe('al-1')
    expect(applySimilarity(replaced.transform, { x: 0, y: 0 }).x).toBeCloseTo(-5, 9)

    history.undo()
    expect(history.document.records.pageAlignments[0].transform.translateMm.x).toBeCloseTo(10, 9)
    history.undo()
    expect(history.document.records.pageAlignments).toEqual([])
    history.redo()
    expect(history.document.records.pageAlignments).toHaveLength(1)
  })

  it('refuse bad picks, a missing page and a page aligned to itself', () => {
    const history = markupHistory()
    const together = shift(0, 0).map((pair) => ({ ...pair, older: { x: 1, y: 1 } }))
    for (const mutation of [
      savePageAlignmentMutation({ older: OLDER, newerPageId: 'page-1', points: together }),
      savePageAlignmentMutation({ older: OLDER, newerPageId: 'gone', points: shift(1, 1) }),
      savePageAlignmentMutation({
        older: { documentId: 'doc-1', pageId: 'page-1' },
        newerPageId: 'page-1',
        points: shift(1, 1),
      }),
      removePageAlignmentMutation(OLDER, 'page-1'),
    ])
      expect(runPdfCommand(history, mutation).status).toBe('rejected')
    expect(history.canUndo).toBe(false)
  })

  it('remove the alignment, and deleting a page drops the alignments on it', () => {
    const history = markupHistory()
    runPdfCommand(
      history,
      savePageAlignmentMutation({ older: OLDER, newerPageId: 'page-1', points: shift(1, 1) }),
    )
    // An older page within the same PDF.
    runPdfCommand(
      history,
      savePageAlignmentMutation({
        older: { documentId: 'doc-1', pageId: 'page-1' },
        newerPageId: 'page-2',
        points: shift(1, 1),
      }),
    )
    expect(history.document.records.pageAlignments).toHaveLength(2)
    expect(runPdfCommand(history, removePageAlignmentMutation(OLDER, 'page-1')).status).toBe(
      'committed',
    )
    expect(history.document.records.pageAlignments).toHaveLength(1)
    history.undo()
    expect(runPdfCommand(history, deletePagesMutation(['page-1'])).status).toBe('committed')
    expect(history.document.records.pageAlignments).toEqual([])
  })
})
