/**
 * The project's setup in project mode (SH6 and Seam 1): the document-level parts of a PDF document,
 * one for every sheet, read out of an edited view (`setupOfView`), checked once per setup object
 * (`projectSetupErrors`), and kept on the project document (`projectDocumentSetupSource`).
 *
 * **Where the project document holds it:** PJ-4's `takeoff` sections (project schema 10) hold the
 * conditions and their folders (not the Default types), the zone and category sets, the Summary
 * setup and views, the Markups List setup and the statuses; `sheetSetup` (project schema 23) holds
 * the layers, saved scales, color palettes, Visual Searches and the Default and other non-condition
 * measurement types, each only when it differs from a new PDF document's, and the markup types
 * (project schema 30) when there is one; the guide state is the project's `guides` (set schema 7,
 * one per project, TG5). What a PDF document's setup records hold beyond those (headers and
 * footers, page alignments, the outline, form values and the owned form) belongs to a file rather
 * than to project sheets: `unsavedSetupParts` names any a setup holds, and the source keeps them
 * for the session only.
 *
 * A received volume's imported setup (the layers, statuses, custom columns and placeholder
 * conditions its markups name) joins the project's through `mergeImportedSetup`.
 */
import type { ColorPalette } from '../../config/color-palette'
import type {
  ProjectDocument,
  StoredProjectSheetSetup,
  StoredProjectTakeoff,
} from '../../persistence/project-document'
import { reviseProjectDocument } from '../../persistence/project-document'
import { compactTakeoffGuideState } from '../../guides/project-state'
import {
  DEFAULT_MARKUP_LAYERS,
  DEFAULT_MARKUP_STATUSES,
  PDF_SCHEMA_VERSION,
  type PdfDocument,
  type PdfMarkupLayer,
  type PdfMarkupStatus,
} from '../model/document'
import {
  customColumnKey,
  defaultMarkupsListSetup,
  type PdfCustomColumn,
} from '../model/markups-list'
import {
  defaultMeasurementTypes,
  isDefaultMeasurementType,
  type PdfMeasurementType,
} from '../model/measurement-type'
import type { PdfMarkupType } from '../model/markup-type'
import { freeName } from '../model/names'
import type { PdfSavedScale } from '../model/saved-scale'
import {
  defaultTakeoffSummarySetup,
  type PdfTakeoffFolder,
  savesConditionPlace,
} from '../model/takeoff'
import { validatePdfDocument } from '../model/validation'
import { projectTakeoffErrors, projectTakeoffOf } from '../project/takeoff-setup'
import type { PdfVisualSearch } from '../visual-search/saved'
import type { ProjectSetupSource, ProjectSheetSetup } from './project-types'
import { PROJECT_VIEW_SOURCE } from './project-view-source'

/** A new project's setup: a new PDF document's (the Default types, statuses and layer). */
export function defaultProjectSetup(): ProjectSheetSetup {
  return {
    markupStatuses: DEFAULT_MARKUP_STATUSES.map((status) => ({ ...status })),
    layers: DEFAULT_MARKUP_LAYERS.map((layer) => ({ ...layer })),
    records: {
      measurementTypes: defaultMeasurementTypes(),
      markupsList: defaultMarkupsListSetup(),
      pageAlignments: [],
      takeoffFolders: [],
      takeoffSummary: defaultTakeoffSummarySetup(),
      takeoffViews: [],
      headerFooters: [],
      fields: [],
      savedScales: [],
    },
  }
}

/**
 * The setup of a view (or any PDF document): everything but pages and per-sheet records. Guide lines
 * lie on pages, so they are never setup (a project view refuses them for now, `PROJECT_VIEW_MESSAGES.
 * guideLines`).
 */
export function setupOfView(view: PdfDocument): ProjectSheetSetup {
  const { markups: _m, groups: _g, calibrations: _c, guideLines: _l, ...records } = view.records
  return {
    markupStatuses: view.markupStatuses,
    layers: view.layers,
    ...(view.colorPalettes ? { colorPalettes: view.colorPalettes } : {}),
    records,
  }
}

/** The id of the one page of a setup-only document (`setupDocument`). */
export const SETUP_PAGE_ID = 'project-setup-page'

/** A document of `setup` and one stand-in page, no records: to validate the setup alone. */
export function setupDocument(setup: ProjectSheetSetup, documentId: string): PdfDocument {
  return {
    documentId,
    name: 'Project setup',
    kind: 'pdf',
    pdfSchemaVersion: PDF_SCHEMA_VERSION,
    revisionId: 'project-setup',
    parentRevisionId: null,
    // The view's stand-in: validated as a project's (its guide state lists the guides used).
    source: { assetId: PROJECT_VIEW_SOURCE.assetId, fileName: '', byteLength: 0, pageCount: 1 },
    pages: [
      {
        id: SETUP_PAGE_ID,
        sourceIndex: 0,
        label: '1',
        widthMm: 100,
        heightMm: 100,
        rotation: 0,
        scaleRegions: [],
      },
    ],
    records: { ...setup.records, markups: [], groups: [], calibrations: [] },
    markupStatuses: setup.markupStatuses,
    layers: setup.layers,
    ...(setup.colorPalettes ? { colorPalettes: setup.colorPalettes } : {}),
  }
}

const checked = new WeakMap<ProjectSheetSetup, string[]>()

/** The errors of a setup as a PDF document's validators read it (memoized per setup object). */
export function projectSetupErrors(setup: ProjectSheetSetup): string[] {
  let errors = checked.get(setup)
  if (!errors) checked.set(setup, (errors = validatePdfDocument(setupDocument(setup, 'project'))))
  return errors
}

// ── On the project document ─────────────────────────────────────────────────────────────────────

/** Whether a type is one of the project's conditions (a takeoff kind, not a Default): PJ-4's rule. */
const isProjectCondition = (type: PdfMeasurementType): boolean =>
  savesConditionPlace(type.kind) && !isDefaultMeasurementType(type)

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** A project's `sheetSetup` (project schema 23), typed (the PDF app's reading of it). */
export interface ProjectSheetSetupParts {
  layers?: PdfMarkupLayer[]
  savedScales?: PdfSavedScale[]
  colorPalettes?: ColorPalette[]
  visualSearches?: PdfVisualSearch[]
  /** The measurement types that are not project conditions (the Defaults among them). */
  measurementTypes?: PdfMeasurementType[]
  /** The plain markups' types (project schema 30); at least one. */
  markupTypes?: PdfMarkupType[]
}

/** The project's sheet setup as typed parts (absent parts: a new PDF document's). */
export function projectSheetSetupOf(project: ProjectDocument): ProjectSheetSetupParts {
  return (project.sheetSetup ?? {}) as ProjectSheetSetupParts
}

/**
 * The setup a project document holds (`takeoff`, PJ-4's sections; `sheetSetup`, project schema 23;
 * `guides`) over a new project's.
 */
export function projectSetupFromProject(project: ProjectDocument): ProjectSheetSetup {
  const setup = defaultProjectSetup()
  const records = setup.records
  const takeoff = projectTakeoffOf(project)
  const sheet = projectSheetSetupOf(project)
  if (sheet.layers) setup.layers = structuredClone(sheet.layers)
  if (sheet.colorPalettes) setup.colorPalettes = structuredClone(sheet.colorPalettes)
  if (sheet.measurementTypes) records.measurementTypes = structuredClone(sheet.measurementTypes)
  if (sheet.savedScales) records.savedScales = structuredClone(sheet.savedScales)
  if (sheet.visualSearches) records.visualSearches = structuredClone(sheet.visualSearches)
  if (sheet.markupTypes?.length) records.markupTypes = structuredClone(sheet.markupTypes)
  if (project.guides) records.guides = structuredClone(project.guides)
  if (takeoff.conditions) {
    records.takeoffFolders = structuredClone(takeoff.conditions.folders)
    records.measurementTypes = [
      ...records.measurementTypes,
      ...structuredClone(takeoff.conditions.conditions),
    ]
  }
  if (takeoff.fields) records.fields = structuredClone(takeoff.fields)
  if (takeoff.takeoffSummary) {
    records.takeoffSummary = structuredClone(takeoff.takeoffSummary.setup)
    records.takeoffViews = structuredClone(takeoff.takeoffSummary.views)
  }
  if (takeoff.markupsList) records.markupsList = structuredClone(takeoff.markupsList)
  if (takeoff.statuses) setup.markupStatuses = structuredClone(takeoff.statuses)
  return setup
}

/**
 * The project's `takeoff` for `setup`: its conditions and folders, fields, Summary, Markups List
 * and statuses; the style overrides of member PDFs kept as they are.
 */
export function projectTakeoffOfSetup(
  setup: ProjectSheetSetup,
  project: ProjectDocument,
): StoredProjectTakeoff {
  const records = setup.records
  const conditions = records.measurementTypes.filter(isProjectCondition)
  const takeoff: StoredProjectTakeoff = {
    statuses: structuredClone(setup.markupStatuses),
    markupsList: structuredClone(records.markupsList),
    takeoffSummary: {
      setup: structuredClone(records.takeoffSummary),
      views: structuredClone(records.takeoffViews),
    },
  }
  if (conditions.length || records.takeoffFolders.length)
    takeoff.conditions = {
      folders: structuredClone(records.takeoffFolders),
      conditions: structuredClone(conditions),
    }
  if (records.fields?.length) takeoff.fields = structuredClone(records.fields)
  const { styleOverrides: overrides, totals } = projectTakeoffOf(project)
  if (overrides) takeoff.styleOverrides = structuredClone(overrides)
  // A project's totals are in no sheet's setup (PO17), so a setup write leaves them as they are.
  if (totals?.length) takeoff.totals = structuredClone(totals)
  return takeoff
}

/**
 * The project's `sheetSetup` for `setup` (project schema 23): each part only when it differs from a
 * new PDF document's; undefined when none does.
 */
export function projectSheetSetupOfSetup(
  setup: ProjectSheetSetup,
): StoredProjectSheetSetup | undefined {
  const defaults = defaultProjectSetup()
  const records = setup.records
  const parts: ProjectSheetSetupParts = {}
  if (!same(setup.layers, defaults.layers)) parts.layers = structuredClone(setup.layers)
  const others = records.measurementTypes.filter((type) => !isProjectCondition(type))
  if (!same(others, defaults.records.measurementTypes))
    parts.measurementTypes = structuredClone(others)
  if (records.savedScales.length) parts.savedScales = structuredClone(records.savedScales)
  if (setup.colorPalettes?.length) parts.colorPalettes = structuredClone(setup.colorPalettes)
  if (records.visualSearches?.length) parts.visualSearches = structuredClone(records.visualSearches)
  if (records.markupTypes?.length) parts.markupTypes = structuredClone(records.markupTypes)
  return Object.keys(parts).length ? (parts as StoredProjectSheetSetup) : undefined
}

/**
 * The parts of `setup` the project document does not hold (empty: all of it is kept): a file's
 * parts rather than project sheets' (see the file comment).
 */
export function unsavedSetupParts(setup: ProjectSheetSetup): string[] {
  const parts: string[] = []
  const records = setup.records
  if (records.headerFooters.length) parts.push('headers and footers')
  if (records.pageAlignments.length) parts.push('page alignments')
  if (records.outline?.length) parts.push('the outline')
  if (records.formValues || records.form) parts.push('form values')
  return parts
}

/**
 * The errors of `setup` as the project document would keep it: a PDF document's validators over
 * the whole setup (`projectSetupErrors`) and PJ-4's checks of the `takeoff` sections.
 */
export function projectSetupSaveErrors(
  setup: ProjectSheetSetup,
  project: ProjectDocument,
): string[] {
  const takeoff = projectTakeoffOfSetup(setup, project)
  return [
    ...projectSetupErrors(setup),
    ...projectTakeoffErrors(projectTakeoffOf({ ...project, takeoff })),
  ]
}

/**
 * `project` keeping `setup`, as one new revision: its `takeoff`, `sheetSetup` and `guides`, and
 * `setupRevision` when given. Throws with the errors when the setup is not valid
 * (`projectSetupSaveErrors`).
 */
export function projectWithSetup(
  project: ProjectDocument,
  setup: ProjectSheetSetup,
  setupRevision?: number,
): ProjectDocument {
  const errors = projectSetupSaveErrors(setup, project)
  if (errors.length) throw new Error(errors.join(' '))
  const takeoff = projectTakeoffOfSetup(setup, project)
  const sheetSetup = projectSheetSetupOfSetup(setup)
  return reviseProjectDocument(project, (draft) => {
    draft.takeoff = takeoff
    if (sheetSetup) draft.sheetSetup = sheetSetup
    else delete draft.sheetSetup
    if (setup.records.guides) draft.guides = structuredClone(setup.records.guides)
    else delete draft.guides
    if (setupRevision === undefined) return
    if (setupRevision > 0) draft.setupRevision = setupRevision
    else delete draft.setupRevision
  })
}

/** How the project document is read and saved (the app's `saveProject`, compare-and-swap). */
export interface ProjectDocumentAccess {
  project(): ProjectDocument
  /**
   * Saves `next`, a revision of `base` (default the project read through `project()`); `conflict`:
   * it moved on.
   */
  save(next: ProjectDocument, base?: ProjectDocument): Promise<'saved' | 'conflict'>
  /** The project as stored now, read again after a conflict (RY4); null when it cannot be read. */
  latest?(): Promise<ProjectDocument | null>
  /**
   * What was saved is not quite the setup given (RY4: the project's checklist kept, or saved over
   * the project as stored now): the session reads the setup again once its flush is done.
   */
  adjusted?(): void
}

/** The parts of a project its setup is saved in, the checklist left out (RY4), comparable. */
export const setupPartsOf = (project: ProjectDocument): string =>
  JSON.stringify([
    project.takeoff ?? null,
    project.sheetSetup ?? null,
    compactTakeoffGuideState({ ...project.guides, checklist: undefined }) ?? null,
    project.setupRevision ?? 0,
  ])

/**
 * `setup` with `project`'s checklist (RY4): the checklist is the project's, changed by its own
 * steps (`SetEditor`: the Set panel, `resolve_checklist_item`), never by a Sheets tab's setup, so a
 * setup carrying an older copy never writes it back.
 */
export function withProjectChecklist(
  setup: ProjectSheetSetup,
  project: ProjectDocument,
): ProjectSheetSetup {
  const checklist = project.guides?.checklist
  if (same(setup.records.guides?.checklist ?? null, checklist ?? null)) return setup
  const guides = compactTakeoffGuideState({
    ...(setup.records.guides ?? {}),
    checklist: checklist ? structuredClone(checklist) : undefined,
  })
  const { guides: _old, ...records } = setup.records
  return { ...setup, records: { ...records, ...(guides ? { guides } : {}) } }
}

/**
 * The setup kept on the project document: read from its `takeoff` sections, `sheetSetup` and
 * `guides`, written as them with `setupRevision` (`projectWithSetup`: an invalid setup is refused
 * with its errors, nothing written). What the document does not hold (`unsavedSetupParts`) lives in
 * this source for the session (read back from it while it lives), as said in the file comment.
 */
export function projectDocumentSetupSource(
  access: ProjectDocumentAccess,
): ProjectSetupSource & { unsaved(): string[] } {
  // What this source last wrote, while the project is still the one it wrote (another writer's
  // revision, such as intake merging imported setup, is read from the project again).
  let session: { setup: ProjectSheetSetup; setupRevision: number; revisionId: string } | null = null
  return {
    read() {
      if (session && session.revisionId === access.project().revisionId)
        return { setup: session.setup, setupRevision: session.setupRevision }
      const project = access.project()
      return { setup: projectSetupFromProject(project), setupRevision: project.setupRevision ?? 0 }
    },
    async write(setup, setupRevision) {
      const base = access.project()
      let saving = withProjectChecklist(setup, base)
      let answer = await access.save(projectWithSetup(base, saving, setupRevision))
      // RY4: another writer moved only what is no setup (the agent's phase or checklist through
      // `SetEditor.commit`, the register): saved once more over the project as it is now. A setup
      // another writer changed stays a conflict, for the person to settle.
      if (answer === 'conflict' && access.latest) {
        const stored = await access.latest()
        if (stored && setupPartsOf(stored) === setupPartsOf(base)) {
          saving = withProjectChecklist(setup, stored)
          answer = await access.save(projectWithSetup(stored, saving, setupRevision), stored)
        }
      }
      if (answer === 'saved') {
        session = { setup: saving, setupRevision, revisionId: access.project().revisionId }
        if (saving !== setup) access.adjusted?.()
      }
      return answer
    },
    unsaved: () => (session ? unsavedSetupParts(session.setup) : []),
  }
}

// ── A received volume's imported setup ──────────────────────────────────────────────────────────

/**
 * The setup a received volume's imported markups name (`VolumeRecords.setup`): the layers, statuses
 * and custom columns of the document the import ran over (existing first, the import's after), and
 * the placeholders of the missing conditions with their folder.
 */
export interface ImportedSetup {
  layers: readonly PdfMarkupLayer[]
  markupStatuses: readonly PdfMarkupStatus[]
  customColumns: readonly PdfCustomColumn[]
  missingConditions: readonly PdfMeasurementType[]
  missingConditionsFolder?: PdfTakeoffFolder | null
}

const lower = (name: string) => name.trim().toLowerCase()

/**
 * Adds to `list` copies of the items of `added` whose id it lacks, a name `namesFor` already holds
 * made free; the items added.
 */
function addById<T extends { id: string; name: string }>(
  list: T[],
  added: readonly T[],
  namesFor: (item: T) => Set<string> = () => new Set(list.map((item) => lower(item.name))),
): T[] {
  const ids = new Set(list.map((item) => item.id))
  const fresh: T[] = []
  for (const item of added) {
    if (ids.has(item.id)) continue
    ids.add(item.id)
    const copy = structuredClone(item) as T
    copy.name = freeName(copy.name, namesFor(copy), { keepFree: true, trim: 'compared' })
    list.push(copy)
    fresh.push(copy)
  }
  return fresh
}

/**
 * `project` with what `imported` names and its setup lacks, by id (`PS-6` open item): layers
 * (`sheetSetup`), statuses (`takeoff.statuses`), custom columns (the Markups List setup, shown
 * after its columns as an import shows them) and placeholder conditions with their folder
 * (`takeoff.conditions`). An existing id is never overwritten; an added item whose name the project
 * already uses (of the same kind, for a condition) gets a free one (`Name (2)`): the volume's
 * markups name their setup by id. Null when nothing is missing. Throws with the errors when the
 * merged setup is not valid (`projectWithSetup`).
 */
export function mergeImportedSetup(
  project: ProjectDocument,
  imported: ImportedSetup,
): ProjectDocument | null {
  const setup = projectSetupFromProject(project)
  const records = setup.records
  let added = addById(setup.layers, imported.layers).length
  added += addById(setup.markupStatuses, imported.markupStatuses).length
  const columns = addById(records.markupsList.customColumns, imported.customColumns)
  if (columns.length)
    records.markupsList.columns = [
      ...records.markupsList.columns,
      ...columns.map((column) => ({ id: customColumnKey(column.id), widthPx: null })),
    ]
  added += columns.length
  const folder = imported.missingConditionsFolder
  if (folder && !records.takeoffFolders.some((known) => known.id === folder.id)) {
    records.takeoffFolders.push(structuredClone(folder))
    added++
  }
  added += addById(
    records.measurementTypes,
    imported.missingConditions,
    (type) =>
      new Set(
        records.measurementTypes
          .filter((other) => other.kind === type.kind)
          .map((other) => lower(other.name)),
      ),
  ).length
  return added ? projectWithSetup(project, setup) : null
}
