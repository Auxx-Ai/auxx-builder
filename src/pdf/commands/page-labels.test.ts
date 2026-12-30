import { describe, expect, it } from 'vitest'
import { createPdfDocument } from '../model/factory'
import { PdfHistory, runPdfCommand } from './history'
import { setPageLabelsMutation } from './rename'

const history = () => {
  const document = createPdfDocument({
    assetId: 'b'.repeat(64),
    fileName: 'Set.pdf',
    byteLength: 10,
    pageCount: 3,
    pages: [0, 1, 2].map((sourceIndex) => ({
      sourceIndex,
      widthMm: 914.4,
      heightMm: 609.6,
      rotation: 0 as const,
    })),
  })
  document.pages.forEach((page, index) => {
    page.id = `page-${index + 1}`
  })
  return new PdfHistory(document)
}

const labels = (h: PdfHistory) => h.document.pages.map((page) => page.label)

describe('setPageLabelsMutation', () => {
  it('relabels every page in one undo step', () => {
    const h = history()
    const result = runPdfCommand(
      h,
      setPageLabelsMutation([
        { pageId: 'page-1', label: ' A-101 ' },
        { pageId: 'page-3', label: 'A-501' },
      ]),
    )
    expect(result.status).toBe('committed')
    expect(labels(h)).toEqual(['A-101', '2', 'A-501'])
    h.undo()
    expect(labels(h)).toEqual(['1', '2', '3'])
    expect(h.canUndo).toBe(false)
    h.redo()
    expect(labels(h)).toEqual(['A-101', '2', 'A-501'])
  })

  it('refuses a result with two equal labels, a blank label and no change, whole', () => {
    const h = history()
    const twice = runPdfCommand(
      h,
      setPageLabelsMutation([
        { pageId: 'page-1', label: 'A-101' },
        { pageId: 'page-2', label: 'a-101' },
      ]),
    )
    expect(twice.status).toBe('rejected')
    // Taking a label another page keeps is refused too.
    expect(runPdfCommand(h, setPageLabelsMutation([{ pageId: 'page-1', label: '2' }])).status).toBe(
      'rejected',
    )
    expect(runPdfCommand(h, setPageLabelsMutation([{ pageId: 'page-1', label: ' ' }])).status).toBe(
      'rejected',
    )
    expect(runPdfCommand(h, setPageLabelsMutation([])).status).toBe('rejected')
    expect(labels(h)).toEqual(['1', '2', '3'])
    expect(h.canUndo).toBe(false)
  })

  it('swaps two labels in one step', () => {
    const h = history()
    const result = runPdfCommand(
      h,
      setPageLabelsMutation([
        { pageId: 'page-1', label: '2' },
        { pageId: 'page-2', label: '1' },
      ]),
    )
    expect(result.status).toBe('committed')
    expect(labels(h)).toEqual(['2', '1', '3'])
  })
})
