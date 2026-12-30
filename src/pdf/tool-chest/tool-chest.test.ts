import { PDFDocument, PDFHexString, PDFName, type PDFRef } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfAnnotations } from '../../integrations/pdf/annotations'
import { PdfHistory, runPdfCommand } from '../commands/history'
import {
  markupHistory,
  testId,
  testLine,
  testMarkup,
  testRectangle,
  T1,
} from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfSignatureStampSource } from '../model/stamp'
import { pdfDocumentErrors } from '../model/validation'
import { toolChestActions, type ToolChestPorts } from './actions'
import { scaleFromToolName, toolFromMarkups, toolFromMeasurementType } from './capture'
import { addTools, addToolSet, mergeToolSets, moveTool, moveTools, nextToolSetName } from './chest'
import { readToolsFile, TOOLS_FILE_REFUSALS, writeToolsFile } from './file'
import { isCustomSubject, toolAssetIds, toolSetFromPdfFile, toolsFromDocument } from './from-pdf'
import {
  emptyToolChest,
  PDF_TOOL_CHEST_KEY,
  PDF_TOOL_CHEST_VERSION,
  type PdfMarkupsTool,
  parseToolChest,
  TOOL_PAGE_ID,
} from './model'
import {
  adoptMeasurementTypeMutation,
  documentMeasurementType,
  stampToolMutation,
  TOOL_STAMP_MESSAGES,
} from './stamp'
import { memoryMarkupStyleDefaults } from '../tools/common'
import { pageToStack, stackPages } from '../view/page-layout'
import { pdfToolStampTool } from './stamp-tool'
import { createToolChestStore, readToolChest } from './store'

const at = { now: T1, newId: testId }

function calibrate(document: PdfDocument, pageId: string, ratio: number) {
  document.records.calibrations.push(
    createCalibration(
      {
        pageId,
        ratio,
        source: { kind: 'file', text: `${ratio}` },
        format: defaultMeasureFormat('imperial'),
      },
      testId,
    ),
  )
}

function grouped(document: PdfDocument, name: string, ids: string[]) {
  document.records.groups.push({ id: `g-${name}`, pageId: 'page-1', name, rotationDeg: 0 })
  for (const markup of document.records.markups)
    if (ids.includes(markup.id)) markup.groupId = `g-${name}`
}

/** A history whose document `setup` changed first (`history.document` is a copy). */
function historyWith(markups: PdfMarkup[], setup: (document: PdfDocument) => void = () => {}) {
  const document = markupHistory(markups).document
  setup(document)
  return new PdfHistory(document)
}

const markupsTool = (tool: ReturnType<typeof toolFromMarkups>): PdfMarkupsTool => {
  if ('refusal' in tool) throw new Error(tool.refusal)
  return tool
}

const memoryStorage = () => {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    map,
  }
}

describe('scale from a tool name', () => {
  it('reads Bluebeam names and sheet scales', () => {
    expect(scaleFromToolName('1/8" SCALE')).toBe(96)
    expect(scaleFromToolName('Tower - 1/2" Scale')).toBe(24)
    expect(scaleFromToolName('Formwork 1:50')).toBe(50)
    expect(scaleFromToolName(`Wall 1/4" = 1'-0"`)).toBe(48)
    expect(scaleFromToolName('Wall form')).toBeNull()
  })
})

describe('Add to Tool Chest', () => {
  it('saves markups relative to their center with the page scale and whole groups', () => {
    const document = historyWith([testLine('a'), testRectangle('b'), testLine('c')], (d) => {
      calibrate(d, 'page-1', 48)
      grouped(d, 'Tower', ['a', 'b'])
      d.records.markups[0].comments = [{ id: 'k', author: 'Bo', text: 'x', createdAt: T1 }]
    }).document
    const tool = markupsTool(toolFromMarkups(document, ['a', 'b'], at))
    expect(tool.name).toBe('Tower')
    expect(tool.scale).toEqual({ ratio: 48 })
    // Extent: line 10..50 × 10, rectangle 80..120 × 90..110 → center (65, 60).
    const line = tool.markups[0]
    expect(line.kind === 'line' && line.geometry.start).toEqual({ x: -55, y: -50 })
    expect(line.pageId).toBe(TOOL_PAGE_ID)
    expect(line.comments).toEqual([])
    expect(tool.groups).toHaveLength(1)
    expect(tool.groups[0]).toMatchObject({ name: 'Tower', pageId: TOOL_PAGE_ID })
    expect(tool.groups[0].id).not.toBe('g-Tower')
    expect(tool.markups.every((m) => m.groupId === tool.groups[0].id)).toBe(true)
    expect(tool.use).toBe('place')
    expect(
      parseToolChest({
        version: PDF_TOOL_CHEST_VERSION,
        sets: [{ id: 's', name: 'S', tools: [tool] }],
      }),
    ).not.toBe(null)
    // A member of a group not held whole comes ungrouped.
    const part = markupsTool(toolFromMarkups(document, ['a'], at))
    expect(part.groups).toEqual([])
    expect(part.markups[0].groupId).toBeUndefined()
    expect(part.name).toBe('Line')
  })

  it('refuses nothing selected and markups on two pages', () => {
    const other = { ...testLine('z'), pageId: 'page-2' } as PdfMarkup
    const history = markupHistory([testLine('a'), other])
    expect(toolFromMarkups(history.document, [], at)).toHaveProperty('refusal')
    expect(toolFromMarkups(history.document, ['a', 'z'], at)).toHaveProperty('refusal')
  })

  it('drops what belongs to the imported annotation', () => {
    const line = testLine('a')
    line.imported = { annotationRef: '12 0 R', nm: 'N', extra: '<<>>', editedSinceImport: false }
    const tool = markupsTool(toolFromMarkups(markupHistory([line]).document, ['a'], at))
    expect(tool.markups[0].imported).toBeUndefined()
  })
})

describe('stamping', () => {
  it('scales a scaled tool to the place’s scale, with its groups, in one undo step', () => {
    const history = historyWith([testLine('a'), testRectangle('b')], (d) => {
      calibrate(d, 'page-1', 96)
      calibrate(d, 'page-2', 48)
      grouped(d, 'Tower', ['a', 'b'])
    })
    const tool = markupsTool(toolFromMarkups(history.document, ['a', 'b'], at))
    let stamped: string[] = []
    let note: string | null = 'unset'
    const result = runPdfCommand(
      history,
      stampToolMutation(
        tool,
        { pageId: 'page-2', point: { x: 50, y: 50 } },
        {
          ...at,
          author: 'Cy',
          onStamped: (ids, said) => {
            stamped = ids
            note = said
          },
        },
      ),
    )
    expect(result.status).toBe('committed')
    expect(note).toBeNull()
    expect(pdfDocumentErrors(history.document)).toEqual([])
    const added = history.document.records.markups.filter((m) => stamped.includes(m.id))
    expect(added).toHaveLength(2)
    const rect = added.find((m) => m.kind === 'rectangle')
    // 1/8″ tool on a 1/4″ page: twice the paper size.
    expect(rect?.kind === 'rectangle' && rect.geometry.box.widthMm).toBe(80)
    expect(rect?.author).toBe('Cy')
    expect(rect?.pageId).toBe('page-2')
    expect(rect?.imported).toBeUndefined()
    const newGroup = history.document.records.groups.find((g) => g.pageId === 'page-2')
    expect(newGroup?.name).toBe('Tower')
    expect(added.every((m) => m.groupId === newGroup?.id)).toBe(true)
    history.undo()
    expect(history.document.records.markups).toHaveLength(2)
  })

  it('keeps paper size on an uncalibrated place and says so', () => {
    const history = historyWith([testRectangle('b')], (d) => calibrate(d, 'page-1', 96))
    const tool = markupsTool(toolFromMarkups(history.document, ['b'], at))
    let note: string | null = null
    runPdfCommand(
      history,
      stampToolMutation(
        tool,
        { pageId: 'page-2', point: { x: 50, y: 50 } },
        { ...at, onStamped: (_ids, said) => (note = said) },
      ),
    )
    expect(note).toBe(TOOL_STAMP_MESSAGES.uncalibrated)
    const rect = history.document.records.markups.find((m) => m.pageId === 'page-2')
    expect(rect?.kind === 'rectangle' && rect.geometry.box).toMatchObject({
      center: { x: 50, y: 50 },
      widthMm: 40,
    })
  })

  it('carries the measurement types its measurements use', () => {
    const document = markupHistory().document
    document.records.measurementTypes.push({
      ...structuredClone(
        document.records.measurementTypes.find((t) => t.kind === 'measure-length')!,
      ),
      id: 'wall-type',
      name: 'Wall',
      subject: 'Wall',
    })
    document.records.markups.push(
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-length',
          pageId: 'page-1',
          geometry: { a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, offsetMm: 2 },
          author: 'Ann',
          typeId: 'wall-type',
          at: T1,
        },
        () => 'm',
      ),
    )
    const tool = markupsTool(toolFromMarkups(document, ['m'], at))
    expect(tool.measurementTypes.map((t) => t.id)).toEqual(['wall-type'])
    const target = markupHistory()
    expect(
      runPdfCommand(
        target,
        stampToolMutation(tool, { pageId: 'page-1', point: { x: 20, y: 20 } }, at),
      ).status,
    ).toBe('committed')
    expect(target.document.records.measurementTypes.some((t) => t.name === 'Wall')).toBe(true)
    const stamped = target.document.records.markups[0]
    expect(stamped.kind === 'measure-length' && stamped.geometry.a).toEqual({ x: 15, y: 20 })
  })

  it('a measurement type tool adds its type once', () => {
    const history = markupHistory()
    const type = {
      ...structuredClone(
        history.document.records.measurementTypes.find((t) => t.kind === 'measure-area')!,
      ),
      id: 'slab',
      name: 'Slab',
    }
    const tool = toolFromMeasurementType(type, at)
    expect(tool.use).toBe('draw')
    expect(tool.markups).toHaveLength(1)
    expect(tool.measurementTypes[0].id).toBe('slab')
    expect(documentMeasurementType(history.document, type)).toBeNull()
    let typeId = ''
    runPdfCommand(
      history,
      adoptMeasurementTypeMutation(type, { onType: (id: string) => (typeId = id) }),
    )
    expect(typeId).toBe('slab')
    expect(documentMeasurementType(history.document, type)).toBe('slab')
  })

  it('the placing tool previews at the cursor and requests a stamp on click', () => {
    const history = markupHistory([testRectangle('b')])
    const tool = markupsTool(toolFromMarkups(history.document, ['b'], at))
    const placing = pdfToolStampTool(tool)
    const stack = stackPages(history.document.pages, 0)
    const context = {
      document: history.document,
      stack,
      hiddenLayerIds: new Set<string>(),
      styles: memoryMarkupStyleDefaults(),
    }
    const pointer = {
      stack: pageToStack(stack.byId.get('page-2')!, { x: 30, y: 40 }),
      mmPerPixel: 0.1,
    }
    let state = placing.begin(context)
    state = placing.reduce(state, { type: 'move', pointer }, context).state
    const preview = placing.preview(state, context)
    const ghost = preview?.drafts[0]
    expect(ghost?.kind === 'rectangle' && ghost.geometry.box.center).toEqual({ x: 30, y: 40 })
    const click = placing.reduce(state, { type: 'click', pointer }, context)
    expect(click.request).toEqual({ pageId: 'page-2', point: { x: 30, y: 40 } })
    expect(click.done).toBeUndefined()
    const off = placing.reduce(
      state,
      { type: 'click', pointer: { stack: { x: 10_000, y: 0 }, mmPerPixel: 0.1 } },
      context,
    )
    expect(off.request).toBeUndefined()
    expect(placing.reduce(state, { type: 'escape' }, context).done).toBe(true)
  })
})

describe('Import tool set from PDF', () => {
  it('takes named groups and custom subjects once each, with their scales', () => {
    const custom = { ...testRectangle('w'), subject: 'Wall form' } as PdfMarkup
    const again = { ...testRectangle('w2'), subject: 'wall form' } as PdfMarkup
    const history = historyWith(
      [testLine('a'), testRectangle('b'), testLine('c'), custom, again],
      (d) => {
        grouped(d, 'Tower - 1/8" SCALE', ['a', 'b'])
        d.records.groups.push({ id: 'g-plain', pageId: 'page-1', name: 'Group', rotationDeg: 0 })
        d.records.markups[2].groupId = 'g-plain'
      },
    )
    const tools = toolsFromDocument(history.document, at)
    expect(tools.map((t) => t.name)).toEqual(['Tower - 1/8" SCALE', 'Wall form'])
    expect(tools[0].scale).toEqual({ ratio: 96 })
    expect(tools[1].scale).toBeNull()
    expect(isCustomSubject('Cloud+')).toBe(false)
    expect(isCustomSubject('Length')).toBe(false)
  })

  it('reads a Bluebeam-style file through the import mapping', async () => {
    const bytes = await groupedPdf()
    const { set } = await toolSetFromPdfFile(bytes, 'Template.pdf', readPdfAnnotations, {
      ...at,
      name: 'Formwork',
    })
    expect(set.name).toBe('Formwork')
    expect(set.tools.map((t) => t.name)).toEqual(['Tower - 1/2" Scale', 'Wall form'])
    const tower = set.tools[0]
    expect(tower.markups.length).toBe(2)
    expect(tower.scale).toEqual({ ratio: 24 })
    expect(tower.markups.every((m) => !m.imported)).toBe(true)
  })
})

describe('the chest and its storage', () => {
  it('names, merges and reorders sets and tools', () => {
    let chest = addToolSet(emptyToolChest(), undefined, { newId: () => 's1' })
    expect(nextToolSetName(chest)).toBe('My Tools 2')
    const history = markupHistory([testLine('a'), testRectangle('b')])
    const one = markupsTool(toolFromMarkups(history.document, ['a'], at))
    const two = markupsTool(toolFromMarkups(history.document, ['b'], at))
    chest = addTools(chest, 's1', [one, two])
    chest = moveTool(chest, 's1', two.id, -1)
    expect(chest.sets[0].tools.map((t) => t.id)).toEqual([two.id, one.id])
    const merged = mergeToolSets(chest, chest.sets, testId)
    expect(merged.sets.map((s) => s.name)).toEqual(['My Tools', 'My Tools 2'])
    expect(merged.sets[1].tools[0].id).not.toBe(two.id)
  })

  it('moves tools of a set to an index of the new order (RO3)', () => {
    const history = markupHistory([testLine('a'), testRectangle('b'), testLine('c')])
    const [one, two, three] = ['a', 'b', 'c'].map((id) =>
      markupsTool(toolFromMarkups(history.document, [id], at)),
    )
    let chest = addTools(addToolSet(emptyToolChest(), undefined, { newId: () => 's1' }), 's1', [
      one,
      two,
      three,
    ])
    const order = () => chest.sets[0].tools.map((t) => t.id)
    chest = moveTools(chest, 's1', [three.id], 0)
    expect(order()).toEqual([three.id, one.id, two.id])
    chest = moveTools(chest, 's1', [three.id, two.id], 1)
    expect(order()).toEqual([one.id, three.id, two.id])
    expect(moveTools(chest, 's1', [one.id], 0).sets[0]).toBe(chest.sets[0])
    expect(moveTools(chest, 's1', ['gone'], 2).sets[0]).toBe(chest.sets[0])
  })

  it('keeps the chest in storage and reads a broken value as empty', () => {
    const storage = memoryStorage()
    const store = createToolChestStore(storage)
    expect(store.get().sets).toEqual([])
    store.update((chest) => addToolSet(chest, 'Formwork', { newId: () => 's1' }))
    expect(readToolChest(storage).sets.map((s) => s.name)).toEqual(['Formwork'])
    storage.map.set(PDF_TOOL_CHEST_KEY, '{"version":9,"sets":[]}')
    expect(readToolChest(storage)).toEqual(emptyToolChest())
  })
})

describe('.auxxtools files', () => {
  it('round-trips sets with their files and refuses broken files', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3])
    const { sha256Hex } = await import('../import')
    const assetId = await sha256Hex(png)
    const image = {
      ...testRectangle('i'),
      kind: 'image',
      subject: 'Logo',
      geometry: {
        box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 },
        assetId,
        mediaType: 'image/png',
        pixelWidth: 20,
        pixelHeight: 10,
      },
      style: { ...testRectangle().style, strokeColor: null, lineWidthMm: 0 },
    } as PdfMarkup
    const tool = markupsTool(toolFromMarkups(historyWith([image]).document, ['i'], at))
    const sets = [{ id: 's1', name: 'Logos', tools: [tool] }]
    const text = await writeToolsFile(sets, async (id) => (id === assetId ? png : null))
    const read = await readToolsFile(text)
    if ('refusal' in read) throw new Error(read.refusal)
    expect(read.sets).toEqual(sets)
    expect(read.assets).toEqual([{ assetId, bytes: png, mediaType: 'image/png' }])

    const tampered = JSON.parse(text)
    tampered.assets[0].data = btoa('other')
    const dropped = await readToolsFile(JSON.stringify(tampered))
    expect('assets' in dropped && dropped.assets).toEqual([])
    expect(await readToolsFile('nope')).toEqual({ refusal: TOOLS_FILE_REFUSALS.notJson })
    tampered.sets[0].tools[0].markups = []
    expect(await readToolsFile(JSON.stringify(tampered))).toEqual({
      refusal: TOOLS_FILE_REFUSALS.invalid,
    })
  })
})

describe('signatures in the Tool Chest', () => {
  const signature = (id: string, art: PdfSignatureStampSource['art'], x: number): PdfMarkup => ({
    ...testMarkup(
      'stamp',
      {
        box: { center: { x, y: 50 }, widthMm: 36, heightMm: 12, rotationDeg: 0 },
        source: { kind: 'signature', name: 'Ann Lee', mark: 'signature', art },
      },
      id,
    ),
    subject: 'Signature',
  })
  const art: PdfSignatureStampSource['art'] = {
    paint: 'fill',
    width: 30,
    height: 10,
    shapes: [
      [
        [0, 0, 0, 10, 10, 10, 10, 0],
        [2, 2, 8, 2, 8, 8, 2, 8],
      ],
    ],
  }

  it('adds a vector signature without a file and a picture signature with its file', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 9, 8, 7])
    const { sha256Hex } = await import('../import')
    const assetId = await sha256Hex(png)
    const document = historyWith([
      signature('v', art, 40),
      signature('p', { assetId, mediaType: 'image/png' }, 120),
    ]).document
    const vector = markupsTool(toolFromMarkups(document, ['v'], at))
    const picture = markupsTool(toolFromMarkups(document, ['p'], at))
    // The art is kept as it is: only the box moves to the tool's center.
    const kept = vector.markups[0]
    expect(kept.kind === 'stamp' && kept.geometry.source).toEqual({
      kind: 'signature',
      name: 'Ann Lee',
      mark: 'signature',
      art,
    })
    expect(kept.kind === 'stamp' && kept.geometry.box.center).toEqual({ x: 0, y: 0 })
    expect(toolAssetIds(vector)).toEqual([])
    expect(toolAssetIds(picture)).toEqual([assetId])
    // Signature and Initials are default subjects, not a user's own name for a tool.
    expect(isCustomSubject('Signature')).toBe(false)
    expect(isCustomSubject('initials')).toBe(false)

    const sets = [{ id: 's1', name: 'Signing', tools: [vector, picture] }]
    const text = await writeToolsFile(sets, async (id) => (id === assetId ? png : null))
    const read = await readToolsFile(text)
    if ('refusal' in read) throw new Error(read.refusal)
    expect(read.sets).toEqual(sets)
    expect(read.assets).toEqual([{ assetId, bytes: png, mediaType: 'image/png' }])
  })

  it('stamps a vector signature as a new valid markup with its art', () => {
    const history = historyWith([signature('v', art, 40)])
    const tool = markupsTool(toolFromMarkups(history.document, ['v'], at))
    const result = runPdfCommand(
      history,
      stampToolMutation(tool, { pageId: 'page-1', point: { x: 100, y: 80 } }, at),
    )
    expect(result.status).toBe('committed')
    const stamped = history.document.records.markups[1]
    expect(stamped.kind === 'stamp' && stamped.geometry).toEqual({
      box: { center: { x: 100, y: 80 }, widthMm: 36, heightMm: 12, rotationDeg: 0 },
      source: { kind: 'signature', name: 'Ann Lee', mark: 'signature', art },
    })
    expect(stamped.subject).toBe('Signature')
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })
})

describe('actions', () => {
  it('adds the selection to a new set and stamps a picked tool', async () => {
    const history = markupHistory([testRectangle('b')])
    const store = createToolChestStore(memoryStorage())
    const armed: unknown[] = []
    const messages: string[] = []
    const ports: ToolChestPorts = {
      store,
      document: () => history.document,
      selection: () => ['b'],
      run: (mutation) => {
        const result = runPdfCommand(history, mutation)
        return result.status === 'committed' ? null : 'refused'
      },
      author: async () => 'Dee',
      putAsset: async () => null,
      assetBytes: async () => null,
      readAnnotations: readPdfAnnotations,
      pickFile: async () => null,
      download: () => {},
      arm: (tool) => armed.push(tool),
      armDraw: () => true,
      notify: (message) => messages.push(message),
    }
    const actions = toolChestActions(ports)
    expect(actions.addSelection()).toBeNull()
    const [set] = store.get().sets
    expect(set.name).toBe('My Tools')
    // One rectangle: a Draw tool by default; Alt-click places it once.
    expect(set.tools[0].use).toBe('draw')
    expect(actions.useTool(set.tools[0].id, { invert: true })).toBeNull()
    expect(armed).toHaveLength(1)
    const tool = set.tools[0]
    expect(await actions.stampAt(tool, { pageId: 'page-2', point: { x: 10, y: 10 } })).toBeNull()
    expect(history.document.records.markups.at(-1)?.author).toBe('Dee')
    expect(actions.importFromDocument()).toMatch(/no named groups/)
  })
})

/** A small Bluebeam-style file: a named group of two and a custom-subject markup (no owner data). */
async function groupedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const { context } = doc
  const text = (value: string) => PDFHexString.fromText(value)
  const page = doc.addPage([1224, 792])
  const form = () =>
    context.register(
      context.flateStream('0 0 m 10 10 l S', {
        Type: 'XObject',
        Subtype: 'Form',
        BBox: [0, 0, 10, 10],
      }),
    )
  const refs: PDFRef[] = []
  const add = (fields: Record<string, unknown>): PDFRef => {
    const ref = context.register(
      context.obj({ Type: 'Annot', P: page.ref, F: 4, AP: { N: form() }, ...fields } as never),
    )
    refs.push(ref)
    return ref
  }
  const head = add({
    Subtype: 'Square',
    Rect: [100, 100, 200, 150],
    NM: text('HEAD'),
    Subj: text('Rectangle'),
    T: text('Ann'),
    C: [1, 0, 0],
    GroupNesting: [text('Tower - 1/2" Scale'), text('HEAD'), text('MEMBER')],
  })
  add({
    Subtype: 'Line',
    Rect: [100, 100, 220, 160],
    L: [100, 100, 220, 160],
    NM: text('MEMBER'),
    C: [1, 0, 0],
    IRT: head,
    RT: 'Group',
  })
  add({
    Subtype: 'Square',
    Rect: [400, 400, 450, 420],
    NM: text('WALL'),
    Subj: text('Wall form'),
    C: [0, 0, 1],
  })
  page.node.set(PDFName.of('Annots'), context.obj(refs))
  return doc.save({ useObjectStreams: false })
}
