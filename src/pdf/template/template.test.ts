import { describe, expect, it } from 'vitest'
import {
  LibraryRepository,
  type StorageLike,
  type WriterLocks,
} from '../../persistence/library-store'
import {
  createTemplateDocument,
  TEMPLATE_SCHEMA_VERSION,
} from '../../persistence/template-document'
import { type PdfHistory, runPdfCommand } from '../commands/history'
import { addConditionMutation, addTakeoffFolderMutation } from '../commands/takeoff'
import { markupHistory, T0, testId } from '../commands/test-fixtures'
import { defaultMeasureFormat } from '../model/factory'
import { createHeaderFooter } from '../model/header-footer'
import { defaultMeasurementTypeId, defaultMeasurementTypes } from '../model/measurement-type'
import type { PdfCondition } from '../model/takeoff-tree'
import { PDF_TAKEOFF_PREFERENCE_KEY } from '../takeoff/preferences'
import { toolFromMeasurementType } from '../tool-chest/capture'
import { PDF_TOOL_CHEST_KEY, PDF_TOOL_CHEST_VERSION } from '../tool-chest/model'
import { readToolChest, writeToolChest } from '../tool-chest/store'
import {
  asConditionTemplate,
  conditionSetOfTemplate,
  createPdfTemplate,
  readTemplateDocument,
  templateAssetIds,
  templateDocumentErrors,
  templateFromConditionSet,
  templateSectionsErrors,
  templateSectionsFromPdf,
  TEMPLATE_SECTIONS,
  updateTemplateSections,
} from './model'
import { moveLegacyConditionTemplates } from './move'
import { PdfTemplateStore } from './store'

const opts = { newId: testId, now: T0 }

class MemoryStorage implements StorageLike {
  data = new Map<string, string>()
  getItem(key: string) {
    return this.data.get(key) ?? null
  }
  setItem(key: string, value: string) {
    this.data.set(key, value)
  }
}
function serialLocks(): WriterLocks {
  let tail: Promise<unknown> = Promise.resolve()
  return {
    request<T>(_name: string, callback: () => Promise<T>): Promise<T> {
      const run = tail.then(callback, callback)
      tail = run.catch(() => {})
      return run
    },
  }
}
const library = () => new LibraryRepository(new MemoryStorage(), serialLocks())

/** A PDF with Concrete › 4″ slab and a top-level Doors condition. */
function source(): PdfHistory {
  const history = markupHistory()
  let concrete = ''
  runPdfCommand(
    history,
    addTakeoffFolderMutation('Concrete', null, { ...opts, onAdded: (id) => (concrete = id) }),
  )
  runPdfCommand(
    history,
    addConditionMutation({ kind: 'measure-area', name: '4″ slab', folderId: concrete }, opts),
  )
  runPdfCommand(
    history,
    addConditionMutation({ kind: 'measure-count', name: 'Doors', folderId: null }, opts),
  )
  return history
}
const scale = (id = 's1') => ({
  id,
  name: '1/4″ = 1′-0″',
  ratio: 48,
  format: defaultMeasureFormat('imperial'),
})

describe('the template document (TPL-1)', () => {
  it('takes every section from a PDF and validates as a whole', () => {
    const document = source().document
    const set = {
      id: 'set-1',
      name: 'Mine',
      tools: [toolFromMeasurementType(defaultMeasurementTypes()[0], opts)],
    }
    const { sections, dropped } = templateSectionsFromPdf(document, TEMPLATE_SECTIONS, [set])
    expect(dropped).toBe(0)
    // Conditions: the whole list, Defaults included (T4), in panel order.
    expect(sections.conditions?.conditions.map((c) => c.name)).toContain('4″ slab')
    expect(sections.conditions?.conditions.some((c) => c.id.startsWith('default-'))).toBe(true)
    expect(sections.conditions?.folders.map((f) => f.name)).toEqual(['Concrete'])
    expect(sections.layers).toEqual(document.layers)
    expect(sections.statuses).toEqual(document.markupStatuses)
    expect(sections.toolSets).toEqual([set])
    expect(sections.scales).toEqual(document.records.savedScales)
    const template = createPdfTemplate({
      name: ' Garage takeoff ',
      description: 'Ours',
      sections: { ...sections, scales: [scale()] },
    })
    expect(template).toMatchObject({
      name: 'Garage takeoff',
      kind: 'template',
      parentRevisionId: null,
    })
    expect(template.assetIds).toBeUndefined()
    expect(templateDocumentErrors(template)).toEqual([])
    expect(readTemplateDocument(JSON.parse(JSON.stringify(template)))).toEqual({
      status: 'read',
      document: template,
    })
  })

  it('holds Defaults restyled, or leaves them out (T4); refuses types that are not conditions', () => {
    const conditions = source().document.records.measurementTypes.filter((t) =>
      ['measure-area', 'measure-count'].includes(t.kind),
    ) as PdfCondition[]
    const restyled = conditions.map((c) =>
      c.id === defaultMeasurementTypeId('measure-area') ? { ...c, name: 'Slab default' } : c,
    )
    const withDefaults = createPdfTemplate({
      name: 'A',
      sections: {
        conditions: {
          folders: [],
          conditions: restyled.map(({ folderId: _, ...c }) => c),
        },
      },
    })
    expect(templateDocumentErrors(withDefaults)).toEqual([])
    const without = templateFromConditionSet('B', {
      folders: [],
      conditions: [conditions.find((c) => c.name === 'Doors')!],
    })
    expect(templateDocumentErrors(without)).toEqual([])
    const notCondition = createPdfTemplate({
      name: 'C',
      sections: {
        conditions: {
          folders: [],
          conditions: [
            defaultMeasurementTypes().find((t) => t.kind === 'measure-angle'),
          ] as never[],
        },
      },
    })
    expect(templateDocumentErrors(notCondition)).toEqual([
      'Conditions holds a type that is not a condition.',
    ])
    const twice = createPdfTemplate({
      name: 'D',
      sections: {
        conditions: {
          folders: [],
          conditions: [
            ...without.sections.conditions!.conditions,
            { ...without.sections.conditions!.conditions[0], id: 'other' },
          ],
        },
      },
    })
    expect(templateDocumentErrors(twice).join(' ')).toMatch(/repeats the measure-count type name/)
  })

  it('refuses the whole template for one invalid section, unknown sections, none, a newer version', () => {
    const good = createPdfTemplate({ name: 'T', sections: { scales: [scale()] } })
    expect(
      templateDocumentErrors({ ...good, sections: { ...good.sections, layers: [{ id: 'l' }] } })
        .length,
    ).toBeGreaterThan(0)
    expect(templateDocumentErrors({ ...good, sections: { notes: [] } })).toContain(
      'A template has unknown sections: notes.',
    )
    expect(templateDocumentErrors({ ...good, sections: {} })).toContain(
      'A template needs at least one section.',
    )
    expect(
      readTemplateDocument({ ...good, templateSchemaVersion: TEMPLATE_SCHEMA_VERSION + 1 }),
    ).toMatchObject({
      status: 'refused',
      code: 'unsupported',
    })
    expect(readTemplateDocument({ ...good, sections: { layers: [] } })).toMatchObject({
      status: 'refused',
      code: 'invalid',
    })
    const headers = [
      {
        ...createHeaderFooter('h1', 'Stamp'),
        pages: { kind: 'selected' as const },
        pageIds: ['p'],
      },
    ]
    expect(templateDocumentErrors({ ...good, sections: { headerFooters: headers } })).toContain(
      'A template’s headers and footers cannot name pages.',
    )
  })

  it('validates saved scales with the PDF’s own validator (TPL-S)', () => {
    const errors = (scales: unknown) => templateSectionsErrors({ scales })
    expect(errors([scale(), { ...scale('s2'), name: undefined }])).toEqual([])
    expect(errors([scale(), scale()]).join(' ')).toMatch(/repeats/)
    expect(errors([{ ...scale(), ratio: 0 }]).length).toBeGreaterThan(0)
    expect(errors([{ ...scale(), format: {} }]).length).toBeGreaterThan(0)
    expect(errors([{ ...scale(), extra: 1 }]).join(' ')).toMatch(/unsupported/)
  })

  it('drops references to what the template does not hold, and counts them', () => {
    const document = structuredClone(source().document)
    const records = document.records
    records.markupsList.filter.pageIds = ['page-1']
    records.markupsList.filter.layerIds = ['markups', 'gone']
    records.takeoffSummary.filter.pageIds = ['page-1']
    records.takeoffSummary.filter.conditionIds = [records.measurementTypes.at(-1)!.id]
    records.headerFooters = [
      { ...createHeaderFooter('h1', 'Stamp'), pages: { kind: 'selected' }, pageIds: ['page-1'] },
    ]
    const { sections, dropped } = templateSectionsFromPdf(document, [
      'markupsList',
      'takeoffSummary',
      'headerFooters',
    ])
    // Page filters (2), a layer the template does not hold (1), a condition it does not hold (1),
    // the header on selected pages (1).
    expect(dropped).toBe(5)
    expect(sections.markupsList?.filter).toMatchObject({ pageIds: [], layerIds: ['markups'] })
    expect(sections.takeoffSummary?.setup.filter).toMatchObject({ pageIds: [], conditionIds: [] })
    expect(sections.headerFooters?.[0]).toMatchObject({ pages: { kind: 'all' } })
    expect(sections.headerFooters?.[0].pageIds).toBeUndefined()
    expect(templateDocumentErrors(createPdfTemplate({ name: 'T', sections }))).toEqual([])
    // With the Conditions section the condition filter stays.
    expect(
      templateSectionsFromPdf(document, ['conditions', 'takeoffSummary']).sections.takeoffSummary
        ?.setup.filter.conditionIds,
    ).toEqual([records.measurementTypes.at(-1)!.id])
  })

  it('Update template replaces the sections given and keeps the others, as a new revision', () => {
    const template = createPdfTemplate({ name: 'T', sections: { scales: [scale()] } })
    const layers = [{ id: 'l1', name: 'Takeoff', visible: true }]
    const next = updateTemplateSections(template, { layers }, { description: ' New ' })
    expect(next.sections).toEqual({ scales: [scale()], layers })
    expect(next).toMatchObject({ description: 'New', parentRevisionId: template.revisionId })
    expect(next.revisionId).not.toBe(template.revisionId)
    expect(template.sections.layers).toBeUndefined()
  })

  it('names the files of its tool sets; leaves Defaults out of the TO-4 condition set', () => {
    const tool = {
      id: 't',
      name: 'Pic',
      kind: 'markups',
      markups: [{ kind: 'image', geometry: { assetId: 'a'.repeat(64) } }],
    }
    expect(
      templateAssetIds({ toolSets: [{ id: 's', name: 'S', tools: [tool as never] }] }),
    ).toEqual(['a'.repeat(64)])
    const all = templateSectionsFromPdf(source().document, ['conditions']).sections
    const template = createPdfTemplate({ name: 'All', sections: all })
    const set = conditionSetOfTemplate(template)!
    expect(set.conditions.map((c) => c.name)).toEqual(['4″ slab', 'Doors'])
    expect(asConditionTemplate(template)).toMatchObject({ id: template.documentId, name: 'All' })
    expect(
      asConditionTemplate(createPdfTemplate({ name: 'S', sections: { scales: [scale()] } })),
    ).toBeNull()
  })
})

describe('the move of the Tool Chest’s condition templates (TPL-1)', () => {
  const legacy = () => {
    const storage = new MemoryStorage()
    const set = templateSectionsFromPdf(source().document, ['conditions']).sections.conditions!
    const conditions = set.conditions.filter((c) => !c.id.startsWith('default-'))
    storage.setItem(
      PDF_TOOL_CHEST_KEY,
      JSON.stringify({
        version: PDF_TOOL_CHEST_VERSION,
        sets: [{ id: 's', name: 'Mine', tools: [] }],
        conditionTemplates: [
          { id: 'old-1', name: 'Concrete', folders: set.folders, conditions },
          {
            id: 'old-2',
            name: 'Doors',
            folders: [],
            conditions: [{ ...conditions[1], folderId: undefined }].map(
              ({ folderId: _, ...c }) => c,
            ),
          },
        ],
      }),
    )
    storage.setItem(
      PDF_TAKEOFF_PREFERENCE_KEY,
      JSON.stringify({ version: 1, hiddenQuantities: [3], newPdfTemplateId: 'old-2' }),
    )
    return storage
  }

  it('moves them into the library with the default, then takes them out; once only', async () => {
    const storage = legacy()
    const repository = library()
    const moved = await moveLegacyConditionTemplates({ library: repository, storage })
    expect(moved).toMatchObject({ status: 'moved', count: 2 })
    const { templates, defaultId } = await repository.readTemplates()
    expect(templates.map((t) => t.name)).toEqual(['Concrete', 'Doors'])
    expect(templates.every((t) => !['old-1', 'old-2'].includes(t.documentId))).toBe(true)
    expect(defaultId).toBe(templates[1].documentId)
    for (const t of templates) expect(readTemplateDocument(t).status).toBe('read')
    expect(Object.keys(templates[0].sections)).toEqual(['conditions'])
    expect(JSON.parse(storage.getItem(PDF_TOOL_CHEST_KEY)!)).toEqual({
      version: PDF_TOOL_CHEST_VERSION,
      sets: [{ id: 's', name: 'Mine', tools: [] }],
    })
    expect(JSON.parse(storage.getItem(PDF_TAKEOFF_PREFERENCE_KEY)!)).toEqual({
      version: 1,
      hiddenQuantities: [3],
    })
    expect(await moveLegacyConditionTemplates({ library: repository, storage })).toEqual({
      status: 'none',
    })
    expect((await repository.readTemplates()).templates).toHaveLength(2)
  })

  it('leaves the chest and the preference untouched when the library refuses the write', async () => {
    const storage = legacy()
    const before = new Map(storage.data)
    const repository = library()
    const refusing = {
      ready: repository.ready,
      writable: true,
      addTemplates: async () => {
        throw new Error('Quota')
      },
    }
    expect(await moveLegacyConditionTemplates({ library: refusing, storage })).toEqual({
      status: 'failed',
      message: 'Quota',
    })
    expect(storage.data).toEqual(before)
  })

  it('keeps unmoved templates through chest writes until the move', async () => {
    const storage = legacy()
    const chest = readToolChest(storage)
    expect(chest).toEqual({
      version: PDF_TOOL_CHEST_VERSION,
      sets: [{ id: 's', name: 'Mine', tools: [] }],
    })
    writeToolChest({ ...chest, sets: [] }, storage)
    const stored = JSON.parse(storage.getItem(PDF_TOOL_CHEST_KEY)!)
    expect(stored.version).toBe(PDF_TOOL_CHEST_VERSION)
    expect(stored.sets).toEqual([])
    expect(stored.conditionTemplates.map((t: { id: string }) => t.id)).toEqual(['old-1', 'old-2'])
    // The move still finds them in the chest.
    const moved = await moveLegacyConditionTemplates({ library: library(), storage })
    expect(moved).toMatchObject({ status: 'moved', count: 2 })
    expect(JSON.parse(storage.getItem(PDF_TOOL_CHEST_KEY)!)).toEqual({
      version: PDF_TOOL_CHEST_VERSION,
      sets: [],
    })
  })
})

describe('the template store (TPL-1)', () => {
  it('moves first, then creates, updates, renames, duplicates, defaults and trashes', async () => {
    const repository = library()
    const store = new PdfTemplateStore(repository, { legacy: new MemoryStorage() })
    expect((await store.load()).templates).toEqual([])
    const created = await store.create({ name: 'Garage', sections: { scales: [scale()] } })
    expect(store.get().templates.map((t) => t.name)).toEqual(['Garage'])
    await expect(
      store.create({ name: 'Bad', sections: { layers: [{ id: 'l' }] as never } }),
    ).rejects.toMatchObject({ code: 'invalid' })
    const layers = [{ id: 'l1', name: 'Takeoff', visible: true }]
    const updated = await store.updateSections(created.documentId, { layers })
    expect(store.template(created.documentId)?.sections).toEqual({ scales: [scale()], layers })
    expect(updated.parentRevisionId).toBe(created.revisionId)
    await store.rename(created.documentId, 'Garage A')
    const copy = await store.duplicate(created.documentId)
    expect(store.get().templates.map((t) => t.name)).toEqual(['Garage A', 'Garage A copy'])
    await store.setDefault(copy.documentId)
    expect(store.defaultTemplate()?.documentId).toBe(copy.documentId)
    await store.trash(copy.documentId)
    expect(store.get()).toMatchObject({ defaultId: null })
    expect(store.get().templates.map((t) => t.documentId)).toEqual([created.documentId])
  })

  it('skips templates it cannot read', async () => {
    const repository = library()
    // A template whose sections this build refuses (an envelope the library accepts).
    await repository.saveTemplate(
      createTemplateDocument({ name: 'Broken', sections: { layers: [{ id: 'x' }] } }),
      null,
    )
    const store = new PdfTemplateStore(repository)
    expect(await store.load()).toMatchObject({ templates: [], unreadable: 1 })
  })

  it('exports and imports a template’s .auxx with its files; a second import gets a new id', async () => {
    const files = new Map<string, { bytes: Uint8Array; mime: string }>()
    const assets = {
      put: async (bytes: Uint8Array, mime: string) => {
        const { sha256Hex } = await import('../../persistence/asset-store')
        files.set(await sha256Hex(bytes), { bytes, mime })
      },
      bytes: async (id: string) => files.get(id) ?? null,
    }
    const source = new PdfTemplateStore(library())
    const template = await source.create({ name: 'Garage', sections: { scales: [scale()] } })
    const bytes = await source.exportAuxx(template.documentId, assets)
    const target = new PdfTemplateStore(library())
    const first = await target.importAuxx(bytes, assets)
    expect(first).toMatchObject({ template: { documentId: template.documentId }, missing: 0 })
    const second = await target.importAuxx(bytes, assets)
    expect(second.template.documentId).not.toBe(template.documentId)
    expect(target.get().templates).toHaveLength(2)
  })
})
