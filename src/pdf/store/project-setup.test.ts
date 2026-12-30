/**
 * The project setup on the project document, and the register's pages: what the project document
 * holds round-trips, the rest is reported unsaved; the scroll's filters and order; page sizes read
 * once from a sheet file.
 */
import { describe, expect, it } from 'vitest'
import type { TakeoffChecklistState } from '../../guides/project-state'
import { reviseProjectDocument } from '../../persistence/project-document'
import type { PdfReader } from '../../integrations/pdf'
import {
  type ProjectDocument,
  projectDocumentErrors,
  readProjectDocument,
  serializeProjectDocument,
} from '../../persistence/project-document'
import { defaultMeasureFormat } from '../model/factory'
import { isDefaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import { countAs, hit, twoSheets } from '../visual-search/test-fixtures'
import {
  defaultProjectSetup,
  type ImportedSetup,
  mergeImportedSetup,
  projectDocumentSetupSource,
  projectSetupErrors,
  projectSetupFromProject,
  projectSheetSetupOfSetup,
  projectTakeoffOfSetup,
  projectWithSetup,
  setupOfView,
  withProjectChecklist,
  unsavedSetupParts,
} from './project-setup'
import type { ProjectSheetSetup } from './project-types'
import { cachedSheetPageInfo, projectRegister, scrollPages } from './project-pages'
import { fixtureProject, SHEETS, sha } from './project-test-fixtures'
import { storeFixture } from './test-fixtures'

/**
 * A setup holding every part: the store fixture's (conditions, folders, sets, a second layer), a
 * saved Visual Search and its count condition, a saved scale, a palette, the guide state, an
 * edited Default type and a markup type (project schema 30).
 */
function fullSetup(): ProjectSheetSetup {
  const setup = structuredClone(setupOfView(storeFixture().document))
  const counted = countAs(twoSheets(), [hit(0, 100, 100)]).history.document
  const duplex = counted.records.measurementTypes.find((type) => type.id === 'duplex')!
  setup.records.measurementTypes.push(structuredClone(duplex))
  setup.records.visualSearches = structuredClone(counted.records.visualSearches)
  setup.records.savedScales = [
    { id: 'saved-1', ratio: 48, format: defaultMeasureFormat('imperial') },
  ]
  setup.colorPalettes = [{ id: 'palette-1', name: 'Trades', colors: [{ color: '#112233' }] }]
  // The project's list of guides (project schema 31): only a project's state holds one.
  setup.records.guides = {
    used: [{ guideId: 'guide-concrete', discipline: 'concrete', addedAt: '2026-10-27T00:00:00Z' }],
    projectLayers: [
      {
        guideId: 'guide-concrete',
        discipline: 'concrete',
        added: [],
        overrides: [{ id: 'CON-8', off: true }],
      },
    ],
  }
  const index = setup.records.measurementTypes.findIndex(isDefaultMeasurementType)
  const type = setup.records.measurementTypes[index]!
  setup.records.measurementTypes[index] = { ...type, name: `${type.name} (ours)` }
  setup.records.markupTypes = [
    {
      id: 'mt-1',
      kind: 'polygon',
      name: 'Wet area',
      style: { fillColor: '#00aa00', opacity: 0.25, fillOpacity: 0.25 },
    },
  ]
  return setup
}

/** A setup source over a project in memory (the app's compare-and-swap, always saved). */
function memoryProject(project: ProjectDocument = fixtureProject()) {
  const held = { project }
  const source = projectDocumentSetupSource({
    project: () => held.project,
    async save(next) {
      expect(projectDocumentErrors(next)).toEqual([])
      held.project = next
      return 'saved'
    },
  })
  return { held, source }
}

describe('the project setup on the project document', () => {
  it('round-trips conditions, folders, sets, the Summary, the list and statuses', () => {
    const { document } = storeFixture()
    const setup = setupOfView(document)
    expect(projectSetupErrors(setup)).toEqual([])
    const project = fixtureProject()
    const takeoff = projectTakeoffOfSetup(setup, project)
    const back = projectSetupFromProject({ ...project, takeoff })
    expect(back.records.takeoffFolders).toEqual(setup.records.takeoffFolders)
    expect(back.records.takeoffSummary).toEqual(setup.records.takeoffSummary)
    expect(back.records.markupsList).toEqual(setup.records.markupsList)
    expect(back.markupStatuses).toEqual(setup.markupStatuses)
    // The second layer is the sheet setup's (project schema 23).
    expect(projectSheetSetupOfSetup(setup)).toEqual({ layers: setup.layers })
    expect(projectSheetSetupOfSetup(defaultProjectSetup())).toBeUndefined()
    expect(unsavedSetupParts(setup)).toEqual([])
    expect(unsavedSetupParts(defaultProjectSetup())).toEqual([])
  })

  it('writes every part and reads it back from a new source over the saved project (schema 23, 30)', async () => {
    const setup = fullSetup()
    expect(projectSetupErrors(setup)).toEqual([])
    const { held, source } = memoryProject()
    expect(source.read().setupRevision).toBe(0)
    expect(await source.write(setup, 3)).toBe('saved')
    const saved = held.project
    expect(saved.setupRevision).toBe(3)
    expect(Object.keys(saved.sheetSetup!).sort()).toEqual([
      'colorPalettes',
      'layers',
      'markupTypes',
      'measurementTypes',
      'savedScales',
      'visualSearches',
    ])
    expect(saved.guides).toEqual(setup.records.guides)
    expect(source.read().setup).toBe(setup)
    expect(source.unsaved()).toEqual([])
    // Stored and read back as the library does, then read by a new source.
    const read = readProjectDocument(JSON.parse(serializeProjectDocument(saved)))
    expect(read.status).toBe('read')
    if (read.status !== 'read') return
    const back = memoryProject(read.document).source.read()
    expect(back.setupRevision).toBe(3)
    const sorted = (types: readonly PdfMeasurementType[]) =>
      [...types].sort((a, b) => a.id.localeCompare(b.id))
    expect(sorted(back.setup.records.measurementTypes)).toEqual(
      sorted(setup.records.measurementTypes),
    )
    expect({ ...back.setup, records: { ...back.setup.records, measurementTypes: [] } }).toEqual({
      ...setup,
      records: { ...setup.records, measurementTypes: [] },
    })
  })

  it('refuses an invalid setup before saving it', async () => {
    const { held, source } = memoryProject()
    const before = held.project
    const setup = fullSetup()
    setup.layers = [...setup.layers, { ...setup.layers[0]!, id: 'twin' }]
    await expect(source.write(setup, 1)).rejects.toThrow(/repeated/)
    expect(held.project).toBe(before)
  })

  it('names the parts a file holds that the project document does not', () => {
    const setup = defaultProjectSetup()
    setup.records.formValues = { name: 'x' }
    expect(unsavedSetupParts(setup)).toEqual(['form values'])
  })
})

describe('a received volume’s imported setup (PS-6, PS-7)', () => {
  const imported = (setup: ProjectSheetSetup, more: Partial<ImportedSetup> = {}) => ({
    layers: setup.layers,
    markupStatuses: setup.markupStatuses,
    customColumns: setup.records.markupsList.customColumns,
    missingConditions: [],
    ...more,
  })

  it('adds what the project lacks by id, never overwrites, frees a taken name', () => {
    const project = projectWithSetup(fixtureProject(), fullSetup())
    const before = projectSetupFromProject(project)
    expect(mergeImportedSetup(project, imported(before))).toBeNull()
    const condition = {
      ...before.records.measurementTypes.find((type) => type.id === 'duplex')!,
      id: 'placeholder-1',
      folderId: 'missing-conditions',
    }
    const merged = mergeImportedSetup(
      project,
      imported(before, {
        layers: [
          { ...before.layers[0]!, name: 'Renamed', visible: false },
          { id: 'imported-layer', name: before.layers[0]!.name, visible: true },
        ],
        markupStatuses: [...before.markupStatuses, { id: 'checked', name: 'Checked by GC' }],
        customColumns: [{ id: 'col-1', name: 'Trade', kind: 'text' }],
        missingConditions: [condition],
        missingConditionsFolder: {
          id: 'missing-conditions',
          name: 'Missing conditions',
          parentId: null,
          order: 99,
        },
      }),
    )!
    expect(projectDocumentErrors(merged)).toEqual([])
    const after = projectSetupFromProject(merged)
    expect(after.layers[0]).toEqual(before.layers[0])
    expect(after.layers.at(-1)).toEqual({
      id: 'imported-layer',
      name: `${before.layers[0]!.name} (2)`,
      visible: true,
    })
    expect(after.markupStatuses.at(-1)).toEqual({ id: 'checked', name: 'Checked by GC' })
    expect(merged.takeoff!.statuses).toEqual(after.markupStatuses)
    expect(after.records.markupsList.customColumns).toEqual([
      { id: 'col-1', name: 'Trade', kind: 'text' },
    ])
    expect(after.records.markupsList.columns.at(-1)).toEqual({ id: 'custom:col-1', widthPx: null })
    expect(after.records.takeoffFolders.map((folder) => folder.id)).toContain('missing-conditions')
    expect(after.records.measurementTypes.at(-1)).toMatchObject({
      id: 'placeholder-1',
      name: `${condition.name} (2)`,
    })
    // What the project had is unchanged.
    expect(after.records.visualSearches).toEqual(before.records.visualSearches)
    expect(merged.setupRevision).toBe(project.setupRevision)
  })
})

describe('the register’s pages', () => {
  it('filters by discipline, issue, revision and sheet; orders by register or discipline', () => {
    const register = projectRegister(fixtureProject())
    const ids = (filter: Parameters<typeof scrollPages>[1]) =>
      scrollPages(register, filter).map((page) => page.sheet.id)
    expect(ids({})).toEqual([SHEETS.a, SHEETS.s, SHEETS.m])
    expect(ids({ disciplines: ['mechanical', 'architectural'] })).toEqual([SHEETS.a, SHEETS.m])
    expect(ids({ issueIds: ['bulletin-1'] })).toEqual([SHEETS.s])
    expect(ids({ revisions: [' 1 '] })).toEqual([SHEETS.s])
    expect(ids({ sheetIds: [SHEETS.m] })).toEqual([SHEETS.m])
    const project = fixtureProject()
    project.sheets!.reverse()
    expect(
      scrollPages(projectRegister(project), { order: 'discipline' }).map((p) => p.sheet.number),
    ).toEqual(['A-101', 'S-201', 'M-301'])
    expect(register.page('page-2-old')).toMatchObject({ current: false, revisionIndex: 0 })
    expect(register.revisions(SHEETS.s).map((page) => page.revision.pageId)).toEqual([
      'page-2-old',
      'page-2',
    ])
  })

  it('reads a sheet file’s page size once and keeps it', async () => {
    let reads = 0
    const reader = {
      page: async () => {
        reads++
        return { pageIndex: 0, label: '1', widthMm: 420, heightMm: 297, rotation: 90 }
      },
    } as unknown as PdfReader
    const source = cachedSheetPageInfo({ readerOf: () => null, load: async () => reader })
    expect(source.pageInfo(sha(1))).toBeNull()
    expect(await source.readPageInfo!(sha(1))).toEqual({
      widthMm: 420,
      heightMm: 297,
      rotation: 90,
    })
    expect(await source.readPageInfo!(sha(1))).toEqual({
      widthMm: 420,
      heightMm: 297,
      rotation: 90,
    })
    expect(source.pageInfo(sha(1))).toEqual({ widthMm: 420, heightMm: 297, rotation: 90 })
    expect(reads).toBe(1)
    const none = cachedSheetPageInfo({ readerOf: () => null })
    expect(await none.readPageInfo!(sha(2))).toBeNull()
  })
})

/** A checklist with one item of `status` (the agent's resolve_checklist_item moves it). */
const checklist = (status: 'open' | 'found'): TakeoffChecklistState => ({
  items: [{ id: 'concrete:CON-1', discipline: 'concrete', entryId: 'CON-1', status }],
  guideVersions: [
    { discipline: 'concrete', starterId: 'concrete', recordedAt: '2026-10-30T00:00:00Z' },
  ],
})

/**
 * RY4: a project in a library with compare-and-swap on its revision, and a setup source over the
 * tab's copy of it (`project()`), reading the stored one again after a conflict (`latest`).
 */
function casProject(project: ProjectDocument = fixtureProject()) {
  const library = { stored: project }
  let copy = project
  let adjusted = 0
  const saves: string[] = []
  const source = projectDocumentSetupSource({
    project: () => copy,
    async save(next, base = copy) {
      saves.push(base.revisionId)
      if (base.revisionId !== library.stored.revisionId) return 'conflict'
      expect(projectDocumentErrors(next)).toEqual([])
      library.stored = copy = next
      return 'saved'
    },
    latest: async () => library.stored,
    adjusted: () => {
      adjusted++
    },
  })
  return { library, source, saves, adjusted: () => adjusted }
}

describe('a setup save over another writer’s project step (RY4)', () => {
  it('rebases and saves once more when only the phase, checklist or register moved', async () => {
    const start = reviseProjectDocument(fixtureProject(), (draft) => {
      draft.guides = { checklist: checklist('open') }
    })
    const { library, source, saves, adjusted } = casProject(start)
    const setup = structuredClone(source.read().setup)
    setup.layers = [...setup.layers, { ...setup.layers[0]!, id: 'mine', name: 'Mine' }]
    // Another writer's steps (`SetEditor.commit`: set_phase, resolve_checklist_item, intake).
    library.stored = reviseProjectDocument(library.stored, (draft) => {
      draft.phase = 'CD100'
      draft.guides = { checklist: checklist('found') }
      draft.issues = [
        ...(draft.issues ?? []),
        { id: 'i-9', name: 'ASI-9', date: '2026-10-30', documentIds: [] },
      ]
    })
    expect(await source.write(setup, 1)).toBe('saved')
    expect(saves).toHaveLength(2)
    const saved = library.stored
    expect(saved.phase).toBe('CD100')
    expect(saved.issues?.map((issue) => issue.id)).toContain('i-9')
    // The agent's checklist stays; the tab's setup edit is saved.
    expect(saved.guides?.checklist?.items[0]?.status).toBe('found')
    expect(projectSetupFromProject(saved).layers.map((layer) => layer.id)).toContain('mine')
    expect(source.read().setup.records.guides?.checklist?.items[0]?.status).toBe('found')
    expect(adjusted()).toBe(1)
  })

  it('stays a conflict when another writer changed the setup (no “keep mine”)', async () => {
    const { library, source, saves } = casProject()
    const setup = structuredClone(source.read().setup)
    setup.layers = [...setup.layers, { ...setup.layers[0]!, id: 'mine', name: 'Mine' }]
    library.stored = reviseProjectDocument(library.stored, (draft) => {
      draft.setupRevision = 5
    })
    const before = library.stored
    expect(await source.write(setup, 1)).toBe('conflict')
    expect(saves).toHaveLength(1)
    expect(library.stored).toBe(before)
  })

  it('without a way to read the project again, a conflict is a conflict', async () => {
    const held = { project: fixtureProject() }
    const source = projectDocumentSetupSource({
      project: () => held.project,
      save: async () => 'conflict',
    })
    expect(await source.write(source.read().setup, 1)).toBe('conflict')
  })

  it('never writes an older copy of the project’s checklist back', () => {
    const project = reviseProjectDocument(fixtureProject(), (draft) => {
      draft.guides = { checklist: checklist('found') }
    })
    const stale = projectSetupFromProject(
      reviseProjectDocument(project, (draft) => {
        draft.guides = { checklist: checklist('open') }
      }),
    )
    const kept = withProjectChecklist(stale, project)
    expect(kept.records.guides?.checklist?.items[0]?.status).toBe('found')
    expect(withProjectChecklist(kept, project)).toBe(kept)
    const none = withProjectChecklist(stale, fixtureProject())
    expect(none.records.guides).toBeUndefined()
  })
})
