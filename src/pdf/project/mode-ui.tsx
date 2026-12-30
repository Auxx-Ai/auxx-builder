/**
 * The UI around moving between modes, over the plain entries of `mode-entry.ts`: the progress and
 * result toasts of Export as PDF, the Add to project… dialog (a project picker, the clash list of
 * Bring into project, a progress toast) and the project archive commands (re-exported from
 * `src/ui/project-home/project-archive.ts`, which needs nothing of this chunk). The PDF app's File
 * menu calls these directly; project Home, the Sheets grid and the library get them lent by the
 * router (`createProjectMode`, `src/platform/project-mode.ts`).
 *
 * Export without the app's project store (Home, the grid): a read-only store is opened for the
 * project as the project tab opens one (`project-sheet-tab.ts`), never flushed, its readers closed
 * after the export.
 */
import { useEffect, useState } from 'react'
import { openPdf } from '../../integrations/pdf'
import { browserFontSource } from '../../integrations/pdf/fonts'
import type { LibraryEntry } from '../../persistence/library-entry'
import type { ProjectDocument } from '../../persistence/project-document'
import { sharedSetEditor } from '../../persistence/set-editor'
import { estimateLinkSource } from '../../shell/estimate-link'
import {
  applyTakeoffTemplate,
  previewTakeoffStarter,
  previewTakeoffTemplate,
} from './apply-takeoff-template'
import { previewTemplateFromProject, templateFromProject } from './template-from-project'
import { createSampleProject } from './sample-project'
import { importPdfIntoLibrary } from '../session/library-import'
import { createLibraryPdfQuantitySource } from '../quantity-entry'
import {
  acceptTemplateChanges,
  followBook,
  listTemplateChanges,
  templateChangesUndoable,
  type TemplateChangesRun,
  undoTemplateChanges,
} from './template-changes'
import type { TemplateWhatIf } from './template-what-if'
import type { Platform } from '../../platform/platform'
import { usePlatform } from '../../platform/platform-context'
import type { ProjectMode } from '../../platform/project-mode'
import { progressToast } from '../../ui/components/progress-toast'
import { toast } from '../../ui/components/sonner'
import {
  DocumentDialog,
  DocumentDialogActions,
  DocumentDialogBody,
} from '../../ui/document-dialog-parts'
import { intakeSummaryText } from '../../ui/project-intake/intake-progress'
import { sheetFileResolver } from '../app/project-sheet-content'
import { projectSheetIndexQueue, queueItems } from '../intake/index-queue'
import { createDefaultIntakeOcrDeps } from '../ocr/intake-adapter'
import { newPdfId, type PdfDocument } from '../model/document'
import { readPdfDocument } from '../model/serialization'
import { projectExportAlignment } from '../revisions/export-alignment'
import { projectExportNotes } from './project-export-notes'
import { revisionAlignmentQueue } from '../revisions/runner'
import { sheetStoreFor } from '../store/factory'
import { cachedSheetPageInfo } from '../store/project-pages'
import { projectDocumentSetupSource } from '../store/project-setup'
import type { TemplateClashChoice } from '../template/apply'
import type { AddToProjectResult } from './add-to-project'
import { type ProjectExportHost, runAddToProject, runProjectExport } from './mode-entry'
import type {
  ProjectExportInput,
  ProjectExportProgress,
  ProjectExportResult,
  ProjectExportSheets,
} from './project-export'
import type { IntakeProgress } from '../intake/intake'
import { BringClashTable } from './bring-clash-table'
import { bringIntoProjectClashes } from './takeoff-setup'

export {
  exportProjectArchive,
  importProjectArchive,
  projectArchivesAvailable,
} from '../../ui/project-home/project-archive'

type ExportPlatform = Pick<Platform, 'files' | 'projectSheets' | 'assets'>

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/** The platform's parts an export needs (fonts as the PDF exports get them). */
export function projectExportHost(platform: ExportPlatform): ProjectExportHost {
  return {
    files: platform.files,
    storage: platform.projectSheets,
    fonts: browserFontSource(),
    assetBytes: async (assetId) => {
      const blob = await platform.assets.get(assetId)
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null
    },
  }
}

// ── Texts (pure) ─────────────────────────────────────────────────────────────────────────────

/** The progress toast's line: "Exporting Tower: loading sheets 12/40". */
export function exportProgressText(name: string, progress: ProjectExportProgress): string {
  const stage = progress.stage === 'loading' ? 'loading sheets' : 'writing pages'
  return `Exporting ${name}: ${stage} ${progress.done}/${progress.total}`
}

/** The result toast of an export (see the file comment of `project-export.ts` for the counts). */
export function exportResultText(
  result: Pick<
    ProjectExportResult,
    'files' | 'skipped' | 'unreadable' | 'mappedRecords' | 'droppedRecords'
  >,
): { level: 'success' | 'warning'; text: string } {
  const sheets = result.files.reduce((sum, file) => sum + file.sheetIds.length, 0)
  const lines = [
    result.files.length > 1
      ? `Exported ${plural(sheets, 'sheet')} as ${plural(result.files.length, 'PDF')}.`
      : `Exported ${plural(sheets, 'sheet')}.`,
  ]
  const notes = projectExportNotes(result)
  lines.push(...notes.lines)
  return { level: notes.warn ? 'warning' : 'success', text: lines.join(' ') }
}

const ADD_STAGES: Readonly<Record<IntakeProgress['stage'], string>> = {
  reading: 'reading',
  splitting: 'splitting into sheets',
  indexing: 'reading sheet numbers',
  register: 'updating the register',
  records: 'saving markups',
}

/** The progress toast's line of Add to project: "Adding Binding.pdf to Tower: splitting 3/40". */
export function addProgressText(
  fileName: string,
  projectName: string,
  progress: IntakeProgress,
): string {
  const count = progress.total > 1 ? ` ${progress.done}/${progress.total}` : ''
  return `Adding ${fileName} to ${projectName}: ${ADD_STAGES[progress.stage]}${count}`
}

/** The result toast of Add to project. */
export function addResultText(
  projectName: string,
  result: Pick<AddToProjectResult, 'intake' | 'brought' | 'droppedVersionRecords'>,
): { level: 'success' | 'warning'; text: string } {
  const lines = [
    `Added to ${projectName}: ${intakeSummaryText({
      kind: result.intake.classification.kind,
      sheets: result.intake.sheets,
    })}`,
  ]
  if (result.brought)
    lines.push(
      `${plural(result.brought, 'condition or family', 'conditions and families')} brought.`,
    )
  if (result.droppedVersionRecords)
    lines.push(
      `${plural(result.droppedVersionRecords, 'markup')} on earlier page versions left out.`,
    )
  return {
    level: result.droppedVersionRecords ? 'warning' : 'success',
    text: lines.join(' '),
  }
}

let toastSeq = 0
const nextToastId = (prefix: string) => `${prefix}-${++toastSeq}`

// ── Export as PDF ────────────────────────────────────────────────────────────────────────────

/** A read-only project store over the library's project (Home, the grid), closed after use. */
export async function openReadOnlyProjectStore(
  platform: Pick<Platform, 'projectSheets' | 'library'>,
  projectId: string,
): Promise<{
  store: ProjectExportInput['store']
  project: () => ProjectDocument
  close(): void
}> {
  const project = await platform.library.readProject(projectId)
  const content = sheetFileResolver({
    projectId,
    storage: platform.projectSheets,
    open: (bytes) => openPdf(bytes),
  })
  const store = sheetStoreFor({
    kind: 'project',
    projectId,
    project: () => project,
    setup: projectDocumentSetupSource({
      project: () => project,
      save: async () => {
        throw new Error('This project is open read only for the export.')
      },
    }),
    storage: platform.projectSheets,
    content,
    pageInfo: cachedSheetPageInfo(content),
    reindex: false,
  })
  return { store, project: () => project, close: () => content.close() }
}

/**
 * Export as PDF of a project's sheets with a progress toast (stage, n of m, Cancel) and a result
 * toast. `store` absent: a read-only store is opened for the project (see the file comment).
 * Records on earlier revisions follow the register's alignments (`projectExportAlignment`).
 * Never rejects.
 */
export async function exportProjectSheets(input: {
  platform: Pick<Platform, 'files' | 'projectSheets' | 'assets' | 'library'>
  projectId: string
  store?: ProjectExportInput['store'] | null
  project?: () => ProjectDocument
  split: 'one' | 'perSheet'
  sheets?: ProjectExportSheets
}): Promise<void> {
  const id = nextToastId('project-export')
  const controller = new AbortController()
  let opened: Awaited<ReturnType<typeof openReadOnlyProjectStore>> | null = null
  try {
    let store = input.store ?? null
    let project = input.project ?? null
    if (!store) {
      opened = await openReadOnlyProjectStore(input.platform, input.projectId)
      store = opened.store
      project = opened.project
    } else if (!project) {
      const read = await input.platform.library.readProject(input.projectId)
      project = () => read
    }
    const name = project!().name || 'the project'
    const progress = progressToast(`Exporting ${name}…`, { id, onCancel: () => controller.abort() })
    const outcome = await runProjectExport(projectExportHost(input.platform), store, {
      projectId: input.projectId,
      project: project!,
      split: input.split,
      alignment: projectExportAlignment(project!()),
      signal: controller.signal,
      onProgress: (now) => progress.update(exportProgressText(name, now)),
      ...(input.sheets ? { sheets: input.sheets } : {}),
    })
    if (outcome.status === 'saved') {
      const { level, text } = exportResultText(outcome.result)
      progress.done(level, text)
    } else if (outcome.status === 'cancelled') progress.dismiss()
    else progress.done('error', outcome.message)
  } catch (error) {
    toast.error(messageOf(error, 'The project could not be exported.'), { id })
  } finally {
    opened?.close()
  }
}

// ── Add to project ───────────────────────────────────────────────────────────────────────────

export interface AddToProjectDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
  /** The PDF app's document (a library PDF). */
  document: PdfDocument | null
  /** Only a library id is known (the library's row menu): the PDF document is read and parsed. */
  documentId?: string
  onAdded?(projectId: string): void
}

/** The platform's parts Add to project needs. */
export type AddToProjectPlatform = Pick<
  Platform,
  'library' | 'assets' | 'projectSheets' | 'capabilities'
>

/** The PDF document of `id` from the library, or a reason. */
async function readLibraryPdf(
  library: Platform['library'],
  id: string,
): Promise<PdfDocument | string> {
  try {
    const read = readPdfDocument(await library.readPdf(id))
    return read.status === 'ok' ? read.document : (read.errors[0] ?? 'The PDF is not valid.')
  } catch (error) {
    return messageOf(error, 'The PDF could not be read.')
  }
}

/**
 * Runs Add to project with a progress toast (stage, n of m, Cancel) and a result toast; resolves
 * true when added. Never rejects.
 */
export async function addDocumentToProject(input: {
  platform: AddToProjectPlatform
  document: PdfDocument
  project: Pick<ProjectDocument, 'documentId' | 'name'>
  choices?: ReadonlyMap<string, TemplateClashChoice>
}): Promise<boolean> {
  const { platform, document, project } = input
  const id = nextToastId('add-to-project')
  const controller = new AbortController()
  const fileName = document.name || 'The PDF'
  const projectName = project.name || 'the project'
  const progress = progressToast(`Adding ${fileName} to ${projectName}…`, {
    id,
    onCancel: () => controller.abort(),
  })
  const outcome = await runAddToProject(
    {
      library: platform.library,
      assets: platform.assets,
      projectSheets: platform.projectSheets,
      desktop: platform.capabilities.userFiles,
      // The drawing sheets go to the background index queue, as intake's runner hands them.
      enqueueIndex: (projectId, sha256s, sizes) =>
        projectSheetIndexQueue({
          storage: platform.projectSheets,
          openReader: (bytes) => openPdf(bytes),
          ocr: createDefaultIntakeOcrDeps(),
        }).enqueue(queueItems(projectId, sha256s, sizes)),
      // Revised drawings are aligned with their earlier revisions, as intake's runner queues them.
      alignRevisions: (projectId, sha256s) => {
        const editor = sharedSetEditor(platform.library)
        revisionAlignmentQueue({
          projectSheets: platform.projectSheets,
          readProject: (each) => editor.read(each),
          editProject: (each, label, change) => editor.edit(each, label, change),
        }).enqueue(queueItems(projectId, sha256s))
      },
    },
    {
      projectId: project.documentId,
      document,
      signal: controller.signal,
      onProgress: (now) => progress.update(addProgressText(fileName, projectName, now)),
      ...(input.choices ? { choices: input.choices } : {}),
    },
  )
  if (outcome.status === 'added') {
    const { level, text } = addResultText(projectName, outcome.result)
    progress.done(level, text)
    return true
  }
  if (outcome.status === 'cancelled') progress.dismiss()
  else progress.done('error', outcome.message)
  return false
}

/** The projects Add to project offers: library projects outside Trash and not archived, by name. */
export const addToProjectChoices = (entries: readonly LibraryEntry[]): LibraryEntry[] =>
  entries
    .filter((entry) => entry.kind === 'project' && !entry.trashed && !entry.archived)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))

/**
 * File › Add to project… (and the library row's): picks a project, lists the clashes of Bring into
 * project (Keep existing / Replace) when there are any, then runs Add to project with its toasts
 * and calls `onAdded`. The platform is the app's (`usePlatform()`).
 */
export function AddToProjectDialog(props: AddToProjectDialogProps) {
  if (!props.open) return null
  return <AddToProjectContents {...props} />
}

function AddToProjectContents({
  open,
  onOpenChange,
  document: given,
  documentId,
  onAdded,
}: AddToProjectDialogProps) {
  const platform = usePlatform()
  const [document, setDocument] = useState<PdfDocument | null>(given)
  const [projects, setProjects] = useState<LibraryEntry[] | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [project, setProject] = useState<ProjectDocument | null>(null)
  const [choices, setChoices] = useState<ReadonlyMap<string, TemplateClashChoice>>(new Map())
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void platform.library.listProjects().then(
      (entries) => live && setProjects(addToProjectChoices(entries)),
      (reason: unknown) => live && setError(messageOf(reason, 'The projects could not be read.')),
    )
    if (!given && documentId)
      void readLibraryPdf(platform.library, documentId).then((read) => {
        if (!live) return
        if (typeof read === 'string') setError(read)
        else setDocument(read)
      })
    return () => {
      live = false
    }
  }, [platform, given, documentId])

  useEffect(() => {
    if (!chosen) return setProject(null)
    let live = true
    setChoices(new Map())
    void platform.library.readProject(chosen).then(
      (read) => live && setProject(read),
      (reason: unknown) => live && setError(messageOf(reason, 'The project could not be read.')),
    )
    return () => {
      live = false
    }
  }, [platform, chosen])

  const clashes = document && project ? bringIntoProjectClashes(document, project) : []
  const add = () => {
    if (!document || !project) return
    onOpenChange(false)
    void addDocumentToProject({ platform, document, project, choices }).then(
      (added) => added && onAdded?.(project.documentId),
    )
  }
  return (
    <DocumentDialog
      open={open}
      onOpenChange={onOpenChange}
      size="md"
      title="Add to project"
      description={`Split ${document?.name || 'this PDF'} into the project’s sheets, with its markups and its conditions.`}
    >
      <DocumentDialogBody>
        {projects === null ? (
          <p className="muted text-sm">Reading the projects…</p>
        ) : projects.length === 0 ? (
          <p className="muted text-sm">No projects. Create a project first.</p>
        ) : (
          <div className="flex flex-col gap-1" role="radiogroup" aria-label="Project">
            {projects.map((entry) => (
              <label
                key={entry.id}
                className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-muted"
                data-add-to-project={entry.id}
              >
                <input
                  type="radio"
                  name="add-to-project"
                  checked={chosen === entry.id}
                  onChange={() => setChosen(entry.id)}
                />
                <span className="truncate">{entry.name || 'Untitled project'}</span>
              </label>
            ))}
          </div>
        )}
        {clashes.length > 0 && (
          <>
            <p className="muted mt-3 text-sm">
              These have the name of something in the project, or are setup the project may share.
            </p>
            <BringClashTable
              clashes={clashes}
              choices={choices}
              setChoices={setChoices}
              storageKey="auxx:pdf-add-to-project:column-widths"
              scrollClassName="max-h-[40dvh]"
            />
          </>
        )}
      </DocumentDialogBody>
      <DocumentDialogActions
        error={error}
        onCancel={() => onOpenChange(false)}
        submitLabel="Add to project"
        submitDisabled={!document || !project}
        onSubmit={add}
      />
    </DocumentDialog>
  )
}

// ── The lend ─────────────────────────────────────────────────────────────────────────────────

/**
 * What the router lends to project Home, the Sheets grid and the library (`lendProjectMode`):
 * the export over a read-only store, and the dialog (over the app's platform, from context).
 */
export function createProjectMode(
  platform: Pick<Platform, 'files' | 'projectSheets' | 'assets' | 'library' | 'cloudDocuments'>,
): ProjectMode {
  const templates = {
    editor: sharedSetEditor(platform.library),
    link: estimateLinkSource,
  }
  let whatIf: TemplateWhatIf | null = null
  const changes: TemplateChangesRun = {
    editor: templates.editor,
    link: estimateLinkSource as TemplateChangesRun['link'],
    whatIf: (project) => {
      whatIf ??= createLibraryPdfQuantitySource({
        library: platform.library,
        assets: platform.assets,
        ...(platform.projectSheets ? { projectSheets: platform.projectSheets } : {}),
      }).templateWhatIf
      return whatIf(project)
    },
  }
  return {
    createSampleProject: () =>
      createSampleProject({
        library: platform.library,
        templates,
        importPdf: async (fileName, bytes) =>
          (
            await importPdfIntoLibrary(
              { library: platform.library, assets: platform.assets },
              fileName,
              bytes,
              // A document of its own: the library may still have the PDF of a sample project
              // deleted since, which holds the seed's markups already.
              { documentId: newPdfId() },
            )
          ).documentId,
        bytes: async (seed) => {
          const { createSampleProjectPdf } = await import('../getting-started/sample-project-pdf')
          return createSampleProjectPdf(seed.pages)
        },
        link: estimateLinkSource,
      }),
    listTemplateChanges: (projectId) => listTemplateChanges(changes, projectId),
    acceptTemplateChanges: async (projectId, keys) => {
      const outcome = await acceptTemplateChanges(changes, projectId, keys)
      return 'refusal' in outcome ? outcome.refusal : null
    },
    followBook: (projectId, also) =>
      followBook(changes, projectId, also).catch((error: unknown) => ({
        moved: [],
        bids: [],
        refusal: error instanceof Error ? error.message : String(error),
      })),
    undoTemplateChanges: (projectId) => undoTemplateChanges(changes, projectId),
    templateChangesUndoable: (projectId) => templateChangesUndoable(changes, projectId),
    previewTakeoffTemplate: (projectId, bookId) =>
      previewTakeoffTemplate(templates, projectId, bookId),
    previewTakeoffStarter: (projectId, starterId) =>
      previewTakeoffStarter(templates, projectId, starterId),
    applyTakeoffTemplate: (projectId, bookId, options) =>
      applyTakeoffTemplate(templates, projectId, bookId, options),
    previewTemplateFromProject: (projectId, target) =>
      previewTemplateFromProject(templates, projectId, target),
    templateFromProject: (projectId, target) =>
      templateFromProject(
        {
          ...templates,
          async placeBook(projectId, bookId) {
            const host = platform.cloudDocuments
            const orgId = host?.status(projectId)?.orgId
            if (host && orgId)
              await host.moveToOrganization({ id: bookId, kind: 'cost-book' }, orgId, {
                sources: 'skip',
              })
          },
        },
        projectId,
        target,
      ),
    exportProjectSheets: (request) =>
      exportProjectSheets({
        platform,
        projectId: request.projectId,
        split: request.split,
        ...(request.sheetIds ? { sheets: { filter: { sheetIds: [...request.sheetIds] } } } : {}),
      }),
    AddToProjectDialog: (props) => (
      <AddToProjectDialog
        open={props.open}
        onOpenChange={props.onOpenChange}
        document={null}
        documentId={props.documentId}
        {...(props.onAdded ? { onAdded: props.onAdded } : {})}
      />
    ),
  }
}
