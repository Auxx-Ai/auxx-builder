import { conditionSizes } from '../model/measurement-type'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registerAgentHost, registerAgentTools, runAgentTool } from '../../agent/core/registry'
import type { AgentResult } from '../../agent/core/types'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { markupHistory, testRectangle } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import type { PdfPageAddition } from '../session/page-files'
import { STARTER_TEMPLATES } from '../template/starters'
import { createPdfAgentHost } from './host'
import type { PdfAgentServices } from './services'
import { PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS } from './tools'
import { createPdfReadTools, PDF_READ_TOOL_GROUP } from './document-read-tools'
import { createPdfDocumentReader } from './document-reader'

/*
 * The PDF agent tools of agent-control-v2.md P3 to P5 against the fixture document (A4 page-1,
 * 100 mm square page-2) with fake services: one undo step per call, refusals, dryRun leaving the
 * document unchanged.
 */

let history: PdfHistory
let busy: string | null
let added: {
  additions: readonly PdfPageAddition[]
  index: number
  label: string
}[]
let exports: unknown[]
let assets: string[]
const cleanups: (() => void)[] = []
/** The background reader over an empty library: the read tools read the PDF on screen. */
const emptyLibraryReader = () =>
  createPdfDocumentReader({
    library: {
      entries: async () => [],
      readPdf: async () => null,
      bytes: async () => null,
    },
    openPdfs: () => null,
  })

/** A PNG header of `w` × `h` pixels (enough for the size reader), as base64. */
const pngBase64 = (w: number, h: number) => {
  const bytes = new Uint8Array(33)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  new DataView(bytes.buffer).setUint32(16, w)
  new DataView(bytes.buffer).setUint32(20, h)
  return Buffer.from(bytes).toString('base64')
}

const library: PdfDocument = (() => {
  const document = structuredClone(markupHistory().document)
  document.documentId = 'other'
  document.name = 'Other'
  document.pages[1].label = 'A-201'
  return document
})()

const services: PdfAgentServices = {
  async addPages(request) {
    added.push(request)
    // Stands in for the session: the pages appended as the new source's last pages.
    const ids = request.additions.map((_, i) => `new-${added.length}-${i}`)
    const result = runPdfCommand(
      history,
      (candidate) => {
        const first = candidate.source.pageCount
        candidate.source.pageCount += ids.length
        candidate.pages.splice(
          request.index,
          0,
          ...ids.map((id, i) => ({
            ...structuredClone(candidate.pages[0]),
            id,
            sourceIndex: first + i,
            label: `N${added.length}-${i}`,
          })),
        )
      },
      { label: request.label },
    )
    return result.status === 'committed'
      ? { ok: true, pageIds: ids }
      : {
          ok: false,
          reason: result.status === 'rejected' ? result.errors.join('; ') : 'refused',
        }
  },
  libraryPdfs: async () => [{ id: 'other', name: 'Other' }],
  libraryPdf: async (id) =>
    id === 'other'
      ? { document: library, bytes: new Uint8Array([1]) }
      : { refusal: 'PDF is not available.' },
  putAsset: async () => {
    assets.push('asset')
    return 'a'.repeat(64)
  },
  templates: async () => ({
    templates: [...STARTER_TEMPLATES],
    starterIds: new Set(STARTER_TEMPLATES.map((t) => t.documentId)),
  }),
  async saveTemplate(request) {
    return {
      ...STARTER_TEMPLATES[0],
      documentId: 'saved-1',
      name: request.name,
      sections: request.sections,
    }
  },
  async exportPdf(options) {
    exports.push(options)
    return {
      fileName: 'Sheet.pdf',
      path: '/Jobs/Sheet 2.pdf',
      pages: 2,
      byteLength: 10,
    }
  },
}

function setUp(document = markupHistory([testRectangle('rect-1')]).document) {
  history = new PdfHistory(document)
  busy = null
  added = []
  exports = []
  assets = []
  const host = createPdfAgentHost({
    document: () => history.document,
    history: () => history,
    busy: () => busy,
    activeTool: () => (busy ? 'pdf-line' : null),
    run: (mutate, options) => runPdfCommand(history, mutate, options),
    undo: () => !!history.undo(),
    redo: () => !!history.redo(),
    selection: () => [],
    select: () => {},
    activePageId: () => 'page-1',
    author: () => 'Agent Ann',
    pageText: async () => ({
      pageIndex: 0,
      runs: [
        {
          text: 'GARAGE DOOR',
          startMm: { x: 10, y: 10 },
          endMm: { x: 50, y: 10 },
          upMm: { x: 0, y: 5 },
          boxMm: { minX: 10, minY: 10, maxX: 50, maxY: 15 },
          endsLine: true,
        },
        {
          text: 'Door D-12',
          startMm: { x: 10, y: 20 },
          endMm: { x: 30, y: 20 },
          upMm: { x: 0, y: 5 },
          boxMm: { minX: 10, minY: 20, maxX: 30, maxY: 25 },
          endsLine: true,
        },
      ],
    }),
    renderPage: async () => ({ png: new Uint8Array(), width: 1, height: 1 }),
    services: () => services,
  })
  cleanups.push(registerAgentTools(PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS))
  cleanups.push(registerAgentTools(PDF_READ_TOOL_GROUP, createPdfReadTools(emptyLibraryReader())))
  cleanups.push(registerAgentHost(host))
}

beforeEach(() => setUp())
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

async function call<T = Record<string, unknown>>(name: string, input?: unknown): Promise<T> {
  const result = await runAgentTool(name, input)
  if (!result.ok) throw new Error(`${name} refused: ${result.reason}`)
  return result.value as T
}

const refusal = async (name: string, input?: unknown): Promise<string> => {
  const result: AgentResult = await runAgentTool(name, input)
  if (result.ok) throw new Error(`${name} was not refused`)
  return result.reason
}

/** Runs `name` as a dry run: it must succeed and leave the document as it was. */
async function dryRun(name: string, input: Record<string, unknown>) {
  const before = structuredClone(history.document)
  const undoLabel = history.undoLabel
  const value = await call<{ dryRun?: boolean }>(name, {
    ...input,
    dryRun: true,
  })
  expect(value.dryRun).toBe(true)
  expect(history.document).toEqual(before)
  expect(history.undoLabel).toBe(undoLabel)
  return value
}

describe('pages (P3)', () => {
  it('rotates pages by id or number in one undo step; dryRun changes nothing', async () => {
    await dryRun('rotate_pages', { pages: [1], by: 90 })
    await call('rotate_pages', { pages: [1, 'page-2'], by: -90 })
    expect(history.document.pages.map((page) => page.rotation)).toEqual([270, 270])
    expect(history.undoLabel).toBe('Agent: Rotate 2 pages')
    expect(await refusal('rotate_pages', { pages: [3], by: 90 })).toMatch(/no page 3/)
    history.undo()
    expect(history.document.pages.map((page) => page.rotation)).toEqual([0, 0])
  })

  it('moves and deletes pages, keeping one', async () => {
    expect(await call('move_pages', { pages: ['page-2'], before: 1 })).toEqual(
      expect.objectContaining({ order: ['page-2', 'page-1'] }),
    )
    await call('delete_pages', { pages: ['page-1'] })
    expect(history.document.records.markups).toHaveLength(0)
    expect(await refusal('delete_pages', { pages: [1] })).toMatch(/at least one page/)
  })

  it('swaps labels and numbers pages', async () => {
    await call('set_page_labels', {
      labels: [
        { page: 1, label: '2' },
        { page: 2, label: '1' },
      ],
    })
    expect(history.document.pages.map((page) => page.label)).toEqual(['2', '1'])
    await call('set_page_labels', { numbering: { prefix: 'A-', start: 101 } })
    expect(history.document.pages.map((page) => page.label)).toEqual(['A-101', 'A-102'])
    expect(
      await refusal('set_page_labels', {
        labels: [{ page: 1, label: 'A-102' }],
      }),
    ).toMatch(/already labeled/)
  })

  it('writes headers and footers with fields, changes them by name and removes them', async () => {
    await dryRun('set_headers_footers', {
      setups: [{ name: 'Stamp', slots: { headerLeft: 'x' } }],
    })
    const result = await call<{ setups: { slots: Record<string, string> }[] }>(
      'set_headers_footers',
      {
        setups: [
          {
            name: 'Review',
            slots: {
              headerCenter: 'NOT FOR CONSTRUCTION',
              footerRight: 'Page {page-number} of {page-count}',
            },
            font: { bold: true, color: '#FF0000', sizePt: 14 },
            pages: [2],
          },
        ],
      },
    )
    expect(result.setups[0].slots.footerRight).toBe('Page {page-number} of {page-count}')
    const [setup] = history.document.records.headerFooters
    expect(setup.slots.footerRight).toEqual([
      { kind: 'literal', text: 'Page ' },
      { kind: 'field', field: 'page-number' },
      { kind: 'literal', text: ' of ' },
      { kind: 'field', field: 'page-count' },
    ])
    expect(setup.font).toMatchObject({
      bold: true,
      color: '#ff0000',
      sizePt: 14,
    })
    expect(setup.pageIds).toEqual(['page-2'])
    await call('set_headers_footers', {
      setups: [
        {
          name: 'review',
          slots: { headerCenter: [{ field: 'date', date: 'iso' }] },
        },
      ],
    })
    expect(history.document.records.headerFooters[0].slots.headerCenter).toEqual([
      { kind: 'field', field: 'date', format: { date: 'iso' } },
    ])
    await call('set_headers_footers', { remove: ['Review'] })
    expect(history.document.records.headerFooters).toHaveLength(0)
  })

  it('places standard stamps and images, refusing what is not a picture', async () => {
    const stamp = await call<{ markup: { kind: string } }>('place_stamp', {
      pageId: 1,
      stamp: 'approved',
      at: { x: 200, y: 400 },
    })
    expect(stamp.markup.kind).toBe('stamp')
    expect(history.undoLabel).toBe('Agent: Place stamp')
    const image = await call<{ id: string }>('place_image', {
      pageId: 'page-1',
      data: pngBase64(960, 480),
      widthPt: 144,
    })
    const placed = history.document.records.markups.find((markup) => markup.id === image.id)!
    expect(placed.kind).toBe('image')
    expect((placed.geometry as { box: { widthMm: number } }).box.widthMm).toBeCloseTo(50.8)
    expect((placed.geometry as { box: { heightMm: number } }).box.heightMm).toBeCloseTo(25.4)
    expect(assets).toHaveLength(1)
    expect(await refusal('place_image', { pageId: 1, data: 'aGVsbG8gd29ybGQ=' })).toMatch(
      /Choose an image/,
    )
  })

  it('creates links to pages and addresses, refusing unsafe ones', async () => {
    await call('create_link', {
      pageId: 1,
      box: { x: 10, y: 10, width: 50, height: 20 },
      target: { kind: 'page', page: 2 },
    })
    const link = await call<{ id: string }>('create_link', {
      markupId: 'rect-1',
      target: { kind: 'url', url: 'auxx-lift.com' },
    })
    const saved = history.document.records.markups.find((markup) => markup.id === link.id)!
    expect(saved.geometry).toMatchObject({
      action: { kind: 'url', url: 'https://auxx-lift.com/' },
    })
    expect(
      await refusal('create_link', {
        markupId: 'rect-1',
        target: { kind: 'url', url: 'javascript:alert(1)' },
      }),
    ).toMatch(/web address/)
  })

  it('inserts blank pages and pages of a library PDF through the session; dryRun adds nothing', async () => {
    await dryRun('insert_pages', { from: { kind: 'blank', size: 'letter' } })
    expect(added).toHaveLength(0)
    const blank = await call<{ pageIds: string[] }>('insert_pages', {
      after: 1,
      from: {
        kind: 'blank',
        size: 'iso-a4',
        orientation: 'landscape',
        count: 2,
      },
    })
    expect(added[0]).toMatchObject({
      index: 1,
      label: 'Agent: Insert 2 pages',
    })
    expect(added[0].additions[0]).toEqual({
      kind: 'blank',
      widthMm: 297,
      heightMm: 210,
    })
    expect(blank.pageIds).toHaveLength(2)
    expect(history.undoLabel).toBe('Agent: Insert 2 pages')
    await call('insert_pages', {
      after: 0,
      from: { kind: 'pdf', documentId: 'other', pages: [2] },
    })
    expect(added[1]).toMatchObject({ index: 0 })
    expect(added[1].additions[0]).toMatchObject({
      kind: 'copy',
      sourceIndex: 1,
    })
    expect(
      await refusal('insert_pages', {
        from: { kind: 'pdf', documentId: 'other', pages: [9] },
      }),
    ).toMatch(/no page 9/)
    busy = 'Finish or cancel the current tool first.'
    expect(await refusal('insert_pages', { from: { kind: 'blank' } })).toMatch(/Finish or cancel/)
  })
})

describe('takeoff, zones and scales (P4)', () => {
  it('creates, edits, duplicates and deletes conditions in folders', async () => {
    const folder = await call<{ folderId: string }>('manage_takeoff_folders', {
      action: 'create',
      name: 'Walls',
    })
    const created = await call<{
      condition: { id: string; kind: string; folder: unknown }
    }>('create_condition', {
      kind: 'linear',
      name: 'Stud wall',
      folderId: folder.folderId,
      strokeColor: '#00AA00',
      heightMm: 2400,
      wastePercent: 10,
    })
    expect(created.condition).toMatchObject({
      kind: 'linear',
      folder: { id: folder.folderId, name: 'Walls' },
    })
    const id = created.condition.id
    const type = () => history.document.records.measurementTypes.find((item) => item.id === id)!
    expect(conditionSizes(type())).toMatchObject({
      heightMm: 2400,
      wastePercent: 10,
    })
    await dryRun('edit_condition', { id, name: 'Dry run' })
    await call('edit_condition', {
      id,
      name: 'Wall 2x4',
      slopeDeg: 30,
      heightMm: null,
    })
    expect(type().name).toBe('Wall 2x4')
    expect(conditionSizes(type()).heightMm).toBeUndefined()
    expect(type().quantities.slopeRad).toBeCloseTo(Math.PI / 6)
    // WE8: a condition holds no pricing; the key is refused as unknown.
    expect(
      await refusal('edit_condition', { id, pricing: { bookId: 'book-1', assemblyCode: 'A.WL' } }),
    ).toMatch(/pricing/)
    expect(await refusal('edit_condition', { id, pricing: null })).toMatch(/pricing/)
    expect(type()).not.toHaveProperty('pricing')
    const copy = await call<{ condition: { id: string; name: string } }>('duplicate_condition', {
      id,
      name: 'Wall 2x6',
    })
    expect(copy.condition.name).toBe('Wall 2x6')
    await call('manage_takeoff_folders', {
      action: 'move',
      items: [copy.condition.id],
      parentId: null,
    })
    await call('delete_condition', { id: copy.condition.id })
    expect(await refusal('create_condition', { kind: 'area', name: '' })).toBeTruthy()
    expect(await refusal('edit_condition', { id })).toMatch(/at least one/)
  })

  it('marks a family Extras and clears it; its conditions read extra (WE23)', async () => {
    type Folder = { id: string; family?: { extra?: true } }
    const decks = await call<{ folderId: string }>('manage_takeoff_folders', {
      action: 'create',
      name: 'Decks',
      family: { shadeBySize: '#336699' },
    })
    const extras = await call<{ folderId: string }>('manage_takeoff_folders', {
      action: 'create',
      name: 'Extras',
      parentId: decks.folderId,
    })
    expect(
      await refusal('manage_takeoff_folders', {
        action: 'family',
        folderId: extras.folderId,
        family: { pricing: { bookId: 'book-1', assemblyCode: 'A' } },
      }),
    ).toMatch(/pricing/)
    await call('manage_takeoff_folders', {
      action: 'family',
      folderId: extras.folderId,
      family: { extra: true },
    })
    const folder = () =>
      history.document.records.takeoffFolders.find((entry) => entry.id === extras.folderId)
    expect(folder()?.family).toEqual({ extra: true })
    const made = await call<{ condition: { id: string; family?: string; extra?: true } }>(
      'create_condition',
      { kind: 'area', name: 'Pour strip', family: extras.folderId },
    )
    expect(made.condition).toMatchObject({ family: 'Decks › Extras', extra: true })
    expect(made.condition).not.toHaveProperty('unsorted')
    const listed = await call<{ conditions: { id: string; extra?: true }[] }>('list_conditions')
    expect(listed.conditions.find((entry) => entry.id === made.condition.id)).toMatchObject({
      extra: true,
    })
    const setup = await call<{ folders: Folder[] }>('get_takeoff_setup', {})
    expect(setup.folders.find((entry) => entry.id === extras.folderId)?.family).toEqual({
      extra: true,
    })
    expect(setup.folders.find((entry) => entry.id === decks.folderId)).not.toHaveProperty(
      'notPriced',
    )
    // Cleared: false (or leaving it out) takes the mark off; the family keeps its other values.
    await call('manage_takeoff_folders', {
      action: 'family',
      folderId: extras.folderId,
      family: { extra: false, shadeBySize: '#aa3300' },
    })
    expect(folder()?.family?.extra).toBeUndefined()
    const after = await call<{ conditions: { id: string; extra?: true }[] }>('list_conditions')
    expect(after.conditions.find((entry) => entry.id === made.condition.id)).not.toHaveProperty(
      'extra',
    )
  })

  it('sets the summary and saves a view', async () => {
    await call('set_takeoff_summary', {
      breakdown: ['page', 'layer'],
      columns: ['condition', 'quantity1'],
    })
    expect(history.document.records.takeoffSummary.breakdown).toEqual([
      { kind: 'page' },
      { kind: 'layer' },
    ])
    const view = await call<{ viewId: string }>('save_takeoff_view', {
      name: 'By page',
    })
    expect(history.document.records.takeoffViews.map((item) => item.id)).toEqual([view.viewId])
  })

  it('sets the summary by custom columns and choice fields, by id or name', async () => {
    const document = markupHistory([testRectangle('rect-1')]).document
    document.records.markupsList.customColumns = [
      { id: 'band', name: 'Shoring band', kind: 'choice', choices: ['A', 'B'] },
      { id: 'cost', name: 'Cost', kind: 'number' },
    ]
    document.records.fields = [{ id: 'levels', name: 'Levels', kind: 'choice', order: 0 }]
    setUp(document)
    await call('set_takeoff_summary', {
      breakdown: [{ fieldId: 'levels' }, { column: 'shoring band' }],
      columns: ['condition', 'Cost', 'custom:band'],
      sort: { column: 'cost', direction: 'descending' },
    })
    const summary = history.document.records.takeoffSummary
    expect(summary.breakdown).toEqual([
      { kind: 'field', fieldId: 'levels' },
      { kind: 'column', columnId: 'band' },
    ])
    expect(summary.columns.map((column) => column.id)).toEqual([
      'condition',
      'custom:cost',
      'custom:band',
    ])
    expect(summary.sort).toEqual({
      columnId: 'custom:cost',
      direction: 'descending',
    })
    // `zoneSet` is an old name of `fieldId`.
    await call('set_takeoff_summary', { breakdown: [{ zoneSet: 'LEVELS' }] })
    expect(history.document.records.takeoffSummary.breakdown).toEqual([
      { kind: 'field', fieldId: 'levels' },
    ])
    expect(
      await refusal('set_takeoff_summary', {
        breakdown: [{ fieldId: 'Phases' }],
      }),
    ).toMatch(/no field "Phases"/)
    expect(await refusal('set_takeoff_summary', { columns: ['Markup'] })).toMatch(
      /no Summary column "Markup"/,
    )
    expect(
      await refusal('set_takeoff_summary', {
        sort: { column: 'nope', direction: 'ascending' },
      }),
    ).toMatch(/no Summary column/)
    expect(await refusal('set_takeoff_summary', { breakdown: [{ column: 'Cost' }] })).toMatch(
      /number column/,
    )
  })

  it('manages fields and zones', async () => {
    await call('manage_takeoff_fields', {
      action: 'add_field',
      name: 'Floors',
      kind: 'choice',
    })
    const zone = await call<{
      id: string
      zones: { fields: Record<string, unknown> }[]
    }>('edit_zones', {
      action: 'create_zone',
      pageId: 1,
      fields: { Floors: 'Level 1' },
      color: '#2f9e44',
      outline: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
      ],
    })
    expect(zone.zones).toHaveLength(1)
    expect(zone.zones[0].fields).toEqual({ Floors: 'Level 1' })
    // F12: a zone of choices is labelled by them, yet the name typed for it, its label and its id
    // still find it, and the answer gives its id.
    const named = await call<{ ids: string[] }>('edit_zones', {
      action: 'create_zone',
      pageId: 1,
      name: 'North wing',
      fields: { Floors: 'Level 2' },
      outline: [
        { x: 200, y: 0 },
        { x: 300, y: 0 },
        { x: 300, y: 100 },
      ],
    })
    for (const name of ['North wing', 'Level 2', named.ids[0]]) {
      const tinted = await call<{ ids: string[] }>('edit_zones', {
        action: 'set_tint',
        names: [name],
        fillOpacity: 0.4,
      })
      expect(tinted.ids).toEqual(named.ids)
    }
    await call('edit_zones', {
      action: 'rename_zone',
      ids: [zone.id],
      name: 'L1',
    })
    await call('edit_zones', {
      action: 'set_tint',
      ids: [zone.id],
      fillOpacity: 0.3,
    })
    expect(
      history.document.records.markups.find((markup) => markup.id === zone.id)?.style,
    ).toMatchObject({ fillOpacity: 0.3, opacity: 0.9 })
    expect(await refusal('manage_takeoff_fields', { action: 'edit_field' })).toMatch(
      /Give the field/,
    )
  })

  it('saves, sets and copies scales', async () => {
    await call('save_scale', { ratio: 48, name: 'Plans' })
    const saved = history.document.records.savedScales[0]
    expect(saved).toMatchObject({ ratio: 48, name: 'Plans' })
    expect(await refusal('save_scale', { ratio: 48 })).toMatch(/already saved/)
    await call('set_page_scales', {
      pages: [
        { page: 1, savedScaleId: saved.id },
        { page: 2, ratio: 100, units: 'metric' },
      ],
    })
    const ratios = () =>
      history.document.pages.map(
        (page) =>
          history.document.records.calibrations.find(
            (item) => item.pageId === page.id && !item.region,
          )?.ratio,
      )
    expect(ratios()).toEqual([48, 100])
    await call('copy_scale', { from: 1, toPages: [2] })
    expect(ratios()).toEqual([48, 48])
  })
})

describe('reading, templates and export (P4, P5)', () => {
  it('finds text, plain and by regular expression, with boxes in points', async () => {
    const plain = await call<{
      hits: { pageId: string; text: string; boxes: unknown[] }[]
    }>('find_text', { query: 'door' })
    expect(plain.hits.map((hit) => hit.text)).toEqual(['DOOR', 'Door', 'DOOR', 'Door'])
    expect(plain.hits[0]).toMatchObject({ pageId: 'page-1' })
    const regex = await call<{ hits: { text: string }[] }>('find_text', {
      query: 'D-\\d+',
      regex: true,
      pages: [1],
    })
    expect(regex.hits.map((hit) => hit.text)).toEqual(['D-12'])
    expect(await refusal('find_text', { query: '(', regex: true })).toMatch(/not valid/)
  })

  it('anchors a regular expression at each run (RY19)', async () => {
    const texts = async (query: string) =>
      (
        await call<{ hits: { text: string }[] }>('find_text', {
          pages: [1],
          query,
          regex: true,
        })
      ).hits.map((hit) => hit.text)
    // Runs "GARAGE DOOR" and "Door D-12": ^ and $ at each run, not only the page's ends.
    expect(await texts('^door')).toEqual(['Door'])
    expect(await texts('door$')).toEqual(['DOOR'])
    expect(await texts('^door d-\\d+$')).toEqual(['Door D-12'])
    // White space still matches across runs, as the plain search does.
    expect(await texts('door\\s+door')).toEqual(['DOOR Door'])
  })

  it('finds whole words only with wholeWord (IL-73)', async () => {
    const texts = async (input: Record<string, unknown>) =>
      (
        await call<{ hits: { text: string }[] }>('find_text', {
          pages: [1],
          ...input,
        })
      ).hits.map((hit) => hit.text)
    expect(await texts({ query: 'D-1' })).toEqual(['D-1'])
    expect(await texts({ query: 'D-1', wholeWord: true })).toEqual([])
    expect(await texts({ query: 'D-12', wholeWord: true })).toEqual(['D-12'])
    expect(await texts({ query: 'D-\\d', regex: true, wholeWord: true })).toEqual([])
    expect(await texts({ query: 'D-\\d+', regex: true, wholeWord: true })).toEqual(['D-12'])
  })

  it('gives markup details in points', async () => {
    const { markups } = await call<{ markups: Record<string, unknown>[] }>('get_markup_details', {
      ids: ['rect-1'],
    })
    expect(markups[0]).toMatchObject({
      kind: 'rectangle',
      geometry: { box: { widthPt: 113.39 } },
    })
  })

  it('exports through the services and refuses Auxx data when flattened', async () => {
    expect(await call('export_pdf', { mode: 'flattened', pages: [2] })).toMatchObject({
      exported: true,
      path: '/Jobs/Sheet 2.pdf',
    })
    expect(exports).toEqual([{ mode: 'flattened', pageIds: ['page-2'] }])
    expect(await refusal('export_pdf', { mode: 'flattened', includeAuxxData: true })).toMatch(
      /annotations only/,
    )
  })

  it('lists templates and applies one as one undo step', async () => {
    const { templates } = await call<{
      templates: { id: string; starter: boolean }[]
    }>('list_templates')
    expect(templates[0].starter).toBe(true)
    const conditionsBefore = history.document.records.measurementTypes.length
    await dryRun('apply_template', { templateId: templates[0].id })
    const applied = await call<{ summary: string }>('apply_template', {
      templateId: templates[0].id,
      sections: ['conditions'],
    })
    expect(applied.summary).toMatch(/^Applied /)
    expect(history.document.records.measurementTypes.length).toBeGreaterThan(conditionsBefore)
    expect(history.undoLabel).toMatch(/^Agent: Apply /)
    expect(await refusal('apply_template', { templateId: 'nope' })).toMatch(/no template/)
  })

  it('says when a merge keeps the PDF’s own Summary setup', async () => {
    await call('set_takeoff_summary', {
      breakdown: ['status'],
      columns: ['condition'],
    })
    const templateId = STARTER_TEMPLATES[0].documentId
    const kept = await call<{ summarySetup?: string }>('apply_template', {
      templateId,
      sections: ['takeoffSummary'],
    })
    expect(kept.summarySetup).toMatch(/^Skipped: .*"replace"/)
    expect(history.document.records.takeoffSummary.breakdown).toEqual([{ kind: 'status' }])
    const replaced = await call<{ summarySetup?: string }>('apply_template', {
      templateId,
      sections: ['takeoffSummary'],
      conflicts: 'replace',
    })
    expect(replaced.summarySetup).toBeUndefined()
    expect(history.document.records.takeoffSummary.columns.length).toBeGreaterThan(1)
  })
})
