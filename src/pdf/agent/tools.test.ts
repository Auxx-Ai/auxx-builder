import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { registerAgentHost, registerAgentTools, runAgentTool } from '../../agent/core/registry'
import type { AgentResult } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { markupHistory, testRectangle } from '../commands/test-fixtures'
import { clonePdfDocument } from '../model/document'
import { defaultMeasurementTypeId } from '../model/measurement-type'
import { createPdfAgentHost, PDF_AGENT_BUSY_REASON, type PdfAgentPageRequest } from './host'
import { PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS } from './tools'
import { withNotes } from './define'
import { createPdfReadTools, PDF_READ_TOOL_GROUP } from './document-read-tools'
import { createPdfDocumentReader } from './document-reader'

/*
 * The PDF agent tools against a fixture document (A4 page-1, 100 mm square page-2) through
 * `runAgentTool`, as every transport calls them: page points, real millimetres, one undo step per
 * call, refusals, and `apply_batch` committing all or nothing.
 */

let history: PdfHistory
let busy: string | null
let selection: readonly string[]
let renders: PdfAgentPageRequest[]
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

function setUp(document = markupHistory().document) {
  history = new PdfHistory(document)
  busy = null
  selection = []
  renders = []
  const host = createPdfAgentHost({
    document: () => history.document,
    history: () => history,
    busy: () => busy,
    activeTool: () => (busy ? 'pdf-line' : null),
    run: (mutate, options) => runPdfCommand(history, mutate, options),
    undo: () => !!history.undo(),
    redo: () => !!history.redo(),
    selection: () => selection,
    select: (ids) => {
      selection = ids
    },
    activePageId: () => 'page-1',
    author: () => 'Agent Ann',
    pageText: async () => ({
      pageIndex: 0,
      runs: [
        {
          text: 'GARAGE',
          startMm: { x: 10, y: 10 },
          endMm: { x: 40, y: 10 },
          upMm: { x: 0, y: 5 },
          boxMm: { minX: 10, minY: 10, maxX: 40, maxY: 15 },
          endsLine: true,
        },
        {
          text: 'PLAN',
          startMm: { x: 10, y: 20 },
          endMm: { x: 30, y: 20 },
          upMm: { x: 0, y: 5 },
          boxMm: { minX: 10, minY: 20, maxX: 30, maxY: 25 },
          endsLine: false,
        },
      ],
    }),
    renderPage: async (_pageId, request) => {
      renders.push(request)
      return {
        png: new Uint8Array([137, 80, 78, 71]),
        width: request.width,
        height: request.width,
      }
    },
  })
  cleanups.push(registerAgentTools(PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS))
  cleanups.push(registerAgentTools(PDF_READ_TOOL_GROUP, createPdfReadTools(emptyLibraryReader())))
  cleanups.push(registerAgentHost(host))
}

beforeEach(() => setUp())
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

/** Calls `name` and returns its value, failing the test on a refusal. */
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

describe('PDF agent read tools', () => {
  it('gives the context and the pages in PDF points', async () => {
    const context = await call('get_context')
    expect(context).toMatchObject({
      documentKind: 'pdf',
      documentId: 'doc-1',
      pageCount: 2,
      activePageId: 'page-1',
      author: 'Agent Ann',
      markupCount: 0,
    })
    const { pageSize, pages } = await call<{
      pageSize: unknown
      pages: Record<string, unknown>[]
    }>('list_pages')
    // The size most pages share once; a page gives its own only where it differs.
    expect(pageSize).toEqual({ widthPt: 595.28, heightPt: 841.89 })
    expect(pages[0]).toEqual({
      id: 'page-1',
      number: 1,
      label: '1',
      markupCount: 0,
      scale: null,
    })
  })

  it('reads the page text, lines joined, runs in points', async () => {
    const text = await call('get_page_text', { includeRuns: true })
    expect(text).toMatchObject({
      pageId: 'page-1',
      text: 'GARAGE\nPLAN',
      runCount: 2,
    })
    expect((text.runs as { box: unknown }[])[0].box).toEqual({
      x: 28.35,
      y: 28.35,
      width: 85.04,
      height: 14.17,
    })
    expect(await refusal('get_page_text', { page: 'nope' })).toMatch(/no page or sheet "nope"/)
  })

  it('renders a page as base64 PNG', async () => {
    expect(await call('render_page', { width: 300 })).toMatchObject({
      mimeType: 'image/png',
      data: 'iVBORw==',
      width: 300,
      pageId: 'page-1',
      markups: true,
    })
    expect(renders.at(-1)).toEqual({ width: 300, markups: true })
    // A region in points reaches the host in page millimetres.
    await call('render_page', {
      markups: false,
      region: { min: { x: 72, y: 144 }, max: { x: 0, y: 0 } },
    })
    const request = renders.at(-1)!
    expect(request.markups).toBe(false)
    expect(request.regionMm?.minX).toBeCloseTo(0)
    expect(request.regionMm?.maxX).toBeCloseTo(25.4)
    expect(request.regionMm?.maxY).toBeCloseTo(50.8)
    expect(
      await refusal('render_page', {
        region: { min: { x: 5, y: 5 }, max: { x: 5, y: 50 } },
      }),
    ).toMatch(/no area/)
  })
})

describe('PDF agent edit tools', () => {
  it('a view-only PDF (a cloud viewer) refuses the edit tools with a clear reason; reads still work', async () => {
    history.setViewOnly('Your role is Viewer.')
    const reason = await refusal('create_markup', {
      pageId: 'page-1',
      kind: 'rectangle',
      box: { x: 72, y: 72, width: 144, height: 72 },
    })
    expect(reason).toMatch(/view only/)
    expect(reason).toContain('Your role is Viewer.')
    expect(await refusal('undo')).toMatch(/view only/)
    expect(history.document.records.markups).toHaveLength(0)
    expect(await call('get_context')).toMatchObject({ documentKind: 'pdf' })
    history.setViewOnly(null)
    await call('create_markup', {
      pageId: 'page-1',
      kind: 'rectangle',
      box: { x: 72, y: 72, width: 144, height: 72 },
    })
    expect(history.document.records.markups).toHaveLength(1)
  })

  it('creates and sets markups with a markup type by name (pdf-markup-types.md)', async () => {
    runPdfCommand(history, (candidate) => {
      candidate.records.markupTypes = [
        {
          id: 'wet',
          kind: 'rectangle',
          name: 'Wet area',
          style: { strokeColor: '#0000ff' },
        },
      ]
    })
    expect(
      await refusal('create_markup', {
        pageId: 'page-1',
        kind: 'rectangle',
        box: { x: 72, y: 72, width: 144, height: 72 },
        type: 'Dry',
      }),
    ).toMatch(/no rectangle markup type "Dry" \(there are Wet area\)/)
    const { id } = await call<{ id: string; markup: Record<string, unknown> }>('create_markup', {
      pageId: 'page-1',
      kind: 'rectangle',
      box: { x: 72, y: 72, width: 144, height: 72 },
      type: 'wet area',
      opacity: 0.5,
      fillOpacity: 0.3,
    })
    const saved = history.document.records.markups.find((markup) => markup.id === id)!
    expect(saved).toMatchObject({
      markupTypeId: 'wet',
      ownStyle: ['opacity', 'fillOpacity'],
      subject: 'Wet area',
    })
    expect(saved.style).toMatchObject({
      strokeColor: '#0000ff',
      opacity: 0.5,
      fillOpacity: 0.3,
    })
    await call('set_markup_properties', { ids: [id], type: null })
    expect(history.document.records.markups[0].markupTypeId).toBeUndefined()
    await call('set_markup_properties', {
      ids: [id],
      type: 'Wet area',
      strokeColor: '#00ff00',
    })
    expect(history.document.records.markups[0]).toMatchObject({
      markupTypeId: 'wet',
      ownStyle: ['strokeColor'],
      style: { strokeColor: '#00ff00' },
    })
  })

  it('creates a markup as one undo step named Agent', async () => {
    const result = await call<{ id: string; markup: Record<string, unknown> }>('create_markup', {
      pageId: 'page-1',
      kind: 'rectangle',
      box: { x: 72, y: 72, width: 144, height: 72 },
      strokeColor: '#0055FF',
      lineWidth: 2,
    })
    expect(result.markup).toMatchObject({
      kind: 'rectangle',
      author: 'Agent Ann',
      bounds: { x: 72, y: 72, width: 144, height: 72 },
    })
    const saved = history.document.records.markups[0]
    expect(saved.style.strokeColor).toBe('#0055ff')
    expect(saved.style.lineWidthMm).toBeCloseTo(2 * (25.4 / 72), 2)
    expect(history.undoLabel).toBe('Agent: Create rectangle')
    expect(await call('undo')).toEqual({ undone: 'Agent: Create rectangle' })
    expect(history.document.records.markups).toHaveLength(0)
    expect(await call('redo')).toEqual({ redone: 'Agent: Create rectangle' })
    expect(history.document.records.markups).toHaveLength(1)
  })

  it('creates text boxes and notes, refuses blank text and unknown layers', async () => {
    await call('create_markup', {
      pageId: 'page-1',
      kind: 'text-box',
      box: { x: 100, y: 500, width: 200, height: 40 },
      text: 'Check the header',
      fontSize: 14,
    })
    await call('create_markup', {
      pageId: 'page-1',
      kind: 'note',
      at: { x: 50, y: 800 },
      text: 'Hi',
    })
    expect(history.document.records.markups.map((markup) => markup.kind)).toEqual([
      'text-box',
      'note',
    ])
    expect(
      await refusal('create_markup', {
        pageId: 'page-1',
        kind: 'note',
        at: { x: 1, y: 1 },
      }),
    ).toMatch(/needs text/)
    const before = history.document.revisionId
    expect(
      await refusal('create_markup', {
        pageId: 'page-2',
        kind: 'line',
        layerId: 'nope',
        points: [
          { x: 0, y: 0 },
          { x: 20, y: 0 },
        ],
      }),
    ).toMatch(/layer/)
    expect(history.document.revisionId).toBe(before)
  })

  it('sets properties, refusing locked markups until unlocked', async () => {
    const document = markupHistory([testRectangle('r1')]).document
    document.records.markups[0].locked = true
    setUp(document)
    expect(
      await refusal('set_markup_properties', {
        ids: ['r1'],
        strokeColor: '#00ff00',
      }),
    ).toMatch(/locked/)
    await call('set_markup_properties', {
      ids: ['r1'],
      locked: false,
      fillColor: '#00ff00',
    })
    const markup = history.document.records.markups[0]
    expect(markup).toMatchObject({
      locked: false,
      style: { fillColor: '#00ff00' },
    })
    await call('delete_markups', { ids: ['r1'] })
    expect(history.document.records.markups).toHaveLength(0)
  })

  it('answers every edit in one envelope (C7): ids per kind, notes, owner, undo scope', async () => {
    setUp(markupHistory([testRectangle('r1'), testRectangle('r2')]).document)
    const dry = await call<Record<string, unknown>>('delete_markups', {
      ids: ['r1'],
      dryRun: true,
    })
    expect(dry).toMatchObject({
      changed: true,
      dryRun: true,
      created: {},
      updated: {},
      deleted: { rectangle: ['r1'] },
      notes: [],
      owner: { where: 'pdf', setId: null },
      undoScope: null,
    })
    const done = await call<Record<string, unknown>>('delete_markups', {
      ids: ['r1'],
    })
    expect(done).toMatchObject({
      changed: true,
      dryRun: false,
      deleted: { rectangle: ['r1'] },
      deletedIds: ['r1'],
      changes: { deleted: { rectangle: 1 } },
      undoScope: { scope: 'document', undo: 'undo' },
    })
    expect((done.undoScope as { step: string }).step).toMatch(/^Agent: /)
  })

  it('calibrates a page from two points and values measurements in real millimetres', async () => {
    // 72 pt = 1 inch on paper is 4 ft real: 1/4″ = 1′-0″ (ratio 48).
    const scale = await call<{
      pages: { scale: { ratio: number; name: string } }[]
    }>('set_page_scales', {
      pageIds: ['page-1'],
      a: { x: 100, y: 100 },
      b: { x: 172, y: 100 },
      realLength: 4,
      unit: 'ft',
    })
    expect(scale.pages[0].scale.ratio).toBeCloseTo(48, 3)
    expect(scale.pages[0].scale.name).toBe('1/4″ = 1′-0″')
    const length = await call<{ id: string; measurement: { value: string } }>(
      'create_measurement',
      {
        pageId: 'page-1',
        kind: 'measure-length',
        points: [
          { x: 100, y: 200 },
          { x: 244, y: 200 },
        ],
      },
    )
    // The answer is the value; get_measurements has the quantities in mm.
    expect(length.measurement).toEqual({ value: '8′-0″', typeName: 'Default' })
    await call('create_measurement', {
      pageId: 'page-1',
      kind: 'measure-area',
      points: [
        { x: 100, y: 300 },
        { x: 172, y: 300 },
        { x: 172, y: 372 },
        { x: 100, y: 372 },
      ],
    })
    const { measurements } = await call<{
      measurements: { kind: string; quantities: { areaMm2?: number } }[]
    }>('get_measurements', { pageId: 'page-1' })
    expect(measurements.map((m) => m.kind)).toEqual(['measure-length', 'measure-area'])
    expect((measurements[0].quantities as { lengthMm?: number }).lengthMm).toBeCloseTo(8 * 304.8, 0)
    expect(measurements[1].quantities.areaMm2).toBeCloseTo(1219.2 ** 2, -2)
    const { conditions } = await call<{
      conditions: {
        id: string
        objectCount: number
        quantities: { number: number; value: number | null }[]
      }[]
    }>('get_takeoff')
    const area = conditions.find(
      (condition) => condition.id === defaultMeasurementTypeId('measure-area'),
    )
    expect(area).toMatchObject({ objectCount: 1 })
    expect(area!.quantities[0].value).toBeCloseTo(1219.2 ** 2, -2)
  })

  it('pages get_measurements and list_markups with limit, cursor, truncated and nextCursor', async () => {
    for (const x of [10, 20, 30])
      await call('create_measurement', {
        pageId: 'page-1',
        kind: 'measure-count',
        points: [{ x, y: 10 }],
      })
    type Page = { total: number; truncated: boolean; nextCursor?: string }
    const first = await call<Page & { measurements: { id: string }[] }>('get_measurements', {
      limit: 2,
    })
    expect(first).toMatchObject({ total: 3, truncated: true, nextCursor: '2' })
    expect(first.measurements).toHaveLength(2)
    const rest = await call<Page & { measurements: { id: string }[] }>('get_measurements', {
      limit: 2,
      cursor: first.nextCursor,
    })
    expect(rest.measurements).toHaveLength(1)
    expect(rest.truncated).toBe(false)
    expect(rest.nextCursor).toBeUndefined()
    expect(new Set([...first.measurements, ...rest.measurements].map((m) => m.id)).size).toBe(3)
    // Everything at once: nothing left, no flag.
    expect((await call<Page>('get_measurements')).truncated).toBe(false)
    expect(await refusal('get_measurements', { cursor: 'x' })).toMatch(/not one get_measurements/)
    const markups = await call<Page & { markups: unknown[] }>('list_markups', {
      limit: 1,
    })
    expect(markups).toMatchObject({
      total: 3,
      truncated: true,
      nextCursor: '1',
    })
    const last = await call<Page & { markups: unknown[] }>('list_markups', {
      limit: 1,
      cursor: '2',
    })
    expect(last.markups).toHaveLength(1)
    expect(last.nextCursor).toBeUndefined()
  })

  it('says when get_takeoff left zone parts out (partsTruncated)', async () => {
    await call('manage_takeoff_fields', {
      action: 'add_field',
      name: 'Levels',
      kind: 'choice',
    })
    const { id } = await call<{ id: string }>('create_measurement', {
      pageId: 'page-1',
      kind: 'measure-count',
      points: [{ x: 10, y: 10 }],
    })
    const document = clonePdfDocument(history.document)
    const count = document.records.markups.find((markup) => markup.id === id)!
    for (let i = 0; i < AGENT_LIMITS.maxListedRecords; i++)
      document.records.markups.push({
        ...structuredClone(count),
        id: `copy-${i}`,
      })
    setUp(document)
    type Report = { conditions: { parts: unknown[]; partsTruncated?: true }[] }
    const conditionIds = [defaultMeasurementTypeId('measure-count')]
    const all = await call<Report>('get_takeoff', {
      conditionIds,
      fieldId: 'Levels',
      zoneParts: true,
    })
    expect(all.conditions[0].parts).toHaveLength(AGENT_LIMITS.maxListedRecords)
    expect(all.conditions[0].partsTruncated).toBe(true)
    await call('delete_markups', { ids: ['copy-0'] })
    const fits = await call<Report>('get_takeoff', {
      conditionIds,
      fieldId: 'Levels',
      zoneParts: true,
    })
    expect(fits.conditions[0].partsTruncated).toBeUndefined()
  })

  it('assigns takeoff objects to a condition of their kind only', async () => {
    const document = clonePdfDocument(markupHistory().document)
    const base = document.records.measurementTypes.find(
      (type) => type.id === defaultMeasurementTypeId('measure-count'),
    )!
    document.records.measurementTypes.push({
      ...structuredClone(base),
      id: 'outlets',
      name: 'Outlets',
    })
    setUp(document)
    const count = await call<{ id: string }>('create_measurement', {
      pageId: 'page-1',
      kind: 'measure-count',
      points: [
        { x: 10, y: 10 },
        { x: 20, y: 20 },
      ],
    })
    const assigned = await call<{ measurements: { typeId: string }[] }>('assign_condition', {
      markupIds: [count.id],
      conditionId: 'outlets',
    })
    expect(assigned.measurements[0].typeId).toBe('outlets')
    expect(
      await refusal('assign_condition', {
        markupIds: [count.id],
        conditionId: defaultMeasurementTypeId('measure-area'),
      }),
    ).toMatch(/can't take/)
  })

  it('applies a batch as one undo step, or nothing when one operation is refused', async () => {
    const line = (y: number) => ({
      tool: 'create_markup',
      input: {
        pageId: 'page-1',
        kind: 'line',
        points: [
          { x: 10, y },
          { x: 100, y },
        ],
      },
    })
    const refused = await refusal('apply_batch', {
      operations: [line(10), { tool: 'delete_markups', input: { ids: ['missing'] } }],
    })
    expect(refused).toMatch(/^Operation 1 \(delete_markups\)/)
    expect(history.document.records.markups).toHaveLength(0)
    expect(
      await refusal('apply_batch', {
        operations: [line(10), { tool: 'create_markup', input: {} }],
      }),
    ).toMatch(/^Operation 1 \(create_markup\): pageId/)
    const done = await call<{ results: unknown[] }>('apply_batch', {
      label: 'Two lines',
      operations: [line(10), line(20)],
    })
    expect(done.results).toHaveLength(2)
    expect(done.results[1]).toMatchObject({
      tool: 'create_markup',
      markup: { kind: 'line' },
    })
    expect(history.document.records.markups).toHaveLength(2)
    expect(history.undoLabel).toBe('Agent: Two lines')
    await call('undo')
    expect(history.document.records.markups).toHaveLength(0)
  })

  it('refuses more ids than one edit takes in plain words, and says the limit', async () => {
    const max = AGENT_LIMITS.maxRecordsPerEdit
    const ids = Array.from({ length: max + 1 }, (_, i) => `m-${i}`)
    expect(await refusal('delete_markups', { ids })).toContain(
      `ids: At most ${max} ids per call; split into batches.`,
    )
    const tool = PDF_AGENT_TOOLS.find((t) => t.name === 'set_markup_properties')!
    // The listed schema: `input` takes the old names too (aliases), so it is no plain object.
    const shape = (
      tool.inputSchema as unknown as {
        properties: Record<string, { description?: string }>
      }
    ).properties
    expect(shape.ids.description).toContain(`At most ${max}`)
  })

  it('caps a batch at maxBatchOperations operations', async () => {
    const note = {
      tool: 'create_markup',
      input: { pageId: 'page-1', kind: 'note', at: { x: 9, y: 9 }, text: 'x' },
    }
    const over = Array.from({ length: AGENT_LIMITS.maxBatchOperations + 1 }, () => note)
    expect(await refusal('apply_batch', { operations: over })).toMatch(/operations/)
    expect(history.document.records.markups).toHaveLength(0)
  })

  it('dryRun checks an edit or a batch and commits nothing', async () => {
    const before = history.document
    const single = await call<Record<string, any>>('create_markup', {
      pageId: 'page-1',
      kind: 'rectangle',
      box: { x: 72, y: 72, width: 144, height: 72 },
      dryRun: true,
    })
    expect(single).toMatchObject({
      changed: true,
      dryRun: true,
      markup: { kind: 'rectangle' },
      changes: { created: { rectangle: 1 }, total: 1 },
    })
    const batch = await runAgentTool('apply_batch', {
      dryRun: true,
      operations: [
        {
          tool: 'create_markup',
          input: {
            pageId: 'page-1',
            kind: 'note',
            at: { x: 9, y: 9 },
            text: 'x',
            dryRun: false,
          },
        },
      ],
    })
    expect(batch).toMatchObject({
      ok: true,
      value: { dryRun: true, changes: { total: 1 } },
    })
    expect((batch as { undoLabel?: string }).undoLabel).toBeUndefined()
    expect(await refusal('delete_markups', { ids: ['missing'], dryRun: true })).toBeTruthy()
    expect(history.document.revisionId).toBe(before.revisionId)
    expect(history.document.records.markups).toHaveLength(0)
    expect(history.canUndo).toBe(false)
    // The next real edit commits: a dry run leaves no preview behind.
    await call('create_markup', {
      pageId: 'page-1',
      kind: 'note',
      at: { x: 9, y: 9 },
      text: 'x',
    })
    expect(history.document.records.markups).toHaveLength(1)
  })

  it('refuses edits while a tool runs', async () => {
    busy = PDF_AGENT_BUSY_REASON
    expect(
      await refusal('create_markup', {
        pageId: 'page-1',
        kind: 'note',
        at: { x: 9, y: 9 },
        text: 'x',
      }),
    ).toBe(PDF_AGENT_BUSY_REASON)
    expect(await refusal('undo')).toBe(PDF_AGENT_BUSY_REASON)
    expect((await call('get_context')).activeTool).toBe('pdf-line')
  })
})

describe('PDF edit results carry notes (agent-control-v2.md, AG2-X)', () => {
  it('turns skipped locked markups and batch notes into notes', () => {
    expect(withNotes({ ids: ['a'] })).toEqual({ ids: ['a'] })
    const skipped = withNotes({ ids: [], lockedSkipped: 2 }).notes as string[]
    expect(skipped).toHaveLength(1)
    expect(skipped[0]).toMatch(/2 locked/)
    // A batch's own notes first, then each result's, in order.
    const batch = withNotes({
      notes: ['batch note'],
      results: [{ notes: ['first result note'] }, { ids: [] }, { notes: ['last result note'] }],
    }).notes
    expect(batch).toEqual(['batch note', 'first result note', 'last result note'])
  })
})
