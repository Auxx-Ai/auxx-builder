/**
 * Fixtures of the project index's tests: a richer takeoff than the store's two pages, as one PDF
 * document (`richTakeoffDocument`), and any single document as a project whose register has one
 * sheet per page, every sheet stored with its records and summary and nothing loaded
 * (`projectOfDocument`), for the parity of every primitive with the file query and for the
 * synthetic measurements.
 *
 * The rich takeoff, per page: two choice fields with zones that overlap the objects (`phases`, and
 * `levels` whose Typical brings Repeat ×3), an edge field (`edges`, several as tags) tagging a Linear's segments, a Slab
 * area with a hole and depth and waste, a Wall polylength with an arc, a height and edge tags, a
 * Footing drawn as a band, an Edge perimeter from the outer loop, a sized count of posts with marks,
 * a length, a pen stroke, a highlight and a note; a hand value, a custom number column and a formula
 * column; page `p3` has a scale region at another scale.
 */
import { plainNoteGeometry } from '../model/note'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { projectSheetsDocumentId } from '../../shell/project-sheets-route'
import { runPdfCommand } from '../commands/history'
import { addConditionMutation, addTakeoffFolderMutation } from '../commands/takeoff'
import { markupHistory, T0, testMarkup, testZone } from '../commands/test-fixtures'
import { PDF_SCHEMA_VERSION, type PdfDocument, type PdfPage } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { REPEAT_FIELD_ID } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import type { DrawingView } from '../drawing/views'
import { type IndexPass, PASS_VERSIONS, sheetContext, viewsBasis } from '../drawing-index/passes'
import type { IndexedRegionCallout } from '../drawing-index/regions-pass'
import { sheetFileDocument } from '../intake/sheet-file'
import { stripSheetRecords } from './project-content'
import { sheetSummaryData } from './project-index'
import { memorySheetStorage, type MemorySheetStorage } from './project-memory-storage'
import { projectRegister } from './project-pages'
import { projectSetupFromProject, setupOfView } from './project-setup'
import { createProjectSheetStore, type ProjectSheetStore } from './project-store'
import { memorySetupSource, sha } from './project-test-fixtures'
import type { ProjectSheetStoreInput, SheetPageInfo } from './project-types'
import { sheetView } from './project-view'

const FOOT = 304.8

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/** The rich takeoff over `pageCount` pages `p1`, `p2`, … (see the file comment). */
export function richTakeoffDocument(pageCount = 4, perPage = 1): PdfDocument {
  let n = 0
  const id = () => `r-${++n}`
  const history = markupHistory()
  let folder = ''
  runPdfCommand(
    history,
    addTakeoffFolderMutation('Concrete', null, { onAdded: (v) => (folder = v) }),
  )
  const ids: Record<string, string> = {}
  const condition = (
    key: string,
    kind: 'measure-area' | 'measure-polylength' | 'measure-perimeter' | 'measure-count',
    name: string,
  ) =>
    runPdfCommand(
      history,
      addConditionMutation({ kind, name, folderId: folder }, { onAdded: (v) => (ids[key] = v) }),
    )
  condition('slab', 'measure-area', 'Slab')
  condition('wall', 'measure-polylength', 'Wall')
  condition('footing', 'measure-polylength', 'Footing')
  condition('edge', 'measure-perimeter', 'Edge')
  condition('posts', 'measure-count', 'Posts')
  const document: PdfDocument = structuredClone(history.document)
  const type = (key: string) => document.records.measurementTypes.find((t) => t.id === ids[key])!
  type('slab').quantities = { depthMm: 0.5 * FOOT, wastePercent: 5 }
  type('wall').quantities = { heightMm: 10 * FOOT, wastePercent: 10 }
  Object.assign(type('footing'), { drawAs: 'band', thicknessMm: 2 * FOOT, justification: 'left' })
  type('edge').quantities = { perimeterFrom: 'outer' }
  Object.assign(type('posts'), {
    countShape: 'rectangular',
    countWidthMm: FOOT,
    countLengthMm: 1.5 * FOOT,
  })
  type('posts').quantities = { heightMm: 8 * FOOT }

  // The fields: the sets, the multiplier and the edge tags became.
  document.records.fields = [
    {
      id: 'phases',
      name: 'Phases',
      kind: 'choice',
      order: 0,
      choices: [
        { id: 'phases-1', name: 'Phase 1' },
        { id: 'phases-2', name: 'Phase 2' },
        { id: 'phases-east', name: 'East' },
      ],
      splitRows: true,
    },
    {
      id: 'levels',
      name: 'Levels',
      kind: 'choice',
      order: 1,
      choices: [{ id: 'levels-typical', name: 'Typical', brings: { [REPEAT_FIELD_ID]: 3 } }],
      splitRows: true,
    },
    {
      id: 'edges',
      name: 'Edges',
      kind: 'choice',
      order: 2,
      several: 'tags',
      appliesTo: 'edges',
      choices: [
        { id: 'edges-exterior', name: 'Exterior' },
        { id: 'edges-interior', name: 'Interior' },
        { id: 'edges-fire', name: 'Fire' },
      ],
    },
  ]
  document.records.markupsList.customColumns.push(
    { id: 'code', name: 'Cost code', kind: 'number', decimals: 0 },
    { id: 'double', name: 'Double', kind: 'formula', expression: '[Length] * 2', decimals: 2 },
  )

  const page0 = document.pages[0]
  document.pages = []
  for (let p = 1; p <= pageCount; p++)
    document.pages.push({
      ...structuredClone(page0),
      id: `p${p}`,
      sourceIndex: p - 1,
      label: `S-${100 + p}`,
      widthMm: 40 * FOOT,
      heightMm: 30 * FOOT,
    } as PdfPage)
  document.source.pageCount = pageCount
  document.records.markups = []
  document.records.calibrations = []

  const add = (markup: PdfMarkup) => {
    document.records.markups.push(markup)
    return markup
  }
  const measure = (input: Record<string, unknown>) =>
    add(
      createMeasurementMarkup(
        document,
        { author: 'Ann', at: T0, ...input } as never,
        id,
      ) as PdfMarkup,
    )

  for (let p = 1; p <= pageCount; p++) {
    const pageId = `p${p}`
    document.records.calibrations.push(
      createCalibration(
        {
          pageId,
          ratio: 1,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('imperial'),
        },
        id,
      ),
    )
    if (p === 3)
      document.records.calibrations.push(
        createCalibration(
          {
            pageId,
            ratio: 2,
            source: { kind: 'preset', presetId: 'two' },
            format: defaultMeasureFormat('imperial'),
            region: { name: 'Region 1', outline: rect(20 * FOOT, 0, 20 * FOOT, 30 * FOOT) },
          },
          id,
        ),
      )
    add(
      testZone({
        id: id(),
        setId: 'phases',
        pageId,
        name: 'Phase 1',
        outline: rect(0, 0, 10 * FOOT, 30 * FOOT),
      }),
    )
    add(
      testZone({
        id: id(),
        setId: 'phases',
        pageId,
        name: 'Phase 2',
        outline: rect(10 * FOOT, 0, 10 * FOOT, 30 * FOOT),
      }),
    )
    add(
      testZone({
        id: id(),
        setId: 'levels',
        pageId,
        name: 'Typical',
        outline: rect(0, 0, 40 * FOOT, 15 * FOOT),
      }),
    )
    for (let k = 0; k < perPage; k++) {
      const dy = (k % 4) * 0.25 * FOOT
      const slab = measure({
        kind: 'measure-area',
        pageId,
        typeId: ids.slab,
        geometry: {
          loops: [
            rect(5 * FOOT, 5 * FOOT + dy, 20 * FOOT, 15 * FOOT),
            rect(8 * FOOT, 8 * FOOT, 2 * FOOT, 2 * FOOT),
          ],
        },
      }) as PdfMarkup & {
        fields?: Record<string, string>
        customValues?: Record<string, number>
      }
      if (p === 2) {
        slab.fields = { phases: 'East' }
      }
      slab.customValues = { code: 3300 + p }
      measure({
        kind: 'measure-polylength',
        pageId,
        typeId: ids.wall,
        geometry: {
          points: [
            { x: 2 * FOOT, y: 2 * FOOT + dy, fields: { edges: ['Exterior'] } },
            { x: 18 * FOOT, y: 2 * FOOT + dy, bulge: 0.3 },
            { x: 25 * FOOT, y: 20 * FOOT + dy, fields: { edges: ['Interior', 'Fire'] } },
            { x: 35 * FOOT, y: 25 * FOOT + dy },
          ],
        },
      })
      measure({
        kind: 'measure-polylength',
        pageId,
        typeId: ids.footing,
        geometry: {
          points: [
            { x: 3 * FOOT, y: 26 * FOOT + dy },
            { x: 15 * FOOT, y: 26 * FOOT + dy },
            { x: 15 * FOOT, y: 12 * FOOT + dy },
          ],
        },
      })
      measure({
        kind: 'measure-perimeter',
        pageId,
        typeId: ids.edge,
        geometry: {
          loops: [
            rect(6 * FOOT, 10 * FOOT + dy, 12 * FOOT, 10 * FOOT),
            rect(9 * FOOT, 12 * FOOT, FOOT, FOOT),
          ],
        },
      })
      measure({
        kind: 'measure-count',
        pageId,
        typeId: ids.posts,
        geometry: {
          points: [
            { x: 4 * FOOT, y: 4 * FOOT + dy },
            { x: 12 * FOOT, y: 18 * FOOT + dy },
            { x: 30 * FOOT, y: 6 * FOOT + dy },
          ],
          marks: ['P1', '', 'P2'],
        },
      })
      measure({
        kind: 'measure-length',
        pageId,
        geometry: {
          a: { x: FOOT, y: 28 * FOOT + dy },
          b: { x: 28 * FOOT, y: 29 * FOOT + dy },
          offsetMm: 0,
        },
      })
    }
    add(testMarkup('pen', { strokes: [rect(FOOT, FOOT, FOOT, FOOT)] }, id(), pageId))
    add(
      testMarkup(
        'text-markup',
        {
          variant: 'highlight',
          quads: [
            [
              { x: 0, y: 0 },
              { x: 1, y: 0 },
              { x: 1, y: 1 },
              { x: 0, y: 1 },
            ],
          ],
          text: 'Footing schedule',
          note: null,
        },
        id(),
        pageId,
      ),
    )
    add(testMarkup('note', plainNoteGeometry({ x: 2, y: 2 }, `Check sheet ${p}`), id(), pageId))
  }
  return document
}

/** A single document as a project (see the file comment). */
export interface DocumentProject {
  project: ProjectDocument
  storage: MemorySheetStorage
  pageInfo: Map<string, SheetPageInfo>
  /** The sheet of each page. */
  sheetOf: (pageId: string) => string
  open(options?: Partial<ProjectSheetStoreInput>): ProjectSheetStore
}

/**
 * `single` as a project: a register sheet per page in page order (sheet id `sheet-<page id>`, its
 * page the revision's page), the setup of `single`, and each sheet's records and summary stored.
 * The records must lie on `single`'s pages, in page order (SH12).
 */
export async function projectOfDocument(
  single: PdfDocument,
  projectId = 'project-index',
): Promise<DocumentProject> {
  const sheetOf = (pageId: string) => `sheet-${pageId}`
  const project: ProjectDocument = {
    ...createProjectDocument({ name: 'Index', documentId: projectId }),
    issues: [{ id: 'issue-1', name: 'Issue 1', date: '2026-09-01', documentIds: ['vol-1'] }],
    sheets: single.pages.map((page, i) => ({
      id: sheetOf(page.id),
      number: page.label,
      revisions: [{ documentId: 'vol-1', pageId: page.id, sha256: sha(i + 1), issueId: 'issue-1' }],
    })),
  }
  const setup = setupOfView(structuredClone(single))
  const pageInfo = new Map<string, SheetPageInfo>()
  single.pages.forEach((page, i) =>
    pageInfo.set(sha(i + 1), {
      widthMm: page.widthMm,
      heightMm: page.heightMm,
      rotation: page.rotation,
    }),
  )
  const register = projectRegister(project)
  const base = {
    projectId,
    name: project.name,
    revisionId: 'seed',
    parentRevisionId: null,
    setup,
    register,
    pageInfo: { pageInfo: (id: string) => pageInfo.get(id) ?? null },
  }
  const storage = memorySheetStorage()
  const writes = single.pages.flatMap((page) => {
    const on = (record: { pageId: string }) => record.pageId === page.id
    const content = stripSheetRecords(
      {
        markups: single.records.markups.filter(on),
        groups: single.records.groups.filter(on),
        calibrations: single.records.calibrations.filter(on),
      },
      0,
    )
    if (!content.markups.length && !content.calibrations.length) return []
    const sheetId = sheetOf(page.id)
    return [
      {
        sheetId,
        baseRevision: null,
        records: { pdfSchemaVersion: PDF_SCHEMA_VERSION, ...structuredClone(content) },
        summary: { setupRevision: 0, data: sheetSummaryData(sheetView(base, sheetId, content)) },
      },
    ]
  })
  await storage.saveRecords(projectId, { writes })
  return {
    project,
    storage,
    pageInfo,
    sheetOf,
    open: (options = {}) =>
      createProjectSheetStore({
        projectId,
        project: () => project,
        setup: memorySetupSource(structuredClone(setup)),
        storage,
        content: { readerOf: () => null },
        pageInfo: { pageInfo: (id) => pageInfo.get(id) ?? null },
        ...options,
      }),
  }
}

// ── SG-6: twin sheet files ───────────────────────────────────────────────────────────────────────

/** A sheet file's index entries as intake and the queue leave them (`twinSheetsProject`). */
export interface TwinSheetEntries {
  /** The page's views (the views pass); absent: none stored. */
  views?: readonly DrawingView[]
  /** The page's region callouts (the regions pass); absent: none stored. */
  regions?: readonly IndexedRegionCallout[]
}

/** Two twin floors of a project, each its own sheet file at `sourceIndex` 0 (`twinSheetsProject`). */
export interface TwinSheetsProject {
  project: ProjectDocument
  store: ProjectSheetStore
  /** The tab's document id (`sheets.<pid>`). */
  tab: string
  /** The sheet files' documents (`sf-<sha256>`) and their pages, S-102 then S-103. */
  documents: readonly [string, string]
  pages: readonly [string, string]
}

/**
 * A project with two drawing sheets S-102 and S-103, each its own sheet file at `sourceIndex` 0, so
 * the twin floors' entries have the same entry ids (R9). Each file's sheet entry is stored in
 * `index`, with `entries` (the same for both: twins). Nothing is opened.
 */
export async function twinSheetsProject(
  index: DrawingIndexStore,
  entries: TwinSheetEntries = {},
  projectId = 'twins',
): Promise<TwinSheetsProject> {
  const size = { widthMm: 914, heightMm: 610, rotation: 0 as const }
  const box = (minX: number, minY: number, maxX: number, maxY: number) => ({
    minX,
    minY,
    maxX,
    maxY,
  })
  const files = [
    { id: 's-102', number: 'S-102', hash: sha(102) },
    { id: 's-103', number: 'S-103', hash: sha(103) },
  ] as const
  for (const file of files) {
    const document = sheetFileDocument({
      sha256: file.hash,
      fileName: `${file.number}.pdf`,
      byteLength: 1,
      pages: [{ ...size, label: file.number }],
    })
    const sheet = {
      sheetNumber: { text: file.number, boxMm: box(860, 95, 890, 110) },
      title: null,
      scale: null,
      confidence: 'high',
      titleBlockMm: box(780, 15, 900, 300),
    } as Parameters<typeof viewsBasis>[0]
    const key = (pass: IndexPass) => ({
      assetId: file.hash,
      sourceIndex: 0,
      pass,
      passVersion: PASS_VERSIONS[pass],
    })
    await index.put(key('sheet'), {
      context: sheetContext(file.hash, document.pages),
      sheet,
      layout: null,
    })
    if (entries.views)
      await index.put(key('views'), { basis: viewsBasis(sheet), views: entries.views })
    if (entries.regions)
      await index.put(key('regions'), { callouts: entries.regions, openings: [], basis: '' })
  }
  const project: ProjectDocument = {
    ...createProjectDocument({ name: 'Twins', documentId: projectId }),
    issues: [{ id: 'issue-1', name: 'Issue 1', date: '2026-09-01', documentIds: [] }],
    sheets: files.map((file) => ({
      id: file.id,
      number: file.number,
      revisions: [
        {
          documentId: sheetFileDocumentId(file.hash),
          pageId: sheetFilePageId(file.hash, 0),
          sha256: file.hash,
          issueId: 'issue-1',
        },
      ],
    })),
  }
  const tab = projectSheetsDocumentId(projectId)
  const store = createProjectSheetStore({
    projectId,
    documentId: tab,
    project: () => project,
    setup: memorySetupSource(projectSetupFromProject(project)),
    storage: memorySheetStorage(),
    content: { readerOf: () => null },
    pageInfo: { pageInfo: () => size },
    reindex: false,
  })
  return {
    project,
    store,
    tab,
    documents: [sheetFileDocumentId(files[0].hash), sheetFileDocumentId(files[1].hash)],
    pages: [sheetFilePageId(files[0].hash, 0), sheetFilePageId(files[1].hash, 0)],
  }
}
