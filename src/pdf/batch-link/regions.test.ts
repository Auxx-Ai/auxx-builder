/**
 * Region targets: the view a region came from looked up by `from`, Batch Link to the view with the
 * callout's detail number, re-runs that update a moved region, the dialog's region drafts,
 * following a region and the Batch Link style of new and updated links.
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import type { DrawingView } from '../drawing/views'
import type { IndexedCallout } from '../drawing-index/passes'
import {
  draftWithDrawnRegion,
  draftWithView,
  initialLinkDraft,
  LINK_VIEW_REQUIRED,
  linkActionOfDraft,
} from '../links/dialog-model'
import { linkRegionOfView, sameLinkRegion, viewOfRegionSource } from '../links/link-regions'
import { resolveLinkAction } from '../links/targets'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import type { PdfLinkMarkup } from '../links/commands'
import {
  type BatchLinkReading,
  type BatchLinkRow,
  batchLinkMutation,
  batchLinkReview,
  batchLinkRowCheckable,
  batchLinkTargets,
} from './review'

function documentOf(id: string, labels: readonly string[]): PdfDocument {
  const document = createPdfDocument({
    assetId: 'd'.repeat(64),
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

function view(
  id: string,
  number: string | null,
  title: string | null,
  box: [number, number, number, number],
): DrawingView {
  const [minX, minY, maxX, maxY] = box
  return {
    id,
    number,
    title,
    titleBoxMm: null,
    scale: null,
    boxMm: { minX, minY, maxX, maxY },
    rotation: 0,
    source: 'title',
    confidence: 'high',
  } as DrawingView
}

function callout(reference: string, x: number): IndexedCallout {
  const slash = reference.indexOf('/')
  const sheet = slash > 0 ? reference.slice(slash + 1) : reference
  return {
    id: `callout:${reference}:${x}`,
    text: `SEE ${reference}`,
    detail: slash > 0 ? reference.slice(0, slash) : null,
    sheet,
    boxMm: { minX: x - 30, minY: 467, maxX: x + 30, maxY: 473 },
    reference,
    hotspot: { center: { x, y: 470 }, widthMm: 20, heightMm: 5, rotationDeg: 0 },
    targets: [{ sheet }],
  }
}

const identity = () => {
  let n = 0
  return { author: 'Tester', now: '2026-10-20T00:00:00.000Z', newId: () => `id-${++n}` }
}
const checked = (rows: readonly BatchLinkRow[]) => rows.filter(batchLinkRowCheckable)

describe('viewOfRegionSource', () => {
  const views = [
    view('v1', '5', 'WALL SECTION', [10, 10, 100, 100]),
    view('v2', '6', 'STAIR DETAIL', [110, 10, 200, 100]),
    view('v3', '7', 'FOOTING', [210, 10, 300, 100]),
    view('v4', '7', 'PIER', [310, 10, 400, 100]),
    view('v5', null, 'KEY PLAN', [410, 10, 500, 100]),
  ]
  it('finds the view by its detail number, ignoring case and spaces', () => {
    expect(viewOfRegionSource(views, { detail: ' 6 ' })?.id).toBe('v2')
    expect(viewOfRegionSource(views, { detail: '9' })).toBeNull()
  })
  it('tells views sharing a number apart by title, else finds none', () => {
    expect(viewOfRegionSource(views, { detail: '7' })).toBeNull()
    expect(viewOfRegionSource(views, { detail: '7', title: 'pier' })?.id).toBe('v4')
  })
  it('finds a view without a number by its title', () => {
    expect(viewOfRegionSource(views, { detail: null, title: 'Key  plan' })?.id).toBe('v5')
    expect(viewOfRegionSource(views, { detail: null })).toBeNull()
  })
  it('makes a region naming the view, not its positional id', () => {
    const region = linkRegionOfView(views[0], 'A-501')
    expect(region).toEqual({
      kind: 'region',
      boxMm: { minX: 10, minY: 10, maxX: 100, maxY: 100 },
      from: { sheet: 'A-501', detail: '5', title: 'WALL SECTION' },
    })
    expect(sameLinkRegion(region, structuredClone(region))).toBe(true)
    expect(sameLinkRegion(region, { ...region, boxMm: { ...region.boxMm, maxX: 101 } })).toBe(false)
  })
})

describe('Batch Link to views', () => {
  const sheetViews = [view('v1', '5', 'WALL SECTION', [10, 10, 100, 100])]
  const reading = (views: DrawingView[] | null): Map<string, BatchLinkReading> =>
    new Map([
      [
        'set',
        {
          callouts: new Map([
            ['set-p1', [callout('5/A-501', 300), callout('9/A-501', 500), callout('A-501', 700)]],
            ['set-p2', []],
          ]),
          ...(views ? { views: new Map([['set-p2', views]]) } : {}),
        },
      ],
    ])

  it('links a detail callout to its view with `from`, other callouts to the page, fitted', () => {
    const document = documentOf('set', ['A-101', 'A-501'])
    const rows = batchLinkReview([document], batchLinkTargets([document]), reading(sheetViews))
    expect(rows.map((row) => [row.text, row.action])).toEqual([
      [
        '5/A-501',
        {
          kind: 'page',
          pageId: 'set-p2',
          view: {
            kind: 'region',
            boxMm: { minX: 10, minY: 10, maxX: 100, maxY: 100 },
            from: { sheet: 'A-501', detail: '5', title: 'WALL SECTION' },
          },
        },
      ],
      ['9/A-501', { kind: 'page', pageId: 'set-p2' }],
      ['A-501', { kind: 'page', pageId: 'set-p2' }],
    ])
  })

  it('updates a link whose view moved on a re-run, keeps it when unchanged or views are not indexed', () => {
    const history = new PdfHistory(documentOf('set', ['A-101', 'A-501']))
    const targets = () => batchLinkTargets([history.document])
    const first = batchLinkReview([history.document], targets(), reading(sheetViews))
    runPdfCommand(history, batchLinkMutation(checked(first), 'run-1', identity()))

    const again = batchLinkReview([history.document], targets(), reading(sheetViews))
    expect(again.map((row) => row.state)).toEqual(['keep', 'keep', 'keep'])
    // Not indexed: the link keeps its region.
    const unread = batchLinkReview([history.document], targets(), reading(null))
    expect(unread.map((row) => row.state)).toEqual(['keep', 'keep', 'keep'])

    // A revised sheet: the view with detail 5 moved (found again by `from`, not by its id).
    const moved = [
      view('v1', '2', 'PLAN', [0, 0, 5, 5]),
      view('v2', '5', 'WALL SECTION', [400, 200, 600, 400]),
    ]
    const rows = batchLinkReview([history.document], targets(), reading(moved))
    expect(rows.map((row) => row.state)).toEqual(['update', 'keep', 'keep'])
    runPdfCommand(history, batchLinkMutation(checked(rows), 'run-2', identity()))
    const link = history.document.records.markups[0] as PdfLinkMarkup
    expect(link.geometry.action).toMatchObject({
      kind: 'page',
      view: { boxMm: { minX: 400, minY: 200, maxX: 600, maxY: 400 } },
    })
  })

  it('turns old page links of detail callouts into region updates once the views are indexed', () => {
    const history = new PdfHistory(documentOf('set', ['A-101', 'A-501']))
    const targets = () => batchLinkTargets([history.document])
    // A run before the target's views were indexed: every link opens the page.
    const first = batchLinkReview([history.document], targets(), reading(null))
    runPdfCommand(history, batchLinkMutation(checked(first), 'run-1', identity()))
    expect(
      history.document.records.markups.map((m) => (m as PdfLinkMarkup).geometry.action),
    ).toEqual([
      { kind: 'page', pageId: 'set-p2' },
      { kind: 'page', pageId: 'set-p2' },
      { kind: 'page', pageId: 'set-p2' },
    ])

    // The re-run with the views indexed: the detail callout's link now opens its view.
    const rows = batchLinkReview([history.document], targets(), reading(sheetViews))
    expect(rows.map((row) => row.state)).toEqual(['update', 'keep', 'keep'])
    runPdfCommand(history, batchLinkMutation(checked(rows), 'run-2', identity()))
    expect((history.document.records.markups[0] as PdfLinkMarkup).geometry.action).toMatchObject({
      kind: 'page',
      pageId: 'set-p2',
      view: { kind: 'region', from: { sheet: 'A-501', detail: '5' } },
    })
  })

  it('holds a detail callout back while its target’s views are still being read', () => {
    const document = documentOf('set', ['A-101', 'A-501'])
    // The run has read the views of page 1, not yet those of the target page.
    const partial = new Map([
      ['set', { ...reading(null).get('set')!, views: new Map([['set-p1', []]]) }],
    ])
    const rows = batchLinkReview([document], batchLinkTargets([document]), partial)
    expect(rows.map((row) => row.text)).toEqual(['A-501'])

    // A page link made earlier is kept as it is meanwhile, not removed.
    const history = new PdfHistory(document)
    const first = batchLinkReview(
      [history.document],
      batchLinkTargets([history.document]),
      reading(null),
    )
    runPdfCommand(history, batchLinkMutation(checked(first), 'run-1', identity()))
    const again = batchLinkReview([history.document], batchLinkTargets([history.document]), partial)
    expect(again.map((row) => row.state)).toEqual(['keep', 'keep', 'keep'])
  })

  it('styles new links with the run’s style and restyles updated ones only when asked', () => {
    const history = new PdfHistory(documentOf('set', ['A-101', 'A-501']))
    const targets = () => batchLinkTargets([history.document])
    const first = batchLinkReview([history.document], targets(), reading(sheetViews))
    const base = {
      strokeColor: '#ff0000',
      fillColor: null,
      opacity: 1,
      fillOpacity: 1,
      lineWidthMm: 0.35,
    }
    const fullLook = {
      appearance: 'outline' as const,
      hover: 'none' as const,
      style: { ...base, linePattern: 'solid' } as unknown as PdfLinkMarkup['style'],
    }
    runPdfCommand(
      history,
      batchLinkMutation(checked(first), 'run-1', identity(), { look: fullLook }),
    )
    const links = () => history.document.records.markups as PdfLinkMarkup[]
    expect(links().every((l) => l.geometry.appearance === 'outline')).toBe(true)
    expect(links()[0].style.strokeColor).toBe('#ff0000')

    const moved = [view('v2', '5', 'WALL SECTION', [400, 200, 600, 400])]
    const blue = {
      appearance: 'underline' as const,
      hover: 'outline' as const,
      style: { ...fullLook.style, strokeColor: '#0000ff' },
    }
    const update = () => checked(batchLinkReview([history.document], targets(), reading(moved)))
    runPdfCommand(history, batchLinkMutation(update(), 'run-2', identity(), { look: blue }))
    expect(links()[0].geometry.appearance).toBe('outline')
    history.undo()
    runPdfCommand(
      history,
      batchLinkMutation(update(), 'run-2', identity(), { look: blue, restyle: true }),
    )
    expect(links()[0].geometry.appearance).toBe('underline')
    expect(links()[0].style.strokeColor).toBe('#0000ff')
  })
})

describe('the link dialog and following regions', () => {
  const document = documentOf('doc', ['A-101', 'A-501'])
  const context = { document, currentView: null, targetPages: null }

  it('asks for a view when Pick view is the choice, and saves a picked view or a drawn region', () => {
    const draft = { ...initialLinkDraft(document, null, null), pageId: 'doc-p2', pickView: true }
    expect(linkActionOfDraft(draft, context)).toEqual({ error: LINK_VIEW_REQUIRED })
    const picked = draftWithView(
      draft,
      'doc-p2',
      view('v1', '5', 'WALL SECTION', [10, 10, 100, 100]),
      'A-501',
    )
    expect(linkActionOfDraft(picked, context)).toMatchObject({
      action: { kind: 'page', pageId: 'doc-p2', view: { from: { detail: '5' } } },
    })
    const drawn = draftWithDrawnRegion(draft, 'doc-p2', { minX: 1, minY: 2, maxX: 3, maxY: 4 })
    expect(linkActionOfDraft(drawn, context)).toEqual({
      action: {
        kind: 'page',
        pageId: 'doc-p2',
        view: { kind: 'region', boxMm: { minX: 1, minY: 2, maxX: 3, maxY: 4 } },
      },
    })
    // A region belongs to its page: another page opens whole.
    expect(linkActionOfDraft({ ...drawn, pageId: 'doc-p1' }, context)).toEqual({
      action: { kind: 'page', pageId: 'doc-p1' },
    })
    // Editing keeps the region.
    const action = (linkActionOfDraft(drawn, context) as { action: never }).action
    expect(linkActionOfDraft(initialLinkDraft(document, action, null), context)).toEqual({
      action,
    })
  })

  it('follows a region to its box on page and document targets', () => {
    const boxMm = { minX: 1, minY: 2, maxX: 3, maxY: 4 }
    expect(
      resolveLinkAction(
        document,
        { kind: 'page', pageId: 'doc-p2', view: { kind: 'region', boxMm } },
        { has: () => false },
      ),
    ).toEqual({ kind: 'page', documentId: 'doc', pageId: 'doc-p2', view: null, region: boxMm })
    expect(
      resolveLinkAction(
        document,
        {
          kind: 'document',
          documentId: 'other',
          fileName: 'other.pdf',
          pageIndex: 0,
          region: { kind: 'region', boxMm },
        },
        { has: () => true },
      ),
    ).toEqual({ kind: 'document', documentId: 'other', pageIndex: 0, region: boxMm })
  })
})
