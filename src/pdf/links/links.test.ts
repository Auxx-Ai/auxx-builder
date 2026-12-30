/**
 * Links (PDF-5 plan; P5-d): target resolution, the Back stack, the link commands, the dialog's
 * model, the Link tool, link grips and the selection bar of a link.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import { runPdfCommand } from '../commands/history'
import { markupHistory, T0, testMarkup, testRectangle } from '../commands/test-fixtures'
import { markupGripEdit, markupGrips } from '../edit/grips'
import { LINKS_LAYER_ID, type PdfLinkAction, type PdfLinkGeometry } from '../model/link'
import type { PdfMarkup } from '../model/markup'
import { linkLookOfFile } from '../import/links'
import { linkLookFieldStates } from '../inspector/link-fields'
import { pdfSelectionBarWrite, resolvePdfSelectionBar } from '../selection-bar/resolve'
import { applyLinkLookField, linkStyleBarLook, linkToolLookFields } from '../tools/link/look-fields'
import {
  FILL_OPACITY_FIELD,
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
} from '../tools/common'
import {
  LINK_SHAPE_FIELD,
  PDF_LINK_TOOL,
  type PdfLinkRequest,
  type PdfLinkToolState,
  withLinkRequests,
} from '../tools/link'
import { pageToStack, stackPages } from '../view/page-layout'
import { popLinkBack, pushLinkBack, type PdfLinkBackEntry } from './back-stack'
import {
  addLinkMutation,
  NOT_A_LINK_MESSAGE,
  newLinkMarkup,
  setLinkActionMutation,
} from './commands'
import {
  draftTargetPageId,
  initialLinkDraft,
  LINK_DOCUMENT_REQUIRED,
  LINK_URL_INVALID,
  linkActionOfDraft,
  storedPdfPages,
} from './dialog-model'
import {
  describeLinkAction,
  LINK_PAGE_MISSING_MESSAGE,
  LINK_URL_REFUSED_MESSAGE,
  linkFileName,
  linkTargetPage,
  linkViewAt,
  relocatedLinkAction,
  resolveLinkAction,
  safeLinkUrl,
} from './targets'

const BOX = { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 }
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
const library = (...ids: string[]) => ({ has: (id: string) => ids.includes(id) })
const PAGES = [
  { id: 'p1', label: '1' },
  { id: 'p2', label: 'A-101' },
  { id: 'p3', label: 'A-501' },
]

describe('link targets', () => {
  it('opens http, https and mailto only, a bare host as https', () => {
    expect(safeLinkUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(safeLinkUrl('http://example.com')).toBe('http://example.com/')
    expect(safeLinkUrl('mailto:a@b.com')).toBe('mailto:a@b.com')
    expect(safeLinkUrl('www.example.com')).toBe('https://www.example.com/')
    expect(safeLinkUrl('javascript:alert(1)')).toBeNull()
    expect(safeLinkUrl('file:///etc/passwd')).toBeNull()
    expect(safeLinkUrl('  ')).toBeNull()
  })

  it('finds a page by label, then loosely by label, then by index', () => {
    expect(linkTargetPage(PAGES, { pageLabel: 'A-501', pageIndex: 0 })).toBe('p3')
    expect(linkTargetPage(PAGES, { pageLabel: ' a-101 ' })).toBe('p2')
    expect(linkTargetPage(PAGES, { pageLabel: 'Z-9', pageIndex: 1 })).toBe('p2')
    expect(linkTargetPage(PAGES, { pageIndex: 7 })).toBeNull()
    expect(linkTargetPage(PAGES, {})).toBeNull()
  })

  it('resolves page, document and URL actions, and says what cannot be found', () => {
    const { document } = markupHistory()
    const view = { centerMm: { x: 10, y: 20 }, zoom: 2 }
    expect(
      resolveLinkAction(document, { kind: 'page', pageId: 'page-2', view }, library()),
    ).toEqual({ kind: 'page', documentId: 'doc-1', pageId: 'page-2', view })
    expect(resolveLinkAction(document, { kind: 'page', pageId: 'gone' }, library())).toEqual({
      kind: 'missing',
      message: LINK_PAGE_MISSING_MESSAGE,
      locate: false,
    })
    const other = { kind: 'document', documentId: 'doc-2', fileName: 'B.pdf', pageLabel: 'A-101' }
    expect(resolveLinkAction(document, other as PdfLinkAction, library('doc-2'))).toEqual({
      kind: 'document',
      documentId: 'doc-2',
      pageLabel: 'A-101',
    })
    expect(resolveLinkAction(document, other as PdfLinkAction, library())).toMatchObject({
      kind: 'missing',
      locate: true,
      message: 'B.pdf was not found in the library.',
    })
    const unresolved: PdfLinkAction = { kind: 'document', documentId: null, fileName: 'C.pdf' }
    expect(resolveLinkAction(document, unresolved, library('doc-2'))).toMatchObject({
      kind: 'missing',
      locate: true,
    })
    // A document target naming this document opens its page here.
    const self: PdfLinkAction = {
      kind: 'document',
      documentId: 'doc-1',
      fileName: 'Sheet.pdf',
      pageIndex: 1,
    }
    expect(resolveLinkAction(document, self, library())).toEqual({
      kind: 'page',
      documentId: 'doc-1',
      pageId: 'page-2',
      view: null,
    })
    expect(resolveLinkAction(document, { kind: 'url', url: 'ftp://x' }, library())).toEqual({
      kind: 'missing',
      message: LINK_URL_REFUSED_MESSAGE,
      locate: false,
    })
    expect(resolveLinkAction(document, { kind: 'url', url: 'https://a.b' }, library())).toEqual({
      kind: 'url',
      url: 'https://a.b/',
    })
  })

  it('relocates a document target to a library PDF, keeping its page', () => {
    const action = {
      kind: 'document',
      documentId: null,
      fileName: 'Old.pdf',
      relativePath: '../Old.pdf',
      pageLabel: 'A-101',
      pageIndex: 1,
    } as const
    expect(relocatedLinkAction(action, { id: 'doc-9', name: 'New set' })).toEqual({
      kind: 'document',
      documentId: 'doc-9',
      fileName: 'New set.pdf',
      pageLabel: 'A-101',
      pageIndex: 1,
    })
    expect(linkFileName('Plans.PDF')).toBe('Plans.PDF')
  })

  it('reads the view at the pane centre and describes actions', () => {
    const { document } = markupHistory()
    const stack = stackPages(document.pages, 0)
    const slot = stack.byId.get('page-1')!
    const pan = pageToStack(slot, { x: 30, y: 40 })
    const view = linkViewAt(stack, 'page-1', { zoom: 1.5, pan })!
    expect(view.zoom).toBe(1.5)
    expect(view.centerMm.x).toBeCloseTo(30, 6)
    expect(view.centerMm.y).toBeCloseTo(40, 6)
    expect(linkViewAt(stack, 'nope', { zoom: 1, pan })).toBeNull()
    expect(describeLinkAction(document, { kind: 'page', pageId: 'page-2', view })).toBe(
      'Go to page 2 at 150 %',
    )
    expect(
      describeLinkAction(document, {
        kind: 'document',
        documentId: 'd',
        fileName: 'B.pdf',
        pageLabel: 'A-501',
      }),
    ).toBe('Open B.pdf, page A-501')
  })
})

describe('the Back stack', () => {
  const place = (pageId: string, documentId = 'doc-1'): PdfLinkBackEntry => ({
    documentId,
    pageId,
    view: { centerMm: { x: 1, y: 2 }, zoom: 1 },
  })

  it('pushes places, keeps a repeated place once and drops the oldest past the limit', () => {
    let stack = pushLinkBack([], place('a'))
    stack = pushLinkBack(stack, place('a'))
    expect(stack).toHaveLength(1)
    stack = pushLinkBack(stack, place('b'))
    stack = pushLinkBack(stack, place('c'), 2)
    expect(stack.map((entry) => entry.pageId)).toEqual(['b', 'c'])
  })

  it('pops the last place, skipping places that no longer exist', () => {
    const stack = [place('a'), place('b', 'doc-gone'), place('c', 'doc-gone')]
    const popped = popLinkBack(stack, (entry) => entry.documentId !== 'doc-gone')!
    expect(popped.entry.pageId).toBe('a')
    expect(popped.rest).toEqual([])
    expect(popLinkBack([])).toBeNull()
    expect(popLinkBack(stack)?.entry.pageId).toBe('c')
  })
})

describe('link commands', () => {
  const identity = { id: 'new-link', author: 'Ann', now: T0 }

  it('adds a link on the Links layer, seeded in the same undo step', () => {
    const history = markupHistory()
    const before = history.document.layers.length
    const made = newLinkMarkup(
      'page-1',
      { shape: 'rectangle', box: BOX },
      { kind: 'url', url: 'https://a.b/' },
      identity,
    )
    expect(runPdfCommand(history, addLinkMutation(made)).status).toBe('committed')
    const added = history.document.records.markups.find((m) => m.id === 'new-link')!
    expect(added).toMatchObject({ kind: 'link', layerId: LINKS_LAYER_ID, subject: 'Link' })
    expect(history.document.layers.map((layer) => layer.id)).toContain(LINKS_LAYER_ID)
    // A second link reuses the layer.
    const second = newLinkMarkup(
      'page-1',
      { shape: 'ellipse', box: BOX },
      { kind: 'page', pageId: 'page-2' },
      { ...identity, id: 'second' },
    )
    runPdfCommand(history, addLinkMutation(second))
    expect(history.document.layers).toHaveLength(before + 1)
    history.undo()
    history.undo()
    expect(history.document.layers).toHaveLength(before)
    expect(history.document.records.markups).toHaveLength(0)
    expect(history.canUndo).toBe(false)
  })

  it('edits a link’s action in one step, dropping its Batch Link tag', () => {
    const tagged = {
      ...link({ kind: 'page', pageId: 'page-2' }),
      generated: { batchLinkRunId: 'r', matchedText: 'A-101' },
    } as PdfMarkup
    const history = markupHistory([tagged])
    const url: PdfLinkAction = { kind: 'url', url: 'https://a.b/' }
    expect(runPdfCommand(history, setLinkActionMutation('l1', url)).status).toBe('committed')
    const edited = history.document.records.markups[0]
    if (edited.kind !== 'link') throw new Error('not a link')
    expect(edited.geometry.action).toEqual(url)
    expect(edited.geometry).toMatchObject({ shape: 'rectangle', box: BOX })
    expect(edited.generated).toBeUndefined()
    history.undo()
    expect(history.document.records.markups[0]).toMatchObject({
      generated: { batchLinkRunId: 'r' },
    })
  })

  it('refuses another kind and a locked link', () => {
    const history = markupHistory([
      testRectangle('r'),
      { ...link({ kind: 'url', url: 'https://a.b/' }), locked: true },
    ])
    const url: PdfLinkAction = { kind: 'url', url: 'https://c.d/' }
    const notLink = runPdfCommand(history, setLinkActionMutation('r', url))
    expect(notLink).toMatchObject({ status: 'rejected', errors: [NOT_A_LINK_MESSAGE] })
    expect(runPdfCommand(history, setLinkActionMutation('l1', url)).status).toBe('rejected')
  })
})

describe('the link dialog model', () => {
  const { document } = markupHistory()
  const current = { pageId: 'page-2', view: { centerMm: { x: 5, y: 6 }, zoom: 3 } }

  it('starts a new link on the current page and makes page actions', () => {
    const draft = initialLinkDraft(document, null, current)
    expect(draft).toMatchObject({ kind: 'page', pageId: 'page-2', useCurrentView: false })
    const context = { document, currentView: current, targetPages: null }
    expect(linkActionOfDraft(draft, context)).toEqual({
      action: { kind: 'page', pageId: 'page-2' },
    })
    expect(
      linkActionOfDraft({ ...draft, pageId: 'page-1', useCurrentView: true }, context),
    ).toEqual({ action: { kind: 'page', pageId: 'page-2', view: current.view } })
  })

  it('keeps an edited link’s view only on its own page', () => {
    const view = { centerMm: { x: 1, y: 1 }, zoom: 2 }
    const draft = initialLinkDraft(document, { kind: 'page', pageId: 'page-1', view }, null)
    const context = { document, currentView: null, targetPages: null }
    expect(linkActionOfDraft(draft, context)).toEqual({
      action: { kind: 'page', pageId: 'page-1', view },
    })
    expect(linkActionOfDraft({ ...draft, pageId: 'page-2' }, context)).toEqual({
      action: { kind: 'page', pageId: 'page-2' },
    })
  })

  it('makes document actions by label and index, keeping them when the pages cannot be read', () => {
    const draft = {
      ...initialLinkDraft(document, null, null),
      kind: 'document' as const,
      documentId: 'doc-2',
      fileName: 'Set B',
      targetPageId: 'p3',
    }
    expect(linkActionOfDraft(draft, { document, currentView: null, targetPages: PAGES })).toEqual({
      action: {
        kind: 'document',
        documentId: 'doc-2',
        fileName: 'Set B.pdf',
        pageLabel: 'A-501',
        pageIndex: 2,
      },
    })
    const edited = initialLinkDraft(
      document,
      {
        kind: 'document',
        documentId: 'doc-2',
        fileName: 'B.pdf',
        pageLabel: 'A-101',
        pageIndex: 1,
      },
      null,
    )
    expect(linkActionOfDraft(edited, { document, currentView: null, targetPages: null })).toEqual({
      action: {
        kind: 'document',
        documentId: 'doc-2',
        fileName: 'B.pdf',
        pageLabel: 'A-101',
        pageIndex: 1,
      },
    })
    expect(draftTargetPageId(edited, PAGES)).toBe('p2')
    expect(
      linkActionOfDraft(
        { ...draft, documentId: null },
        { document, currentView: null, targetPages: null },
      ),
    ).toEqual({ error: LINK_DOCUMENT_REQUIRED })
  })

  it('refuses an address that is not http, https or mailto', () => {
    const draft = {
      ...initialLinkDraft(document, null, null),
      kind: 'url' as const,
      url: 'javascript:x',
    }
    expect(linkActionOfDraft(draft, { document, currentView: null, targetPages: null })).toEqual({
      error: LINK_URL_INVALID,
    })
  })

  it('reads the pages of a stored PDF leniently', () => {
    expect(
      storedPdfPages({ pages: [{ id: 'a', label: 'A-1' }, { id: 'b' }, { label: 'x' }] }),
    ).toEqual([
      { id: 'a', label: 'A-1' },
      { id: 'b', label: '2' },
    ])
    expect(storedPdfPages(null)).toEqual([])
  })
})

describe('the Link tool', () => {
  const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
  function setup() {
    const { document } = markupHistory()
    const context: PdfToolContext = {
      document,
      stack: stackPages(document.pages, 0),
      hiddenLayerIds: new Set(),
      styles: memoryMarkupStyleDefaults(),
    }
    const at = (p: Point2) => ({
      stack: pageToStack(context.stack.byId.get('page-1')!, p),
      mmPerPixel: 0.1,
      snap: FREE,
    })
    return { context, at }
  }
  function run(events: PdfToolEvent[], context: PdfToolContext) {
    const requests: PdfLinkRequest[] = []
    const tool = withLinkRequests(PDF_LINK_TOOL, (request) => requests.push(request))
    let state = tool.begin(context) as PdfLinkToolState
    const commits: unknown[] = []
    for (const event of events) {
      const step = tool.reduce(state, event, context)
      if (step.commit) commits.push(...step.commit)
      state = step.state
    }
    return { state, requests, commits }
  }

  it('hands a drawn rectangle to the app as a request, commits nothing and stays armed', () => {
    const { context, at } = setup()
    const { requests, commits, state } = run(
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 50, y: 30 }) },
      ],
      context,
    )
    expect(commits).toEqual([])
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({
      kind: 'link',
      pageId: 'page-1',
      hotspot: { shape: 'rectangle' },
    })
    const hotspot = requests[0].hotspot
    if (hotspot.shape === 'polygon') throw new Error('not a box')
    expect(hotspot.box.widthMm).toBeCloseTo(40, 6)
    expect(hotspot.box.heightMm).toBeCloseTo(20, 6)
    expect(state.shape).toBe('rectangle')
  })

  it('steps back and forward over a polygon’s corners (pdf-drawing-step-back.md, B8)', () => {
    const { context, at } = setup()
    const tool = PDF_LINK_TOOL
    const shape: PdfToolEvent = {
      type: 'typed',
      input: { field: LINK_SHAPE_FIELD, value: 'polygon' },
    }
    const click = (p: Point2): PdfToolEvent => ({ type: 'click', pointer: at(p) })
    const corners = [click({ x: 10, y: 10 }), click({ x: 40, y: 10 }), click({ x: 40, y: 40 })]
    expect(tool.steps?.(run([shape], context).state)).toEqual({ back: false, forward: false })
    const back = run([shape, ...corners, { type: 'step-back' }], context)
    expect(back.requests).toEqual([])
    expect(tool.steps?.(back.state)).toEqual({ back: true, forward: true })
    expect(tool.statusRow?.(back.state, context, null).prompt).toMatch(
      /Backspace removes the last point\.$/,
    )
    // Two corners do not close a link; the third comes back and Enter closes it.
    const short = run([shape, ...corners, { type: 'step-back' }, { type: 'enter' }], context)
    expect(short.requests).toEqual([])
    const again = run(
      [shape, ...corners, { type: 'step-back' }, { type: 'step-forward' }, { type: 'enter' }],
      context,
    )
    expect(again.requests[0]?.hotspot).toEqual({
      shape: 'polygon',
      points: [
        { x: 10, y: 10 },
        { x: 40, y: 10 },
        { x: 40, y: 40 },
      ],
    })
    // A new corner forgets the removed one.
    const other = run(
      [
        shape,
        ...corners,
        { type: 'step-back' },
        click({ x: 20, y: 40 }),
        { type: 'step-forward' },
        { type: 'enter' },
      ],
      context,
    )
    expect(other.requests[0]?.hotspot).toMatchObject({
      points: [
        { x: 10, y: 10 },
        { x: 40, y: 10 },
        { x: 20, y: 40 },
      ],
    })
    // The first corner frees the page and the tool stays armed.
    const empty = run([shape, corners[0], { type: 'step-back' }], context)
    expect(tool.busy(empty.state)).toBe(false)
    expect(empty.state.inner.pageId).toBeNull()
    expect(tool.steps?.(empty.state)).toEqual({ back: false, forward: true })
  })

  it('gives up a rectangle’s first corner on a step back', () => {
    const { context, at } = setup()
    const tool = PDF_LINK_TOOL
    const corner = run([{ type: 'click', pointer: at({ x: 10, y: 10 }) }], context)
    expect(tool.steps?.(corner.state)).toEqual({ back: true, forward: false })
    const freed = run(
      [{ type: 'click', pointer: at({ x: 10, y: 10 }) }, { type: 'step-back' }],
      context,
    )
    expect(tool.busy(freed.state)).toBe(false)
    expect(tool.steps?.(freed.state)).toEqual({ back: false, forward: false })
    // The next two clicks draw the link from a new first corner.
    const drawn = run(
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'step-back' },
        { type: 'click', pointer: at({ x: 20, y: 20 }) },
        { type: 'click', pointer: at({ x: 50, y: 30 }) },
      ],
      context,
    )
    const hotspot = drawn.requests[0]?.hotspot
    if (!hotspot || hotspot.shape === 'polygon') throw new Error('not a box')
    expect(hotspot.box.widthMm).toBeCloseTo(30, 6)
  })

  it('draws an ellipse or a polygon from the Shape field', () => {
    const { context, at } = setup()
    const ellipse = run(
      [
        { type: 'typed', input: { field: LINK_SHAPE_FIELD, value: 'ellipse' } },
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 30, y: 20 }) },
      ],
      context,
    )
    expect(ellipse.requests[0]?.hotspot.shape).toBe('ellipse')
    const polygon = run(
      [
        { type: 'typed', input: { field: LINK_SHAPE_FIELD, value: 'polygon' } },
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 40, y: 10 }) },
        { type: 'click', pointer: at({ x: 40, y: 40 }) },
        { type: 'enter' },
      ],
      context,
    )
    const hotspot = polygon.requests[0]?.hotspot
    expect(hotspot?.shape).toBe('polygon')
    if (hotspot?.shape === 'polygon') expect(hotspot.points).toHaveLength(3)
  })
})

describe('link grips and selection bar', () => {
  const GRIP_POINTER = { mmPerPixel: 0.1 }

  it('gives a box link box grips and a polygon link vertex grips', () => {
    const box = link({ kind: 'url', url: 'https://a.b/' })
    expect(markupGrips(box, 0.1).map((grip) => grip.key)).toContain('corner-0')
    const moved = markupGripEdit(box, 'move', { x: 70, y: 60 }, GRIP_POINTER)
    expect(moved).toMatchObject({
      shape: 'rectangle',
      box: { center: { x: 70, y: 60 } },
      action: { kind: 'url' },
    })
    const polygon = link({ kind: 'url', url: 'https://a.b/' }, 'l2', {
      shape: 'polygon',
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
    } as Partial<PdfLinkGeometry>)
    expect(markupGrips(polygon, 0.1).map((grip) => grip.key)).toEqual([
      'vertex-0',
      'vertex-1',
      'vertex-2',
    ])
    expect(markupGripEdit(polygon, 'vertex-1', { x: 20, y: 0 }, GRIP_POINTER)).toMatchObject({
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 10, y: 10 },
      ],
    })
  })

  it('offers Edit link, Match properties, the Shape, the look and the action summary', () => {
    const history = markupHistory([link({ kind: 'url', url: 'https://a.b/' }), testRectangle('r')])
    const bar = resolvePdfSelectionBar(history.document, ['l1'])
    expect(bar).toMatchObject({
      title: 'Link',
      prompt: 'Open https://a.b/',
      commands: ['edit-link', 'match-properties', 'arrange'],
    })
    // The Shape, then the look (LK11): Appearance and Hover of a Hidden link.
    expect(bar?.fields.map((field) => ('field' in field ? field.field : ''))).toEqual([
      LINK_SHAPE_FIELD,
      'link.appearance',
      'link.hover',
    ])
    // Links alone take the bar's style writes (LK11).
    expect(pdfSelectionBarWrite(history.document, ['l1'], 'style.opacityPct', 50)).not.toBeNull()
    // With another markup, the bar's style writes leave the link alone.
    const write = pdfSelectionBarWrite(history.document, ['l1', 'r'], 'style.opacityPct', 50)!
    runPdfCommand(history, write)
    const [savedLink, rectangle] = history.document.records.markups
    expect(savedLink.style.opacity).toBe(0.15)
    expect(rectangle.style.opacity).toBe(0.5)
  })

  it('reads each link’s opacity from what it draws; Opacity is Mixed over the two', () => {
    const link = (id: string, appearance: 'outline' | 'highlight'): PdfMarkup => {
      const markup = testRectangle(id)
      return {
        ...markup,
        kind: 'link',
        geometry: { appearance, hover: 'outline' },
        style: { ...markup.style, opacity: 0.8, fillOpacity: 0.3 },
      } as unknown as PdfMarkup
    }
    // Each color's own slider: the tool's look from 1 %, a selection's write from 0 %.
    const look = {
      appearance: 'highlight',
      hover: 'outline',
      style: testRectangle('s').style,
    } as const
    expect(linkToolLookFields(look)).toContainEqual(
      expect.objectContaining({
        opacity: expect.objectContaining({ field: FILL_OPACITY_FIELD, min: 1 }),
      }),
    )
    expect(applyLinkLookField(look, FILL_OPACITY_FIELD, 25)?.style).toEqual({
      ...look.style,
      fillOpacity: 0.25,
    })
    expect(linkLookFieldStates([link('a', 'outline')])!.opacity.value).toBe(0.8)
    expect(linkLookFieldStates([link('a', 'highlight')])!.fillOpacity.value).toBe(0.3)
    expect(
      linkStyleBarLook({
        appearance: 'highlight',
        hover: 'outline',
        style: link('a', 'highlight').style,
      }).opacityPct.value,
    ).toBe(30)
    expect(
      linkLookOfFile({ interiorColor: '#ffff00', fillOpacity: 0.3, serialized: {} } as never).style,
    ).toMatchObject({ fillOpacity: 0.3, opacity: 1 })
  })
})
