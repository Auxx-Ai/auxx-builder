import { describe, expect, it, vi } from 'vitest'
import { PDF_LINKS } from '../../../config/pdf-policy'
import {
  currentRevisionDocument,
  documentRevision,
  LinkPreviewCache,
  linkPreviewCaption,
  linkPreviewKey,
  linkPreviewPageId,
  linkPreviewPlacement,
  linkPreviewSource,
  zoomPreviewAbout,
} from './preview-model'

const doc = {
  documentId: 'doc-a',
  pages: [
    { id: 'p1', label: 'A-101' },
    { id: 'p2', label: 'A-501' },
  ],
  pageVersions: [],
} as never

describe('linkPreviewSource', () => {
  it('previews a page link as the whole page and a region link as its box', () => {
    expect(linkPreviewSource(doc, { kind: 'page', pageId: 'p2' })).toEqual({
      kind: 'target',
      documentId: 'doc-a',
      page: { pageId: 'p2' },
      region: null,
      fileName: null,
    })
    const boxMm = { minX: 1, minY: 2, maxX: 30, maxY: 40 }
    const from = { sheet: 'A-501', detail: '5', title: 'WALL SECTION' }
    expect(
      linkPreviewSource(doc, { kind: 'page', pageId: 'p2', view: { kind: 'region', boxMm, from } }),
    ).toMatchObject({ kind: 'target', region: { boxMm, from } })
    // A centre-and-zoom view previews the page.
    expect(
      linkPreviewSource(doc, {
        kind: 'page',
        pageId: 'p2',
        view: { centerMm: { x: 1, y: 1 }, zoom: 2 },
      }),
    ).toMatchObject({ region: null })
  })

  it('says why a page that is gone or an address that is refused cannot be previewed', () => {
    expect(linkPreviewSource(doc, { kind: 'page', pageId: 'gone' }).kind).toBe('missing')
    expect(linkPreviewSource(doc, { kind: 'url', url: 'javascript:alert(1)' }).kind).toBe('missing')
    expect(linkPreviewSource(doc, { kind: 'url', url: 'example.com/x' })).toEqual({
      kind: 'url',
      url: 'https://example.com/x',
    })
  })

  it('names the other PDF of a document link and refuses an unresolved one', () => {
    expect(
      linkPreviewSource(doc, {
        kind: 'document',
        documentId: 'doc-b',
        fileName: 'Structure.pdf',
        pageLabel: 'S-201',
      }),
    ).toEqual({
      kind: 'target',
      documentId: 'doc-b',
      page: { pageLabel: 'S-201' },
      region: null,
      fileName: 'Structure.pdf',
    })
    expect(
      linkPreviewSource(doc, { kind: 'document', documentId: null, fileName: 'Lost.pdf' }),
    ).toEqual({ kind: 'missing', message: 'Lost.pdf was not found in the library.' })
  })
})

describe('linkPreviewPageId', () => {
  it('finds the page by id, label, index or the first page', () => {
    expect(linkPreviewPageId(doc, { pageId: 'p1' })).toBe('p1')
    expect(linkPreviewPageId(doc, { pageLabel: 'a-501' })).toBe('p2')
    expect(linkPreviewPageId(doc, { pageIndex: 1 })).toBe('p2')
    expect(linkPreviewPageId(doc, {})).toBe('p1')
    expect(linkPreviewPageId(doc, { pageLabel: 'Z-9' })).toBeNull()
  })
})

describe('linkPreviewCaption', () => {
  const sheet = {
    sheetNumber: 'A-501',
    title: 'DETAILS',
    views: [{ number: '5', title: 'WALL SECTION', scale: '1 1/2" = 1\'-0"' }],
  }
  it('names the sheet and its title for a page', () => {
    expect(
      linkPreviewCaption({ page: { label: '7' }, pageNumber: 7, sheet, fileName: 'B.pdf' }),
    ).toEqual({ title: 'A-501 · DETAILS', file: 'B.pdf', note: null })
    expect(linkPreviewCaption({ page: { label: '' }, pageNumber: 3, sheet: null }).title).toBe(
      'Page 3',
    )
  })

  it('names the view with its detail, title and scale for a region with from', () => {
    expect(
      linkPreviewCaption({
        page: { label: 'A-501' },
        pageNumber: 2,
        sheet,
        from: { sheet: 'A-501', detail: '5' },
      }).title,
    ).toBe('A-501 · 5 · WALL SECTION · 1 1/2" = 1\'-0"')
  })

  it('says when the view is no longer on the sheet', () => {
    const caption = linkPreviewCaption({
      page: { label: 'A-501' },
      pageNumber: 2,
      sheet,
      from: { sheet: 'A-501', detail: '9', title: 'STAIR' },
    })
    expect(caption.note).toBe('View 9 is no longer on A-501.')
    expect(caption.title).toBe('A-501 · 9 · STAIR')
    // Views not indexed yet: no note.
    expect(
      linkPreviewCaption({
        page: { label: 'A-501' },
        pageNumber: 2,
        sheet: { ...sheet, views: null },
        from: { sheet: 'A-501', detail: '9' },
      }).note,
    ).toBeNull()
  })
})

describe('linkPreviewPlacement', () => {
  const viewport = { width: 1200, height: 800 }
  const size = { width: 320, height: 260 }
  it('goes to the right of the link, centred on it, when it fits', () => {
    const place = linkPreviewPlacement(
      { left: 100, top: 300, width: 50, height: 20 },
      size,
      viewport,
    )
    expect(place).toEqual({ left: 158, top: 180, side: 'right' })
  })
  it('goes to the left near the right edge, and below when neither side fits', () => {
    expect(
      linkPreviewPlacement({ left: 1000, top: 300, width: 50, height: 20 }, size, viewport).side,
    ).toBe('left')
    const narrow = { width: 400, height: 800 }
    const below = linkPreviewPlacement(
      { left: 150, top: 100, width: 100, height: 20 },
      size,
      narrow,
    )
    expect(below.side).toBe('below')
    expect(below.top).toBe(128)
    expect(below.left).toBeGreaterThanOrEqual(8)
    expect(below.left + size.width).toBeLessThanOrEqual(narrow.width - 8)
  })
  it('stays inside the viewport near its top', () => {
    const place = linkPreviewPlacement({ left: 100, top: 0, width: 50, height: 10 }, size, viewport)
    expect(place.top).toBe(PDF_LINKS.previewGapPx)
  })
})

describe('zoomPreviewAbout', () => {
  const frame = { width: 300, height: 200 }
  it('zooms about the pointer, between fitted and the most', () => {
    const zoomed = zoomPreviewAbout({ scale: 1, x: 0, y: 0 }, 2, { x: 150, y: 100 }, frame)
    expect(zoomed).toEqual({ scale: 2, x: -150, y: -100 })
    expect(zoomPreviewAbout(zoomed, 0.1, { x: 0, y: 0 }, frame)).toEqual({ scale: 1, x: 0, y: 0 })
    expect(zoomPreviewAbout(zoomed, 100, { x: 0, y: 0 }, frame).scale).toBe(
      PDF_LINKS.previewMaxZoom,
    )
  })
})

describe('LinkPreviewCache', () => {
  it('keeps a picture per key, draws once, drops the oldest and releases it', async () => {
    const release = vi.fn()
    const cache = new LinkPreviewCache<string>(2, release)
    const draw = vi.fn(async () => 'a')
    await cache.get('a', draw)
    await cache.get('a', draw)
    expect(draw).toHaveBeenCalledTimes(1)
    await cache.get('b', async () => 'b')
    await cache.get('a', draw) // a is now the newest
    await cache.get('c', async () => 'c')
    await Promise.resolve()
    expect(release).toHaveBeenCalledWith('b')
    expect(cache.size).toBe(2)
  })

  it('does not keep a failed draw', async () => {
    const cache = new LinkPreviewCache<string>(4)
    await expect(cache.get('x', () => Promise.reject(new Error('no')))).rejects.toThrow('no')
    await Promise.resolve()
    expect(cache.size).toBe(0)
  })

  it('keys by link, target page, region, revision and width', () => {
    const a = {}
    const b = {}
    expect(documentRevision(a)).toBe(documentRevision(a))
    expect(documentRevision(a)).not.toBe(documentRevision(b))
    const base = {
      markupId: 'm',
      documentId: 'd',
      pageId: 'p',
      region: null,
      revision: 1,
      widthPx: 640,
    }
    expect(linkPreviewKey(base)).not.toBe(linkPreviewKey({ ...base, revision: 2 }))
    expect(linkPreviewKey(base)).not.toBe(
      linkPreviewKey({ ...base, region: { minX: 0, minY: 0, maxX: 1, maxY: 1 } }),
    )
  })
})

describe('currentRevisionDocument (a register sheet’s revision previews its current one)', () => {
  const sheets = [
    {
      id: 'sheet-1',
      number: 'S-201',
      revisions: [
        { documentId: 'sf-old', pageId: 'sf-old-p0', sha256: 'a'.repeat(64), issueId: 'i1' },
        { documentId: 'sf-new', pageId: 'sf-new-p0', sha256: 'b'.repeat(64), issueId: 'i1' },
      ],
    },
  ]
  it('maps an earlier revision to the current one, anything else to itself', () => {
    expect(currentRevisionDocument('sf-old', sheets)).toBe('sf-new')
    expect(currentRevisionDocument('sf-new', sheets)).toBe('sf-new')
    expect(currentRevisionDocument('pdf-1', sheets)).toBe('pdf-1')
    expect(currentRevisionDocument('sf-old', undefined)).toBe('sf-old')
  })
})
