import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createPdfDocument } from '../model/factory'
import {
  noPageNumberRefusal,
  noPageRefusal,
  pageByIdOrNumber,
  pageBySheetNumber,
  resolveDocumentPage,
  resolveDocumentPages,
  resolvePageRef,
  resolvePageRefs,
  resolveQueryPages,
  withPageFieldAliases,
} from './page-resolver'

/*
 * One page reference for every agent tool (pages): a number, an id, digits as a page number unless
 * a sheet is numbered exactly so, a sheet number, a unique id prefix; refusals in tool terms;
 * `page` and `pages` as the old names of `pageId` and `pageIds`.
 */

const A = '39016bac-0000-4000-8000-000000000001'
const B = '39016bac-0000-4000-8000-000000000002'
const C = '7f00aa11-0000-4000-8000-000000000003'

/** Three pages labelled with sheet numbers (as `detect_page_labels` leaves a set). */
const pages = [
  { id: A, number: 1, label: 'S1.01' },
  { id: B, number: 2, label: 'S2.09' },
  { id: C, number: 3, label: '3' },
]
const byLabel = { sheetNumberOf: (page: { label: string }) => page.label }
const idOf = (ref: string | number, list = pages) => {
  const found = resolvePageRef(list, ref, byLabel)
  return 'page' in found ? found.page.id : found.refusal
}

describe('resolvePageRef', () => {
  it('takes a number as the page at that place', () => {
    expect(idOf(1)).toBe(A)
    expect(idOf(2)).toBe(B)
    expect(idOf(4)).toBe(noPageNumberRefusal(4, 3))
  })

  it('takes an id exactly', () => {
    expect(idOf(B)).toBe(B)
  })

  it('reads digits as a page number unless one sheet is numbered exactly so', () => {
    // Page 3 is labelled "3", so "3" is that sheet; "2" is page 2 (no sheet numbered 2).
    expect(idOf('3')).toBe(C)
    expect(idOf('2')).toBe(B)
    const relabelled = [
      { ...pages[0]!, label: '2' },
      { ...pages[1]!, label: 'S2.09' },
      { ...pages[2]!, label: 'S3' },
    ]
    expect(idOf('2', relabelled)).toBe(A)
  })

  it('takes a sheet number, case, dots and dashes aside, and its digits after the letters', () => {
    expect(idOf('S2.09')).toBe(B)
    expect(idOf('s-2.09')).toBe(B)
    expect(idOf('209')).toBe(B)
  })

  it('refuses a sheet number two sheets share, naming both', () => {
    const twice = [
      { id: 'p1', number: 1, label: 'A2.01' },
      { id: 'p2', number: 2, label: 'S2.01' },
    ]
    expect(idOf('201', twice)).toBe('"201" names several sheets: A2.01 (page 1), S2.01 (page 2).')
  })

  it('takes a unique id prefix of 8 characters or more, and refuses an ambiguous one', () => {
    expect(idOf('7f00aa11')).toBe(C)
    expect(idOf('39016bac')).toMatch(/^"39016bac" is the start of several page ids/)
    // Shorter than 8: not a prefix.
    expect(idOf('7f00aa1')).toBe(noPageRefusal('7f00aa1'))
  })

  it('refuses a reference nothing answers to, naming the tool that lists the pages', () => {
    expect(idOf('A9.99')).toBe(
      'There is no page or sheet "A9.99". List them with list_pages or list_sheets.',
    )
    expect(resolvePageRef(pages, 'nope', { listWith: 'list_pages' })).toEqual({
      refusal: 'There is no page or sheet "nope". List them with list_pages.',
    })
  })

  it('without sheet numbers, still takes numbers, ids and prefixes', () => {
    expect(resolvePageRef(pages, 2)).toEqual({ page: pages[1] })
    expect(resolvePageRef(pages, '7f00aa11')).toEqual({ page: pages[2] })
    expect('refusal' in resolvePageRef(pages, 'S2.09')).toBe(true)
  })
})

describe('resolvePageRefs', () => {
  it('names each page once, in the order named', () => {
    expect(resolvePageRefs(pages, ['S2.09', 1, B], byLabel)).toEqual({
      pages: [pages[1], pages[0]],
    })
  })

  it('names every reference that names no page in one refusal', () => {
    const found = resolvePageRefs(pages, ['S2.09', 'X1', 9], byLabel)
    expect(found).toMatchObject({ unknown: ['X1', '9'] })
    expect('refusal' in found && found.refusal).toBe(
      'There are no pages or sheets "X1", "9"; the PDF has 3. List them with list_pages or list_sheets.',
    )
  })

  it('gives the one refusal of a single unknown reference as it is', () => {
    expect(resolvePageRefs(pages, [7], byLabel)).toEqual({
      refusal: noPageNumberRefusal(7, 3),
      unknown: ['7'],
    })
  })
})

describe('the steps on their own', () => {
  it('pageByIdOrNumber leaves sheet numbers to the next step', () => {
    expect(pageByIdOrNumber(pages, 'S2.09')).toBeNull()
    expect(pageByIdOrNumber(pages, A, { prefix: false })).toEqual({ page: pages[0] })
    expect(pageByIdOrNumber(pages, '7f00aa11', { prefix: false })).toBeNull()
  })

  it('pageBySheetNumber answers null when no sheet answers', () => {
    expect(pageBySheetNumber(pages, 'M1', [['S2.09', pages[1]!]])).toBeNull()
    expect(pageBySheetNumber(pages, 'S2.09', [['S2.09', pages[1]!]])).toEqual({ page: pages[1] })
  })
})

describe('a document and a store', () => {
  const document = createPdfDocument({
    assetId: 'e'.repeat(64),
    fileName: 'Set.pdf',
    byteLength: 10,
    pageCount: 2,
    pages: [0, 1].map((sourceIndex) => ({
      sourceIndex,
      widthMm: 914.4,
      heightMm: 609.6,
      rotation: 0 as const,
    })),
    documentId: 'set',
  })
  document.pages[0]!.label = 'A-101'
  document.pages[1]!.label = 'A-102'

  it('resolves an edit tool page by id, number or label as sheet number', () => {
    expect(resolveDocumentPage(document, 2)).toBe(document.pages[1]!.id)
    expect(resolveDocumentPage(document, 'A-101')).toBe(document.pages[0]!.id)
    expect(resolveDocumentPage(document, document.pages[1]!.id)).toBe(document.pages[1]!.id)
    expect(resolveDocumentPage(document, 'A-999')).toEqual({
      refusal: 'There is no page or sheet "A-999". List them with list_pages.',
    })
    expect(resolveDocumentPages(document, ['A-102', 1, 'A-102'])).toEqual([
      document.pages[1]!.id,
      document.pages[0]!.id,
    ])
  })

  it("resolves among a store's every page (a project tab's sheets)", () => {
    const query = {
      pages: () => [
        { id: 'p1', label: 'S-101' },
        { id: 'p2', label: 'S-102' },
      ],
    }
    expect(resolveQueryPages(query, ['S-102', 1])).toEqual(['p2', 'p1'])
    expect(resolveQueryPages(query, ['S-103'])).toEqual({
      refusal: 'There is no page or sheet "S-103". List them with list_pages.',
    })
  })
})

describe('withPageFieldAliases', () => {
  it('adds page and pages as the old names of pageId and pageIds', () => {
    const input = z.strictObject({ pageId: z.string(), pageIds: z.array(z.string()) })
    expect(withPageFieldAliases(input)).toEqual({ page: 'pageId', pages: 'pageIds' })
  })

  it('keeps the aliases given and leaves out a field the input still has', () => {
    const input = z.strictObject({ pageId: z.string(), pages: z.enum(['all']) })
    expect(withPageFieldAliases(input, { id: 'pageId' })).toEqual({ id: 'pageId', page: 'pageId' })
    expect(withPageFieldAliases(z.strictObject({ x: z.number() }))).toBeUndefined()
  })
})
