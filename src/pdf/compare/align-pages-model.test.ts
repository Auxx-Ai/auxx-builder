import { describe, expect, it } from 'vitest'
import { createPdfDocument } from '../model/factory'
import {
  alignPicksFit,
  defaultAlignPagesRequest,
  residualIsLarge,
  residualText,
  transformText,
} from './align-pages-model'

const pdf = (documentId: string, labels: string[]) => {
  const document = createPdfDocument({
    assetId: 'b'.repeat(64),
    fileName: `${documentId}.pdf`,
    byteLength: 10,
    pageCount: labels.length,
    pages: labels.map((_, i) => ({ sourceIndex: i, widthMm: 914, heightMm: 610, rotation: 0 })),
    documentId,
  })
  document.pages.forEach((page, i) => {
    page.id = `${documentId}-p${i + 1}`
    page.label = labels[i]
  })
  return document
}

describe('defaultAlignPagesRequest', () => {
  it('pairs the active page with the same label in another PDF, else the same position', () => {
    const newer = pdf('new', ['A-201', 'A-202', 'A-203'])
    const older = pdf('old', ['A-203', 'A-201'])
    expect(defaultAlignPagesRequest([older, newer], 'new', 'new-p1')).toEqual({
      older: { documentId: 'old', pageId: 'old-p2' },
      newer: { documentId: 'new', pageId: 'new-p1' },
    })
    expect(defaultAlignPagesRequest([older, newer], 'new', 'new-p2')?.older).toEqual({
      documentId: 'old',
      pageId: 'old-p2',
    })
  })

  it('falls back to the neighbouring page of the same PDF', () => {
    const only = pdf('one', ['1', '2'])
    expect(defaultAlignPagesRequest([only], 'one', 'one-p2')?.older.pageId).toBe('one-p1')
    expect(defaultAlignPagesRequest([only], 'one', null)?.older.pageId).toBe('one-p2')
    expect(defaultAlignPagesRequest([], 'one', null)).toBeNull()
  })
})

describe('the picks and their text', () => {
  it('fits once both pages have three points and describes the result', () => {
    const older = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 50 },
    ]
    const newer = older.map((p) => ({ x: p.x + 10, y: p.y + 10 }))
    expect(alignPicksFit(older.slice(0, 2), newer)).toBeNull()
    const fit = alignPicksFit(older, newer)
    if (!fit?.ok) throw new Error('no fit')
    expect(transformText(fit.transform)).toBe(
      'Scale 100.00 %, rotation 0.00°, moved 10.00, 10.00 mm',
    )
    expect(transformText({ ...fit.transform, rotationDeg: 359.5 })).toContain('rotation -0.50°')
    expect(residualText(fit.residualMm)).toBe('Residual 0.00 mm')
    expect(residualIsLarge(fit.residualMm)).toBe(false)
    expect(residualIsLarge(2)).toBe(true)
  })
})
