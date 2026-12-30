/**
 * Links, the follow-up of P5-d (PDF-5 plan, L2 and L3 as refreshed; coordination rows "File
 * resolution" and "Opening a link target on desktop"): relative paths and the resolution order on
 * desktop, Copy link target, the selection bar's Shape and summary, own snap points and the Link
 * tool's content snapping.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import { runPdfCommand } from '../commands/history'
import { markupHistory, testMarkup, testRectangle } from '../commands/test-fixtures'
import type { PdfLinkAction, PdfLinkGeometry } from '../model/link'
import type { PdfMarkup } from '../model/markup'
import { pdfSelectionBarWrite, resolvePdfSelectionBar } from '../selection-bar/resolve'
import { markupSnapPoints, markupTargetSink } from '../snap'
import { memoryMarkupStyleDefaults, type PdfToolContext, type PdfToolEvent } from '../tools/common'
import {
  LINK_SHAPE_FIELD,
  PDF_LINK_TOOL,
  type PdfLinkRequest,
  type PdfLinkToolState,
  withLinkRequests,
} from '../tools/link'
import { pageToStack, stackPages } from '../view/page-layout'
import { linkHotspotAs } from './commands'
import {
  absoluteLinkPath,
  linkLocatedName,
  linkTargetText,
  relativeLinkPath,
  resolveLinkAction,
  withLinkRelativePath,
} from './targets'

const BOX = { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 }
const URL_ACTION: PdfLinkAction = { kind: 'url', url: 'https://a.b/' }
const link = (action: PdfLinkAction, id = 'l1', geometry: Partial<PdfLinkGeometry> = {}) =>
  testMarkup(
    'link',
    {
      shape: 'rectangle',
      box: BOX,
      action,
      appearance: 'hidden',
      hover: 'outline',
      ...geometry,
    } as PdfLinkGeometry,
    id,
  )
const polygonLink = (id: string) =>
  testMarkup(
    'link',
    {
      shape: 'polygon',
      points: [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 20, y: 40 },
      ],
      action: URL_ACTION,
      appearance: 'hidden',
      hover: 'outline',
    } as PdfLinkGeometry,
    id,
  )
const library = (...ids: string[]) => ({ has: (id: string) => ids.includes(id) })

describe('link files on desktop (coordination row "File resolution")', () => {
  it('computes a path relative to the linking file and back', () => {
    expect(relativeLinkPath('/Users/a/Set/A.auxx', '/Users/a/Set/B.auxx')).toBe('B.auxx')
    expect(relativeLinkPath('/Users/a/Set/A.auxx', '/Users/a/Set/Rev 2/B.auxx')).toBe(
      'Rev 2/B.auxx',
    )
    expect(relativeLinkPath('/Users/a/Set/A.auxx', '/Users/a/Other/B.auxx')).toBe('../Other/B.auxx')
    expect(relativeLinkPath('/A.auxx', '/x/y/B.auxx')).toBe('x/y/B.auxx')
    // Windows: case folded, backslashes read, `/` written; another drive has no relative path.
    expect(relativeLinkPath('C:\\Jobs\\Set\\A.auxx', 'c:\\jobs\\Old\\B.auxx')).toBe('../Old/B.auxx')
    expect(relativeLinkPath('C:\\Jobs\\A.auxx', 'D:\\Jobs\\B.auxx')).toBeNull()
    expect(relativeLinkPath('A.auxx', '/x/B.auxx')).toBeNull()

    expect(absoluteLinkPath('/Users/a/Set/A.auxx', '../Other/B.auxx')).toBe('/Users/a/Other/B.auxx')
    expect(absoluteLinkPath('/Users/a/Set/A.auxx', './Rev 2/B.auxx')).toBe(
      '/Users/a/Set/Rev 2/B.auxx',
    )
    expect(absoluteLinkPath('C:\\Jobs\\Set\\A.auxx', '../Old/B.auxx')).toBe('C:\\Jobs\\Old\\B.auxx')
    expect(absoluteLinkPath('/A.auxx', '../../B.auxx')).toBe('/B.auxx')
    expect(absoluteLinkPath('/Users/a/A.auxx', '/elsewhere/B.auxx')).toBe('/elsewhere/B.auxx')
    expect(linkLocatedName('Sheets.auxx')).toBe('Sheets')
    expect(linkLocatedName('Plan.pdf')).toBe('Plan.pdf')
  })

  it('resolves a document by id in the library first, then by relative path, else missing', () => {
    const { document } = markupHistory()
    const files = { filePath: (id: string) => (id === 'doc-1' ? '/Jobs/Set/Sheet.auxx' : null) }
    const target: PdfLinkAction = {
      kind: 'document',
      documentId: 'doc-2',
      fileName: 'B.pdf',
      relativePath: '../Old/B.auxx',
      pageLabel: 'A-101',
    }
    // In the library: by id, whatever the path.
    expect(resolveLinkAction(document, target, library('doc-2'), files)).toEqual({
      kind: 'document',
      documentId: 'doc-2',
      pageLabel: 'A-101',
    })
    // Not in the library, desktop: the file at the path from this document's file.
    expect(resolveLinkAction(document, target, library(), files)).toEqual({
      kind: 'path',
      path: '/Jobs/Old/B.auxx',
      documentId: 'doc-2',
      pageLabel: 'A-101',
    })
    // The web (no files), this document without a file, or no path: cannot be found.
    expect(resolveLinkAction(document, target, library())).toMatchObject({ kind: 'missing' })
    expect(resolveLinkAction(document, target, library(), { filePath: () => null })).toMatchObject({
      kind: 'missing',
      locate: true,
    })
    const { relativePath: _path, ...withoutPath } = target
    expect(resolveLinkAction(document, withoutPath, library(), files)).toMatchObject({
      kind: 'missing',
    })
    // An unresolved import with a path opens the file too.
    expect(
      resolveLinkAction(document, { ...target, documentId: null }, library(), files),
    ).toMatchObject({ kind: 'path', documentId: null })
  })

  it('records the relative path when both have files, else keeps it for the same target', () => {
    const paths: Record<string, string> = {
      'doc-1': '/Jobs/Set/A.auxx',
      'doc-2': '/Jobs/Set/Rev/B.auxx',
    }
    const files = { filePath: (id: string) => paths[id] ?? null }
    const action: PdfLinkAction = { kind: 'document', documentId: 'doc-2', fileName: 'B.pdf' }
    expect(withLinkRelativePath(action, 'doc-1', files)).toEqual({
      ...action,
      relativePath: 'Rev/B.auxx',
    })
    // The web: nothing recorded; an edit of the same target keeps the path it had.
    expect(withLinkRelativePath(action, 'doc-1', null)).toEqual(action)
    const before = { ...action, relativePath: 'Rev/B.auxx' }
    expect(withLinkRelativePath(action, 'doc-1', null, before)).toEqual(before)
    expect(
      withLinkRelativePath({ ...action, documentId: 'doc-3' }, 'doc-1', null, before),
    ).not.toHaveProperty('relativePath')
    expect(withLinkRelativePath(URL_ACTION, 'doc-1', files)).toBe(URL_ACTION)
  })
})

describe('Copy link target', () => {
  it('copies a URL as it is and pages and documents as readable references', () => {
    const { document } = markupHistory()
    expect(linkTargetText(document, { kind: 'url', url: 'https://a.b/c' })).toBe('https://a.b/c')
    expect(linkTargetText(document, { kind: 'page', pageId: 'page-2' })).toBe('Page 2')
    expect(linkTargetText(document, { kind: 'page', pageId: 'gone' })).toBe('A removed page')
    expect(
      linkTargetText(document, {
        kind: 'document',
        documentId: 'doc-2',
        fileName: 'B.pdf',
        pageLabel: 'A-101',
      }),
    ).toBe('B.pdf, page A-101')
    expect(
      linkTargetText(document, {
        kind: 'document',
        documentId: 'doc-2',
        fileName: 'B.pdf',
        relativePath: '../Old/B.auxx',
        pageIndex: 2,
      }),
    ).toBe('../Old/B.auxx, page 3')
  })
})

describe('link Shape in the selection bar', () => {
  it('turns hotspots into another shape', () => {
    const box = { shape: 'rectangle' as const, box: BOX }
    expect(linkHotspotAs(box, 'ellipse')).toEqual({ shape: 'ellipse', box: BOX })
    const polygon = linkHotspotAs(box, 'polygon')
    expect(polygon.shape === 'polygon' && polygon.points).toEqual([
      { x: 40, y: 45 },
      { x: 60, y: 45 },
      { x: 60, y: 55 },
      { x: 40, y: 55 },
    ])
    expect(linkHotspotAs(polygonLink('p').geometry as PdfLinkGeometry, 'rectangle')).toEqual({
      shape: 'rectangle',
      box: { center: { x: 20, y: 25 }, widthMm: 20, heightMm: 30, rotationDeg: 0 },
    })
  })

  it('shows Mixed over links of several shapes and writes one step, the action kept', () => {
    const history = markupHistory([link(URL_ACTION), polygonLink('l2')])
    const bar = resolvePdfSelectionBar(history.document, ['l1', 'l2'])
    expect(bar?.fields[0]).toMatchObject({ field: LINK_SHAPE_FIELD, mixed: true, value: '' })
    // Several links have no summary.
    expect(bar?.prompt).toBeUndefined()
    expect(
      pdfSelectionBarWrite(history.document, ['l1', 'l2'], LINK_SHAPE_FIELD, 'oval'),
    ).toBeNull()
    const write = pdfSelectionBarWrite(history.document, ['l1', 'l2'], LINK_SHAPE_FIELD, 'ellipse')!
    expect(runPdfCommand(history, write).status).toBe('committed')
    const [first, second] = history.document.records.markups as PdfMarkup[]
    expect(first.geometry).toMatchObject({ shape: 'ellipse', box: BOX, action: { kind: 'url' } })
    expect(second.geometry).toMatchObject({
      shape: 'ellipse',
      box: { center: { x: 20, y: 25 } },
      action: { kind: 'url', url: 'https://a.b/' },
    })
  })

  it('disables the Shape of a locked link and offers Unlock alone', () => {
    const locked = { ...link(URL_ACTION), locked: true } as PdfMarkup
    const bar = resolvePdfSelectionBar(markupHistory([locked]).document, ['l1'])
    expect(bar).toMatchObject({ commands: ['unlock-markups', 'arrange'] })
    expect(bar?.fields[0]).toMatchObject({ field: LINK_SHAPE_FIELD, disabled: true })
  })
})

describe('link snapping', () => {
  it('a link has own snap points to be moved by, and is no target for other markups', () => {
    const box = link(URL_ACTION)
    expect(markupSnapPoints(box).map((point) => point.kind)).toEqual([
      'endpoint',
      'endpoint',
      'endpoint',
      'endpoint',
      'center',
      'midpoint',
      'midpoint',
      'midpoint',
      'midpoint',
    ])
    const ellipse = link(URL_ACTION, 'l2', { shape: 'ellipse' })
    expect(markupSnapPoints(ellipse).map((point) => point.kind)).toEqual([
      'center',
      'quadrant',
      'quadrant',
      'quadrant',
      'quadrant',
    ])
    expect(markupSnapPoints(polygonLink('l3'))).toHaveLength(6)
    const { document } = markupHistory([box])
    const sink = markupTargetSink(document, box.pageId)
    expect(sink.points).toEqual([])
    expect(sink.segments).toEqual([])
  })

  it('snaps the Link tool’s corners to the content as the other drawing tools do', () => {
    const { document } = markupHistory([testRectangle('r')])
    const context: PdfToolContext = {
      document,
      stack: stackPages(document.pages, 0),
      hiddenLayerIds: new Set(),
      styles: memoryMarkupStyleDefaults(),
    }
    const at = (p: Point2, snap: SnapSettings) => ({
      stack: pageToStack(context.stack.byId.get('page-1')!, p),
      mmPerPixel: 0.1,
      snap,
    })
    const requests: PdfLinkRequest[] = []
    const tool = withLinkRequests(PDF_LINK_TOOL, (request) => requests.push(request))
    let state = tool.begin(context) as PdfLinkToolState
    const events: PdfToolEvent[] = [
      // Close to the rectangle's lower-left corner (80, 90): the corner is taken.
      { type: 'click', pointer: at({ x: 80.2, y: 90.15 }, DEFAULT_SNAP_SETTINGS) },
      { type: 'click', pointer: at({ x: 60, y: 60 }, { ...DEFAULT_SNAP_SETTINGS, master: false }) },
    ]
    for (const event of events) state = tool.reduce(state, event, context).state
    const hotspot = requests[0]?.hotspot
    if (hotspot?.shape !== 'rectangle') throw new Error('no rectangle hotspot')
    expect(hotspot.box.center.x).toBeCloseTo(70, 6)
    expect(hotspot.box.center.y).toBeCloseTo(75, 6)
    expect(hotspot.box.widthMm).toBeCloseTo(20, 6)
    expect(hotspot.box.heightMm).toBeCloseTo(30, 6)
  })
})
