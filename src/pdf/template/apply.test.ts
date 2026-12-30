import { FILE_STORE_CAPABILITIES } from '../store/file-store'
import { PROJECT_STORE_CAPABILITIES, PROJECT_VIEW_MESSAGES } from '../store/project-store'
/** Applying a template: every section. */
import { fileSheetQuery } from '../store/file-query'
import { describe, expect, it } from 'vitest'
import { convertMarkupsMutation } from '../commands/convert'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { adoptMeasurementTypes } from '../commands/measurement-types'
import { markupHistory, T0, T1, testId, testRectangle } from '../commands/test-fixtures'
import { applyPdfImport, finishPdfImport, planPdfImport } from '../import/import'
import { imperialMeasure, rawAnnotation, rawFile, rawPage } from '../import/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { createHeaderFooter } from '../model/header-footer'
import type { PdfMarkup } from '../model/markup'
import {
  defaultMeasurementType,
  defaultMeasurementTypeId,
  fallbackMeasurementType,
} from '../model/measurement-type'
import { defaultTakeoffSummarySetup } from '../model/takeoff'
import type { PdfCondition } from '../model/takeoff-tree'
import { pdfDocumentErrors } from '../model/validation'
import { toolFromMarkups } from '../tool-chest/capture'
import { emptyToolChest, type PdfToolSet } from '../tool-chest/model'
import { stampToolMutation } from '../tool-chest/stamp'
import {
  applyTemplateMutation,
  applyTemplateToNewPdf,
  applyTemplateToolSets,
  type TemplateClashChoice,
  templateApplySummary,
  conditionObjectsOf,
  templateClashes,
  templateSectionsFor,
} from './apply'
import {
  fitTemplateHeaderFooter,
  type PdfTemplateSections,
  templateHeaderFooter,
  templateConditionsErrors,
  templateSectionsFromPdf,
  type TemplateSectionName,
} from './model'

const opts = { newId: testId, now: T1 }
const BLUE = '#0000ff'

/** A takeoff condition of `kind` (a copy of the kind's Default with its own id and name). */
function condition(
  kind: PdfCondition['kind'],
  id: string,
  name: string,
  extra: Partial<PdfCondition> = {},
): PdfCondition {
  return { ...defaultMeasurementType(kind), kind, id, name, ...extra } as PdfCondition
}

/** The Default area restyled blue (T4: a template may hold and restyle a Default). */
const blueDefaultArea = (): PdfCondition =>
  condition('measure-area', defaultMeasurementTypeId('measure-area'), 'Default', {
    style: { ...defaultMeasurementType('measure-area').style, strokeColor: BLUE },
  })

const slab = (extra: Partial<PdfCondition> = {}) =>
  condition('measure-area', 'slab', '4″ slab', { folderId: 'concrete', order: 0, ...extra })

const SCALE = { id: 'quarter', ratio: 48, format: defaultMeasureFormat('imperial') }
const MARGINS = { top: 12.7, bottom: 12.7, left: 12.7, right: 12.7 }

/** A template of every PDF section; the Conditions section without a Default area. */
function sections(): PdfTemplateSections {
  const view = defaultTakeoffSummarySetup()
  view.filter.conditionIds = ['slab', 'gone']
  view.filter.pageIds = ['page-x']
  view.breakdown = [{ kind: 'page' }, { kind: 'field', fieldId: 'floors' }]
  view.filter.zoneIds = [{ fieldId: 'floors', name: 'Level 1' }]
  view.columns.push({ id: 'objects', widthPx: null })
  return {
    conditions: {
      folders: [{ id: 'concrete', name: 'Concrete', parentId: null, order: 0 }],
      conditions: [slab(), condition('measure-count', 'doors', 'Doors', { order: 1 })],
    },
    layers: [{ id: 'review', name: 'Review', visible: true }],
    statuses: [
      { id: 'none', name: 'None' },
      { id: 'priced', name: 'Priced' },
    ],
    markupsList: {
      columns: [
        { id: 'subject', widthPx: null },
        { id: 'custom:phase', widthPx: 80 },
      ],
      filter: {
        kinds: [],
        subjects: [],
        typeIds: ['slab'],
        pageIds: [],
        statusIds: ['priced'],
        layerIds: ['review'],
        authors: [],
        text: '',
      },
      sort: { columnId: 'custom:phase', direction: 'ascending' },
      groupBy: 'type',
      customColumns: [{ id: 'phase', name: 'Phase', kind: 'text' }],
    },
    takeoffSummary: {
      setup: view,
      views: [{ id: 'v1', name: 'By phase', setup: structuredClone(view) }],
    },
    headerFooters: [{ ...createHeaderFooter('hf', 'Job footer'), enabled: true }],
    scales: [SCALE],
  }
}

const ALL: readonly TemplateSectionName[] = [
  'conditions',
  'takeoffSummary',
  'layers',
  'statuses',
  'markupsList',
  'headerFooters',
  'scales',
]

function applied(document: PdfDocument, template: PdfTemplateSections) {
  const out = applyTemplateToNewPdf(document, { sections: template }, opts)
  if (!out) throw new Error('not applied')
  expect(pdfDocumentErrors(out.document)).toEqual([])
  return out
}

/** Applies to an existing PDF with `choices`; the history and the result. */
function merge(
  history: PdfHistory,
  template: PdfTemplateSections,
  choices: Record<string, TemplateClashChoice> = {},
  names: readonly TemplateSectionName[] = ALL,
) {
  let result = null as ReturnType<typeof templateApplySummary> | null
  let counts = null as Parameters<typeof templateApplySummary>[1] | null
  const outcome = runPdfCommand(
    history,
    applyTemplateMutation(template, {
      ...opts,
      sections: names,
      choices: new Map(Object.entries(choices)),
      onResult: (r) => {
        counts = r
        result = templateApplySummary('T', r)
      },
    }),
  )
  expect(pdfDocumentErrors(history.document)).toEqual([])
  return { outcome, counts: counts!, summary: result }
}

/** An area on page 1 of `typeId`. */
function area(document: PdfDocument, typeId: string, id = testId()): PdfMarkup {
  return createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      geometry: {
        loops: [
          [
            { x: 10, y: 10 },
            { x: 50, y: 10 },
            { x: 50, y: 50 },
          ],
        ],
      },
      author: 'Ann',
      typeId,
      at: T0,
    },
    () => id,
  )
}

describe('apply to a new PDF', () => {
  it('replaces the condition list; Defaults seeded only for kinds the template lacks', () => {
    const { document, result } = applied(markupHistory().document, sections())
    const types = document.records.measurementTypes
    expect(types.some((t) => t.id === defaultMeasurementTypeId('measure-area'))).toBe(false)
    expect(types.some((t) => t.id === defaultMeasurementTypeId('measure-count'))).toBe(false)
    for (const kind of ['measure-polylength', 'measure-perimeter'] as const)
      expect(types.some((t) => t.id === defaultMeasurementTypeId(kind))).toBe(true)
    // Non-takeoff types are the PDF's own.
    expect(types.some((t) => t.id === defaultMeasurementTypeId('measure-length'))).toBe(true)
    expect(document.records.takeoffFolders.map((f) => f.name)).toEqual(['Concrete'])
    expect(result.added).toBeGreaterThan(0)
  })

  it('keeps a restyled Default as the template has it', () => {
    const template = { conditions: { folders: [], conditions: [blueDefaultArea()] } }
    const { document } = applied(markupHistory().document, template)
    const type = document.records.measurementTypes.find(
      (t) => t.id === defaultMeasurementTypeId('measure-area'),
    )
    expect(type?.style.strokeColor).toBe(BLUE)
  })

  it('carries the Measure to of a condition (pdf-fill-area.md, FA-4)', () => {
    const template = {
      conditions: {
        folders: [],
        conditions: [condition('measure-area', 'room', 'Rooms gross', { measureTo: 'centerline' })],
      },
    }
    expect(templateConditionsErrors(template.conditions)).toEqual([])
    const { document } = applied(markupHistory().document, template)
    const type = document.records.measurementTypes.find((t) => t.name === 'Rooms gross')
    expect(type?.measureTo).toBe('centerline')
  })

  it('replaces layers, statuses, list and Summary; adds headers, footers and scales', () => {
    const { document, result } = applied(markupHistory().document, sections())
    expect(document.layers.map((l) => l.id)).toEqual(['markups', 'review'])
    expect(document.markupStatuses.map((s) => s.id)).toEqual(['none', 'priced'])
    const list = document.records.markupsList
    expect(list.customColumns.map((c) => c.name)).toEqual(['Phase'])
    expect(list.filter.typeIds).toEqual(['slab'])
    expect(list.sort?.columnId).toBe('custom:phase')
    expect(list.groupBy).toBe('type')
    const summary = document.records.takeoffSummary
    // The zone set, the page and the condition the PDF does not have are dropped.
    expect(summary.breakdown).toEqual([{ kind: 'page' }])
    expect(summary.filter.conditionIds).toEqual(['slab'])
    expect(summary.filter.pageIds).toEqual([])
    expect(summary.filter.zoneIds).toEqual([])
    expect(document.records.takeoffViews.map((v) => v.name)).toEqual(['By phase'])
    expect(document.records.headerFooters.map((h) => h.name)).toEqual(['Job footer'])
    expect(document.records.savedScales).toHaveLength(1)
    expect(result.dropped).toBeGreaterThan(0)
  })

  it('keeps the field references of a field the PDF has (zones are its markups)', () => {
    const history = markupHistory()
    const document = structuredClone(history.document)
    document.records.fields.push({ id: 'floors', name: 'Floors', kind: 'choice', order: 0 })
    const { document: out } = applied(document, sections())
    expect(out.records.takeoffSummary.breakdown).toEqual([
      { kind: 'page' },
      { kind: 'field', fieldId: 'floors' },
    ])
    expect(out.records.takeoffSummary.filter.zoneIds).toEqual([
      { fieldId: 'floors', name: 'Level 1' },
    ])
  })
})

describe('apply to an existing PDF (merge)', () => {
  it('adds every section, then adds nothing and asks nothing the second time', () => {
    const history = markupHistory()
    // The setups differ from the PDF's: Replace them, so the second time asks nothing.
    const setups = templateClashes(
      history.document,
      conditionObjectsOf(fileSheetQuery(history.document)),
      sections(),
      ALL,
    )
    expect(setups.map((c) => c.what)).toEqual(['Markups List', 'Summary setup'])
    const first = merge(
      history,
      sections(),
      Object.fromEntries(setups.map((c) => [c.key, 'replace' as const])),
    )
    expect(first.counts.added).toBeGreaterThan(0)
    expect(history.document.records.takeoffFolders.map((f) => f.name)).toEqual(['Concrete'])
    // The PDF's Defaults stay (never deletes).
    expect(
      history.document.records.measurementTypes.some(
        (t) => t.id === defaultMeasurementTypeId('measure-area'),
      ),
    ).toBe(true)
    expect(
      templateClashes(
        history.document,
        conditionObjectsOf(fileSheetQuery(history.document)),
        sections(),
        ALL,
      ),
    ).toEqual([])
    const before = history.document
    const second = merge(history, sections())
    expect(second.counts.added + second.counts.replaced + second.counts.renamed).toBe(0)
    expect(second.summary).toBe('T added nothing new.')
    expect(second.outcome.status).toBe('no-change')
    expect(history.document).toStrictEqual(before)
  })

  it('a condition clash by id (a Default): Skip by default, Replace restyles its objects', () => {
    const history = markupHistory()
    const document = structuredClone(history.document)
    document.records.markups.push(area(document, defaultMeasurementTypeId('measure-area'), 'a1'))
    const start = new PdfHistory(document)
    const template = { conditions: { folders: [], conditions: [blueDefaultArea()] } }
    const [clash] = templateClashes(
      start.document,
      conditionObjectsOf(fileSheetQuery(start.document)),
      template,
      ['conditions'],
    )
    expect(clash).toMatchObject({ what: 'Condition', by: 'id', objects: 1 })
    expect(clash.choices).toEqual(['skip', 'replace'])
    // Skip.
    expect(merge(start, template, {}, ['conditions']).counts.skipped).toBe(1)
    expect(start.document.records.markups[0].style.strokeColor).not.toBe(BLUE)
    // Replace.
    const replaced = merge(start, template, { [clash.key]: 'replace' }, ['conditions'])
    expect(replaced.counts).toMatchObject({ replaced: 1, restyled: 1 })
    expect(start.document.records.markups[0].style.strokeColor).toBe(BLUE)
    expect(replaced.summary).toContain('1 object restyled')
    // One undo step.
    start.undo()
    expect(start.document.records.markups[0].style.strokeColor).not.toBe(BLUE)
  })

  it('a condition clash by name: Rename adds "Name (2)"; Replace keeps the PDF condition’s id', () => {
    const own = condition('measure-area', 'own-slab', '4″ slab')
    const document = structuredClone(markupHistory().document)
    document.records.measurementTypes.push(own)
    const template = {
      conditions: {
        folders: [],
        conditions: [condition('measure-area', 'slab', '4″ slab', { textSizePt: 14 })],
      },
    }
    const [clash] = templateClashes(
      document,
      conditionObjectsOf(fileSheetQuery(document)),
      template,
      ['conditions'],
    )
    expect(clash.by).toBe('name')
    expect(clash.choices).toEqual(['skip', 'replace', 'rename'])
    const renamed = new PdfHistory(structuredClone(document))
    merge(renamed, template, { [clash.key]: 'rename' }, ['conditions'])
    expect(
      renamed.document.records.measurementTypes
        .filter((t) => t.kind === 'measure-area')
        .map((t) => t.name),
    ).toContain('4″ slab (2)')
    const replaced = new PdfHistory(structuredClone(document))
    merge(replaced, template, { [clash.key]: 'replace' }, ['conditions'])
    const type = replaced.document.records.measurementTypes.find((t) => t.id === 'own-slab')
    expect(type?.textSizePt).toBe(14)
    expect(replaced.document.records.measurementTypes.some((t) => t.id === 'slab')).toBe(false)
  })

  it('layers and statuses: by id, then by name; Skip or Replace', () => {
    const document = structuredClone(markupHistory().document)
    document.layers.push({ id: 'mine', name: 'review', visible: true })
    const template = { layers: [{ id: 'review', name: 'Review', visible: false }] }
    const [clash] = templateClashes(
      document,
      conditionObjectsOf(fileSheetQuery(document)),
      template,
      ['layers'],
    )
    expect(clash).toMatchObject({ what: 'Layer', by: 'name', choices: ['skip', 'replace'] })
    const history = new PdfHistory(document)
    merge(history, template, { [clash.key]: 'replace' }, ['layers'])
    expect(history.document.layers.find((l) => l.id === 'mine')).toMatchObject({
      name: 'Review',
      visible: false,
    })
    const statuses = new PdfHistory(structuredClone(markupHistory().document))
    merge(statuses, { statuses: [{ id: 'accepted', name: 'OK' }] }, {}, ['statuses'])
    expect(statuses.document.markupStatuses.find((s) => s.id === 'accepted')?.name).toBe('Accepted')
  })

  it('Markups List: custom columns Skip or Rename; the layout only with Replace', () => {
    const document = structuredClone(markupHistory().document)
    document.records.markupsList.customColumns.push({ id: 'p', name: 'phase', kind: 'number' })
    const template = { markupsList: sections().markupsList! }
    const clashes = templateClashes(
      document,
      conditionObjectsOf(fileSheetQuery(document)),
      template,
      ['markupsList'],
    )
    expect(clashes.map((c) => [c.what, c.choices])).toEqual([
      ['Custom column', ['skip', 'rename']],
      ['Markups List', ['skip', 'replace']],
    ])
    const skipped = new PdfHistory(structuredClone(document))
    merge(skipped, template, {}, ['markupsList'])
    expect(skipped.document.records.markupsList.groupBy).toBe('subject')
    const replaced = new PdfHistory(structuredClone(document))
    merge(replaced, template, { [clashes[0].key]: 'rename', [clashes[1].key]: 'replace' }, [
      'markupsList',
    ])
    const list = replaced.document.records.markupsList
    expect(list.customColumns.map((c) => c.name)).toEqual(['phase', 'Phase (2)'])
    expect(list.groupBy).toBe('type')
    // The column and sort follow the renamed column; the type, layer and status the PDF lacks drop.
    const renamedId = list.customColumns[1].id
    expect(list.columns.map((c) => c.id)).toEqual(['subject', `custom:${renamedId}`])
    expect(list.sort?.columnId).toBe(`custom:${renamedId}`)
    expect(list.filter.typeIds).toEqual([])
    expect(list.filter.layerIds).toEqual([])
  })

  it('Takeoff Summary: views Skip or Rename; the setup only with Replace', () => {
    const document = structuredClone(markupHistory().document)
    document.records.takeoffViews.push({
      id: 'mine',
      name: 'By phase',
      setup: defaultTakeoffSummarySetup(),
    })
    const template = { takeoffSummary: sections().takeoffSummary! }
    const clashes = templateClashes(
      document,
      conditionObjectsOf(fileSheetQuery(document)),
      template,
      ['takeoffSummary'],
    )
    expect(clashes.map((c) => [c.what, c.choices])).toEqual([
      ['Summary view', ['skip', 'rename']],
      ['Summary setup', ['skip', 'replace']],
    ])
    const history = new PdfHistory(document)
    merge(history, template, { [clashes[0].key]: 'rename', [clashes[1].key]: 'replace' }, [
      'takeoffSummary',
    ])
    expect(history.document.records.takeoffViews.map((v) => v.name)).toEqual([
      'By phase',
      'By phase (2)',
    ])
    // The condition is not in this PDF (Conditions not ticked): dropped.
    expect(history.document.records.takeoffSummary.filter.conditionIds).toEqual([])
  })

  it('headers and footers by name: Skip or Replace; scales of the same ratio and units skipped', () => {
    const document = structuredClone(markupHistory().document)
    document.records.headerFooters.push({
      ...createHeaderFooter('own', 'job footer'),
      enabled: false,
    })
    document.records.savedScales.push({ ...SCALE, id: 'mine' })
    const template = { headerFooters: sections().headerFooters!, scales: sections().scales! }
    const clashes = templateClashes(
      document,
      conditionObjectsOf(fileSheetQuery(document)),
      template,
      ['headerFooters', 'scales'],
    )
    expect(clashes.map((c) => c.what)).toEqual(['Header or footer'])
    const history = new PdfHistory(document)
    const { counts } = merge(history, template, { [clashes[0].key]: 'replace' }, [
      'headerFooters',
      'scales',
    ])
    expect(history.document.records.headerFooters).toHaveLength(1)
    expect(history.document.records.headerFooters[0]).toMatchObject({ id: 'own', enabled: true })
    expect(history.document.records.savedScales).toHaveLength(1)
    expect(counts.skipped).toBe(1)
  })

  it('only the ticked sections', () => {
    const history = markupHistory()
    merge(history, sections(), {}, ['scales'])
    expect(history.document.records.takeoffFolders).toEqual([])
    expect(history.document.records.savedScales).toHaveLength(1)
  })
})

describe('Tool Chest sets', () => {
  const set = (name = 'Garage', tools: PdfToolSet['tools'] = []): PdfToolSet => ({
    id: 'set-1',
    name,
    tools,
  })
  it('adds by id, a taken name getting "Name 2"; applying twice adds nothing', () => {
    const chest = { ...emptyToolChest(), sets: [{ id: 'other', name: 'Garage', tools: [] }] }
    const once = applyTemplateToolSets(chest, [set()])
    expect(once.added).toBe(1)
    expect(once.chest.sets.map((s) => s.name)).toEqual(['Garage', 'Garage 2'])
    // The template's set again (still named Garage): the same tools, skipped without a row.
    const twice = applyTemplateToolSets(once.chest, [set()])
    expect(twice).toMatchObject({ added: 0, skipped: 1, clashes: [] })
    expect(twice.chest.sets.map((s) => s.name)).toEqual(['Garage', 'Garage 2'])
    expect(chest.sets).toHaveLength(1)
  })

  it('a set the chest has with other tools: Skip by default or Replace', () => {
    const chest = { ...emptyToolChest(), sets: [set('Mine')] }
    const source = markupHistory([testRectangle('box')]).document
    const tool = toolFromMarkups(source, ['box'], opts)
    if ('refusal' in tool) throw new Error(tool.refusal)
    const changed = set('Garage', [tool])
    const skipped = applyTemplateToolSets(chest, [changed])
    expect(skipped.clashes.map((c) => c.what)).toEqual(['Tool set'])
    expect(skipped.chest.sets[0].name).toBe('Mine')
    const replaced = applyTemplateToolSets(
      chest,
      [changed],
      new Map([[skipped.clashes[0].key, 'replace']]),
    )
    expect(replaced.chest.sets.map((s) => s.name)).toEqual(['Garage'])
    const empty = markupHistory().document
    expect(
      templateClashes(
        empty,
        conditionObjectsOf(fileSheetQuery(empty)),
        { toolSets: [changed] },
        ['toolSets'],
        chest,
      ),
    ).toHaveLength(1)
  })
})

describe('a PDF made from a template without Defaults uses the fallback types', () => {
  const template = { conditions: { folders: [], conditions: [slab({ folderId: undefined })] } }
  const fromTemplate = () => applied(markupHistory().document, template).document
  const areaType = (document: PdfDocument) =>
    fallbackMeasurementType(document.records.measurementTypes, 'measure-area')

  it('has no Default area; the fallback is the template’s condition', () => {
    const document = fromTemplate()
    expect(areaType(document)?.id).toBe('slab')
  })

  it('Bluebeam import maps an area to the fallback', () => {
    const document = fromTemplate()
    const raw = rawFile([
      rawPage([
        rawAnnotation({
          subtype: 'Polygon',
          intent: 'PolygonDimension',
          vertices: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 100 },
          ],
          measure: imperialMeasure(96),
        }),
      ]),
    ])
    const page = document.pages[0]
    raw.pages[0].pageIndex = page.sourceIndex
    const plan = planPdfImport(document, raw, { now: new Date(T1), newId: testId })
    const imported = applyPdfImport(document, finishPdfImport(plan, new Map()))
    const markup = imported.records.markups.find((m) => m.kind === 'measure-area')
    expect(markup && 'typeId' in markup && markup.typeId).toBe('slab')
    expect(pdfDocumentErrors(imported)).toEqual([])
  })

  it('paste between PDFs and chest stamps fall back for a Default they do not carry', () => {
    const other = markupHistory().document
    other.records.markups.push(area(other, defaultMeasurementTypeId('measure-area'), 'src'))
    const tool = toolFromMarkups(other, ['src'], opts)
    if ('refusal' in tool) throw new Error(tool.refusal)
    // A tool that does not carry the Default (a chest tool names the Default by id only).
    tool.measurementTypes = []
    const history = new PdfHistory(fromTemplate())
    const result = runPdfCommand(
      history,
      stampToolMutation(tool, { pageId: 'page-1', point: { x: 30, y: 30 } }, opts),
    )
    expect(result.status).toBe('committed')
    const stamped = history.document.records.markups.find((m) => m.kind === 'measure-area')
    expect(stamped && 'typeId' in stamped && stamped.typeId).toBe('slab')
    // Paste: the same adoption.
    const pasted = structuredClone(other.records.markups[0])
    const target = fromTemplate()
    adoptMeasurementTypes(target, [pasted], [])
    expect('typeId' in pasted && pasted.typeId).toBe('slab')
  })

  it('Convert to an area takes the fallback', () => {
    const document = fromTemplate()
    document.records.markups.push(testRectangle('r'))
    const history = new PdfHistory(document)
    const result = runPdfCommand(
      history,
      convertMarkupsMutation(
        ['r'],
        'measure-area',
        'convert',
        { style: () => defaultMeasurementType('measure-area').style, typeId: () => null },
        opts,
      ),
    )
    expect(result.status).toBe('committed')
    const converted = history.document.records.markups.find((m) => m.id === 'r')
    expect(converted && 'typeId' in converted && converted.typeId).toBe('slab')
  })
})

describe('Scales, Tool Chest sets and header/footer pages end to end (TPL-4)', () => {
  const footer = (pages: ReturnType<typeof createHeaderFooter>['pages'], extra = {}) => ({
    ...createHeaderFooter('hf', 'Job footer'),
    pages,
    ...extra,
  })

  it('saving: selected pages and label ranges become All pages; a number range stays', () => {
    const document = structuredClone(markupHistory().document)
    document.records.headerFooters = [
      { ...footer({ kind: 'selected' }), pageIds: ['page-2'] },
      { ...footer({ kind: 'range', text: 'A-101 - A-105' }), id: 'labels', name: 'Labels' },
      { ...footer({ kind: 'range', text: '1-2, 4' }), id: 'numbers', name: 'Numbers' },
    ]
    const { sections: taken, dropped } = templateSectionsFromPdf(document, ['headerFooters'])
    expect(taken.headerFooters!.map((setup) => setup.pages)).toEqual([
      { kind: 'all' },
      { kind: 'all' },
      { kind: 'range', text: '1-2, 4' },
    ])
    expect(taken.headerFooters!.every((setup) => setup.pageIds === undefined)).toBe(true)
    expect(dropped).toBe(2)
    expect(templateHeaderFooter(footer({ kind: 'all' })).pagesDropped).toBe(false)
  })

  it('applying: a range this PDF cannot read becomes All pages; margins fit its pages', () => {
    const pages = markupHistory().document.pages // the smaller page is 100 × 100 mm
    const wide = { top: 80, bottom: 12.7, left: 60, right: 12.7 }
    const fitted = fitTemplateHeaderFooter(
      footer({ kind: 'range', text: '1-7' }, { marginsMm: wide }),
      pages,
    )
    expect(fitted).toMatchObject({ pagesDropped: true, marginsFitted: true })
    expect(fitted.setup.pages).toEqual({ kind: 'all' })
    expect(fitted.setup.marginsMm).toEqual({ top: 50, bottom: 12.7, left: 50, right: 12.7 })
    expect(fitTemplateHeaderFooter(footer({ kind: 'range', text: '2' }), pages)).toMatchObject({
      pagesDropped: false,
      marginsFitted: false,
      setup: { pages: { kind: 'range', text: '2' } },
    })
  })

  it('a template whose margins and range do not fit a new PDF still applies', () => {
    const template = {
      headerFooters: [
        footer({ kind: 'range', text: '1-9' }, { marginsMm: { ...MARGINS, top: 120 } }),
      ],
      scales: [SCALE, { id: 'eighth', name: 'Site', ratio: 96, format: SCALE.format }],
    }
    const { document, result } = applied(markupHistory().document, template)
    expect(document.records.headerFooters[0]).toMatchObject({
      pages: { kind: 'all' },
      marginsMm: { top: 50 },
    })
    expect(document.records.savedScales.map((scale) => scale.id)).toEqual(['quarter', 'eighth'])
    expect(result).toMatchObject({ added: 3, dropped: 1 })
  })

  it('merging scales: same ratio and units skipped; other units or ratio added; ids kept when free', () => {
    const document = structuredClone(markupHistory().document)
    document.records.savedScales.push({ ...SCALE, id: 'quarter' })
    const metric = { id: 'quarter-m', ratio: 48, format: defaultMeasureFormat('metric') }
    const eighth = { id: 'quarter', ratio: 96, format: SCALE.format } // id taken: a new one
    const history = new PdfHistory(document)
    const { counts } = merge(history, { scales: [SCALE, metric, eighth] }, {}, ['scales'])
    expect(counts).toMatchObject({ added: 2, skipped: 1 })
    const scales = history.document.records.savedScales
    expect(scales.map((scale) => scale.ratio)).toEqual([48, 48, 96])
    expect(scales[1].id).toBe('quarter-m')
    expect(scales[2].id).not.toBe('quarter')
    expect(
      templateClashes(
        history.document,
        conditionObjectsOf(fileSheetQuery(history.document)),
        { scales: [SCALE, metric, eighth] },
        ['scales'],
      ),
    ).toEqual([])
  })

  it('Tool Chest sets: Replace takes the template name, "Name 2" when another set has it', () => {
    const mine: PdfToolSet = { id: 'set-1', name: 'Mine', tools: [] }
    const other: PdfToolSet = { id: 'other', name: 'Garage', tools: [] }
    const source = markupHistory([testRectangle('box')]).document
    const tool = toolFromMarkups(source, ['box'], opts)
    if ('refusal' in tool) throw new Error(tool.refusal)
    const template: PdfToolSet = { id: 'set-1', name: 'Garage', tools: [tool] }
    const chest = { ...emptyToolChest(), sets: [mine, other] }
    const [clash] = applyTemplateToolSets(chest, [template]).clashes
    const replaced = applyTemplateToolSets(chest, [template], new Map([[clash.key, 'replace']]))
    expect(replaced.chest.sets.map((s) => [s.id, s.name])).toEqual([
      ['set-1', 'Garage 2'],
      ['other', 'Garage'],
    ])
    expect(replaced.replaced).toBe(1)
    // Applied again: the same tools under the new name ask nothing.
    expect(applyTemplateToolSets(replaced.chest, [template])).toMatchObject({
      skipped: 1,
      clashes: [],
    })
  })
})

describe('templateSectionsFor (SG-9)', () => {
  it('leaves out the sections the store cannot take, with its reason', () => {
    const names = ['conditions', 'headerFooters', 'scales'] as const
    expect(templateSectionsFor(names, PROJECT_STORE_CAPABILITIES)).toEqual({
      taken: ['conditions', 'scales'],
      left: [{ section: 'headerFooters', reason: PROJECT_VIEW_MESSAGES.headerFooters }],
    })
    expect(templateSectionsFor(names, FILE_STORE_CAPABILITIES)).toEqual({
      taken: [...names],
      left: [],
    })
    expect(templateSectionsFor(names, null).taken).toEqual([...names])
  })
})
