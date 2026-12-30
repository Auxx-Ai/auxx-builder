/** Moving pages: the page order changes, nothing on the pages does. */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from './history'
import { PAGE_REFUSALS, movePagesMutation } from './pages'
import { markupHistory, testLine } from './test-fixtures'

/** Five pages `page-1` to `page-5`, a line on page 1 and one on page 4. */
function fivePages(): PdfHistory {
  const document = structuredClone(markupHistory([testLine('line-1')]).document)
  const [first, second] = document.pages
  document.source.pageCount = 5
  document.pages = [
    first,
    second,
    ...[3, 4, 5].map((number) => ({
      ...structuredClone(second),
      id: `page-${number}`,
      sourceIndex: number - 1,
      label: String(number),
    })),
  ]
  document.records.markups.push({ ...testLine('line-4'), pageId: 'page-4' })
  return new PdfHistory(document)
}

const order = (history: PdfHistory) => history.document.pages.map((page) => page.id)

describe('movePagesMutation', () => {
  it('moves one page before another, to the start and to the end', () => {
    const history = fivePages()
    expect(runPdfCommand(history, movePagesMutation(['page-3'], 'page-1')).status).toBe('committed')
    expect(order(history)).toEqual(['page-3', 'page-1', 'page-2', 'page-4', 'page-5'])
    expect(runPdfCommand(history, movePagesMutation(['page-3'], null)).status).toBe('committed')
    expect(order(history)).toEqual(['page-1', 'page-2', 'page-4', 'page-5', 'page-3'])
    expect(runPdfCommand(history, movePagesMutation(['page-5'], 'page-2')).status).toBe('committed')
    expect(order(history)).toEqual(['page-1', 'page-5', 'page-2', 'page-4', 'page-3'])
  })

  it('puts pages with gaps together in document order, whatever order they are named in', () => {
    const history = fivePages()
    expect(runPdfCommand(history, movePagesMutation(['page-4', 'page-2'], 'page-1')).status).toBe(
      'committed',
    )
    expect(order(history)).toEqual(['page-2', 'page-4', 'page-1', 'page-3', 'page-5'])
  })

  it('leaves the pages, their markups and the source as they were, in one undo step', () => {
    const history = fivePages()
    const before = structuredClone(history.document)
    expect(runPdfCommand(history, movePagesMutation(['page-1', 'page-4'], null)).status).toBe(
      'committed',
    )
    expect(order(history)).toEqual(['page-2', 'page-3', 'page-5', 'page-1', 'page-4'])
    expect(history.document.records).toEqual(before.records)
    expect(history.document.source).toEqual(before.source)
    expect([...history.document.pages].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      before.pages,
    )
    history.undo()
    expect(history.document.pages).toEqual(before.pages)
  })

  it('refuses no pages, a page that is gone and an anchor that names no place', () => {
    const history = fivePages()
    const before = order(history)
    const refused = (ids: string[], beforeId: string | null) =>
      runPdfCommand(history, movePagesMutation(ids, beforeId))
    expect(refused([], null)).toMatchObject({ status: 'rejected', errors: [PAGE_REFUSALS.noPages] })
    expect(refused(['page-9'], null)).toMatchObject({
      status: 'rejected',
      errors: [PAGE_REFUSALS.gone],
    })
    expect(refused(['page-2'], 'page-9')).toMatchObject({
      status: 'rejected',
      errors: [PAGE_REFUSALS.gone],
    })
    // The anchor is one of the moved pages.
    expect(refused(['page-2', 'page-3'], 'page-3')).toMatchObject({
      status: 'rejected',
      errors: [PAGE_REFUSALS.gone],
    })
    expect(order(history)).toEqual(before)
  })
})
