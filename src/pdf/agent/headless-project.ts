/**
 * A project's sheets headless: a project no window shows opened through the same project sheet
 * store its Sheets tab makes (`sheetStoreFor({ kind: 'project' })` over the project document, the
 * platform's sheet storage, the sheet files and the setup and register kept on the project
 * document), its `PdfAgentHost` over that store, and the PDF tools, the background readers and the
 * set tools on it. So measuring, counting, categories, edge tags, zones and the takeoff helpers
 * (`take_off_slab_outline`, `take_off_regions`, `takeoff_beams`, `conditions_from_schedule`) work
 * on a project's sheets with no Sheets tab.
 *
 * **One editor** (RY4 cannot happen here): the project tools (`set_phase`,
 * `resolve_checklist_item` and every set tool) edit the project through a `SetEditor` whose
 * session is this one (`SetEditSession`): the project document the store's setup and register are
 * saved on. A project edit first saves what the store has unsaved and is then saved on the same
 * revision the store knows, and the store takes the setup it changed (the checklist's guides)
 * before the next edit, so the store's next setup save never writes over it. Before each call the
 * project is read again (another window's `set_phase` between calls) while nothing is unsaved.
 *
 * Saving is the runner's: after each call (`ProjectHeadlessBody.save`), the store is flushed
 * (sheets, setup, register); a conflict (another writer's sheet records or setup) is thrown with
 * `code: 'conflict'`, so the in-app runner reopens the project and runs the call once more (H6).
 *
 * **In a workspace** `storage` is the synced one. The store is listened to while the session is
 * open, so it follows others' changes as a tab's does, and a sheet that cannot be fetched stays not
 * loaded (`unavailableSheets`): its edits are refused and the reads say they are partial. `gates`
 * applies the role and the plan as the Sheets tab does, before every tool, and to the project tools
 * too.
 *
 * What the Sheets tab holds that this does not: the scroll and its filters (every sheet is in the
 * view, records loaded on demand), hidden sheets, folds, the index queue and the after-work on
 * open, live editing, notices, rename. Page pictures only through `renderPage` (the window's
 * canvas), else refused with `canvas`. Built for the in-app runner (`src/pdf/headless-entry.ts`);
 * not run in the Worker.
 */
import type { HeadlessKindBinding, HeadlessSession } from '../../agent/core/headless'
import { AgentNeedReached, withAgentNeeds } from '../../agent/core/needs'
import type { AgentChangeCounts, AnyAgentTool } from '../../agent/core/types'
import type { GuideDocument } from '../../guides/document'
import type { PdfPageText } from '../../integrations/pdf/text'
import type { LibraryEntry } from '../../persistence/library-entry'
import { type ProjectDocument, readProjectDocument } from '../../persistence/project-document'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import { type SetEditSession, SetEditor } from '../../persistence/set-editor'
import { projectSheetsDocumentId } from '../../shell/project-sheets-route'
import type { PdfDocument } from '../model/document'
import { createSheetFileSource } from '../project/sheet-file-source'
import type { PdfReaderHandle } from '../session/pdf-session'
import { sheetStoreFor } from '../store/factory'
import { cachedSheetPageInfo } from '../store/project-pages'
import { projectDocumentRegisterSource } from '../store/project-register-source'
import { projectDocumentSetupSource } from '../store/project-setup'
import type { ProjectSheetStore } from '../store/project-store'
import type { ProjectFlushResult, SheetContentResolver } from '../store/project-types'
import type { PageContent } from '../store/types'
import { pdfChangeCounts } from './changes'
import { createChecklistTools } from './checklist-tools'
import { createPdfDocumentReaderCore } from './document-reader-core'
import { PDF_READ_TOOL_GROUP } from './document-read-tools'
import { createGuideTools } from './guide-tools'
import { headlessPdfReadTools, headlessPdfServices, type PdfHeadlessPorts } from './headless'
import { createPdfAgentHost, type PdfAgentPagePicture, type PdfAgentPageRequest } from './host'
import { PDF_TOOL_NEEDS } from './needs'
import { HEADLESS_PROJECT_SAVE, headlessProjectRecordDeps } from './project-record-tools'
import type { SetToolDeps } from './set-tools'
import { PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS } from './tools'

/** The registry group of the project tools a headless project adds (guides, checklist). */
export const PROJECT_HEADLESS_TOOL_GROUP = 'pdf-project-headless'

/** A project's own ports (the in-app runner's, `projectLocalKind`). */
export interface ProjectHeadlessPorts {
  /** The platform's project sheet storage: the sheets' records, summaries and files. */
  storage: ProjectSheetStorage
  /** The sheet file readers of project `projectId` (`sheetFileResolver`); `close` at the end. */
  content(projectId: string): SheetContentResolver & { close?(): void }
  /** The library's project (`LibraryStore.readProject`). */
  readProject(id: string): Promise<ProjectDocument>
  /** Saves the project over `baseRevisionId` (compare-and-swap); the project as saved. */
  saveProject(document: ProjectDocument, baseRevisionId: string | null): Promise<ProjectDocument>
  /** Opens a reader on a library PDF's bytes (a member PDF read by `documentId`); absent: refused. */
  openReader?(bytes: Uint8Array): Promise<PdfReaderHandle>
  /** Draws a page picture (`canvas`): the window's `renderPagePicture`; absent: refused. */
  renderPage?(input: {
    document: PdfDocument
    pageId: string
    content: PageContent
    request: PdfAgentPageRequest
    author: string
    /**
     * The files of the sheets' image markups (the runner's blobs), drawn reduced and cached as
     * `render_page` draws them in a window; a missing one keeps its placeholder.
     */
    assetBytes?: (assetId: string) => Promise<Uint8Array | null>
  }): Promise<PdfAgentPagePicture>
  /** Image paths inside the user's grants, and the images the cloud fetched (`headless.ts`). */
  imagePaths?: PdfHeadlessPorts['imagePaths']
  cloudImage?: PdfHeadlessPorts['cloudImage']
  /** The company guides (the checklist's); absent: none. */
  guides?(): Promise<GuideDocument[]>
  /** The drawing index's service (`analyze_document`, the regions pass); absent: read only. */
  indexService?: PdfHeadlessPorts['indexService']
  /** Why project `projectId` takes no edits, or only a reviewer's, now; absent: it takes them. */
  gates?(projectId: string): { viewOnly: string | null; reviewer: string | null }
}

/** The committed state of a headless project: a new object after every edit (the step log's). */
export interface ProjectHeadlessDocument {
  readonly project: ProjectDocument
  /** The view of the loaded sheets when the state was made (what the step's counts compare). */
  readonly view: PdfDocument
  readonly edits: number
}

/** What the runner's storage saves (`projectLocalKind`): the store flushed, its revision after. */
export interface ProjectHeadlessBody {
  readonly project: ProjectDocument
  /** Flushes the store; the project's revision after; throws `code: 'conflict'` on a conflict. */
  save(): Promise<string>
}

/** Adjustable policy: how many times a save waits for a running cascade and flushes again. */
export const PROJECT_HEADLESS_SAVE_ROUNDS = 3

const needs = (need: 'canvas' | 'pdf-content' | 'library'): never => {
  throw new AgentNeedReached(need)
}

const isConflict = (error: unknown) =>
  !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'conflict'

/** An error the in-app runner reads as a conflict: it reopens and runs the call once more. */
const conflict = (message: string) => Object.assign(new Error(message), { code: 'conflict' })

/** The parts of a project document the sheet setup is read from (as the Sheets tab compares). */
const setupKey = (project: ProjectDocument) =>
  JSON.stringify([
    project.takeoff ?? null,
    project.sheetSetup ?? null,
    project.guides ?? null,
    project.setupRevision ?? 0,
  ])

const isDirty = (store: ProjectSheetStore) => {
  const dirty = store.dirty()
  return dirty.sheets.length > 0 || dirty.setup || dirty.register
}

/** Why a flush did not write everything, or null. */
function flushProblem(result: ProjectFlushResult): { conflict: boolean; reason: string } | null {
  if (result.error) return { conflict: false, reason: result.error }
  if (result.conflicts.length)
    return {
      conflict: true,
      reason: `Another window saved sheet ${result.conflicts.map((each) => each.number).join(', ')} meanwhile.`,
    }
  if (result.setup === 'conflict')
    return { conflict: true, reason: 'Another window saved the project’s setup meanwhile.' }
  if (result.register === 'conflict')
    return { conflict: true, reason: 'Another window changed the drawing register meanwhile.' }
  return null
}

/** `tools` with `before` awaited before each runs. */
const awaitingFirst = (tools: readonly AnyAgentTool[], before: () => Promise<void>) =>
  tools.map((tool) =>
    Object.freeze({
      ...tool,
      run: async (host: never, input: never) => {
        await before()
        return tool.run(host, input)
      },
    }),
  )

/** Opens a stored project (`ProjectDocument`) as a headless project's sheets. */
export const PROJECT_HEADLESS: HeadlessKindBinding<ProjectHeadlessDocument, ProjectHeadlessPorts> =
  {
    kind: 'pdf',
    async open(body, { ports, kindPorts }): Promise<HeadlessSession<ProjectHeadlessDocument>> {
      if (!kindPorts) throw new Error('A project’s sheets need the project sheet storage here.')
      const read = readProjectDocument(body)
      if (read.status === 'refused') throw new Error(read.errors.join('; '))
      let project = read.document
      const projectId = project.documentId
      const documentId = projectSheetsDocumentId(projectId)
      const { library, blobs } = ports
      // Image markups' files for page pictures; a file the blobs lack draws its placeholder.
      const pictureBytes = async (assetId: string) =>
        blobs ? await blobs.get(assetId).catch(() => null) : null
      // Before the store's first read: an agent takes what it reads as complete, and old heads would
      // answer with old markups, or with no records for a sheet that has some since.
      if ((await kindPorts.storage.refreshHeads?.(projectId)) === false)
        throw new Error(
          'This project’s sheets could not be brought up to date and need a connection.',
        )

      // The setup and the register are saved on the project document, as the Sheets tab saves them.
      const access = {
        project: () => project,
        async save(next: ProjectDocument): Promise<'saved' | 'conflict'> {
          try {
            project = await kindPorts.saveProject(next, project.revisionId)
            return 'saved'
          } catch (error) {
            if (isConflict(error)) return 'conflict'
            throw error
          }
        },
      }
      const content = kindPorts.content(projectId)
      const store = sheetStoreFor({
        kind: 'project',
        projectId,
        documentId,
        project: () => project,
        setup: projectDocumentSetupSource(access),
        register: projectDocumentRegisterSource(access),
        storage: kindPorts.storage,
        content,
        pageInfo: cachedSheetPageInfo(content),
        // The Sheets tab's background reindex is its own; the runner saves after each call.
        reindex: false,
      })
      await store.ready
      // Listened to, so it follows the storage as a tab's store does (a local project: no effect).
      const stopFollowing = store.subscribe(() => {})
      let reviewer: string | null = null
      const applyGates = () => {
        const gates = kindPorts.gates?.(projectId)
        reviewer = gates?.reviewer ?? null
        store.setReviewer(reviewer)
        store.setViewOnly(ports.viewOnly ?? gates?.viewOnly ?? null)
      }
      applyGates()

      // ── Saving ──
      let counted = false
      let edits = 0
      const save = async (): Promise<string> => {
        for (let round = 0; round < PROJECT_HEADLESS_SAVE_ROUNDS; round++) {
          const result = await store.flush()
          const problem = flushProblem(result)
          if (problem)
            throw problem.conflict
              ? conflict(problem.reason)
              : new Error(`The project’s sheets could not be saved: ${problem.reason}`)
          if (result.setup !== 'waiting' && result.register !== 'waiting') break
          // A cascade over sheets not loaded is still writing them: wait for it, then again.
          await Promise.all(store.jobs().map((job) => job.finished.catch(() => {})))
        }
        if (isDirty(store))
          throw new Error('The project’s sheets could not be saved: an update is still running.')
        counted = false
        return project.revisionId
      }

      /** The project read again when another writer moved it on and nothing is unsaved here. */
      const catchUp = async () => {
        applyGates()
        if (isDirty(store)) await save()
        const next = await kindPorts.readProject(projectId).catch(() => null)
        if (!next || next.revisionId === project.revisionId || isDirty(store)) return
        adopt(next)
      }
      const adopt = (next: ProjectDocument) => {
        const before = project
        project = next
        if (setupKey(before) !== setupKey(next)) store.reloadSetup()
        store.refresh()
      }

      // ── One editor: the set tools edit the project this store saves its setup on ──
      const session: SetEditSession = {
        getState: () => ({ set: project, conflict: null }),
        async edit(change) {
          // The store's gates cover its own edits; this one is written past it.
          const gated = store.viewOnly?.() ?? reviewer
          if (gated) return gated
          // `SetEditor.read` caught up first (`catchUp`): what the store had unsaved is saved.
          if (isDirty(store)) return 'The project’s sheets have unsaved changes; try again.'
          const next = change(project)
          if (next === project) return null
          const before = project
          const answer = await access.save(next)
          if (answer === 'conflict') {
            await catchUp().catch(() => {})
            return 'The project was changed in another window meanwhile; try again.'
          }
          // The store takes the setup the edit changed (the checklist's guides) at once.
          if (setupKey(before) !== setupKey(project)) store.reloadSetup()
          store.refresh()
          edits++
          return null
        },
        reload: () => catchUp(),
        catchUp,
      }
      const libraryRecords = library ? headlessProjectRecordDeps(library) : null
      const editor = new SetEditor(
        {
          readProject: (id) =>
            id === projectId
              ? Promise.resolve(structuredClone(project))
              : kindPorts.readProject(id),
          saveProject: async () => {
            throw new Error(HEADLESS_PROJECT_SAVE)
          },
        },
        () => session,
      )

      // ── The host over the store ──
      let selection: readonly string[] = []
      const view = () => store.viewOf()
      const host = createPdfAgentHost({
        document: () => view(),
        history: () => null,
        busy: () => null,
        activeTool: () => null,
        run: (mutate, options) => store.run(mutate, options),
        store: () => store,
        undo: () => store.undo(),
        redo: () => store.redo(),
        selection: () => selection,
        select(ids) {
          selection = [...ids]
        },
        activePageId: () => view().pages[0]?.id ?? null,
        author: () => ports.author ?? 'Agent',
        async pageText(pageId): Promise<PdfPageText> {
          const page = await host.contentOf(pageId)
          return page.reader.pageText(page.sourceIndex)
        },
        renderPage: async (pageId, request) =>
          kindPorts.renderPage
            ? kindPorts.renderPage({
                document: view(),
                pageId,
                content: await host.contentOf(pageId),
                request,
                author: ports.author ?? 'Agent',
                assetBytes: pictureBytes,
              })
            : needs('canvas'),
        services: () => headlessPdfServices(library, blobs, kindPorts),
      })

      // The background reader: other library PDFs, and sheet files by `sf-<sha256>`.
      const entries = async () => (library ? library.entries() : needs('library'))
      const reader = createPdfDocumentReaderCore({
        library: {
          entries: async () =>
            (await entries()).map((entry) => ({
              id: entry.id,
              kind: entry.kind,
              trashed: !!entry.trashed,
              ...(entry.cloudDocumentId ? { cloud: { documentId: entry.cloudDocumentId } } : {}),
            })),
          readPdf: (id) => (library ? library.read(id) : needs('library')),
          bytes: async (assetId) => (blobs ? blobs.get(assetId) : null),
        },
        openReader: (bytes) =>
          kindPorts.openReader ? kindPorts.openReader(bytes) : needs('pdf-content'),
        render: async ({ document, pageId, content, request, author }) =>
          kindPorts.renderPage
            ? kindPorts.renderPage({
                document,
                pageId,
                content,
                request,
                author,
                assetBytes: pictureBytes,
              })
            : needs('canvas'),
        author: () => ports.author ?? 'Agent',
        openPdfs: () => null,
        sheetFiles: createSheetFileSource({
          library: {
            listLibrary: async () =>
              (await entries()).map((entry) => ({
                ...entry,
                trashed: !!entry.trashed,
              })) as unknown as LibraryEntry[],
            readProject: (id) =>
              id === projectId ? Promise.resolve(project) : kindPorts.readProject(id),
          },
          storage: kindPorts.storage,
        }),
      })

      const setDeps: SetToolDeps = {
        library: {
          readProject: (id: string) => editor.read(id),
          saveProject: async () => {
            throw new Error(HEADLESS_PROJECT_SAVE)
          },
          projectsContaining: async (id: string) =>
            libraryRecords ? libraryRecords.library.projectsContaining(id) : [],
          listLibrary: async () =>
            (await entries()).map((entry) => ({
              id: entry.id,
              kind: entry.kind,
              name: entry.name,
              ...(entry.trashed && { trashed: true }),
            })) as LibraryEntry[],
        } as SetToolDeps['library'],
        reader,
        editor,
      }
      const records = libraryRecords ? { ...libraryRecords, editor } : null

      // ── The step log's state ──
      let state: ProjectHeadlessDocument | null = null
      const document = (): ProjectHeadlessDocument => {
        if (!counted && isDirty(store)) {
          counted = true
          edits++
        }
        if (!state || state.edits !== edits) state = { project, view: view(), edits }
        return state
      }

      const tools = (list: readonly AnyAgentTool[]) =>
        awaitingFirst(withAgentNeeds([...list], PDF_TOOL_NEEDS), catchUp)
      return {
        host,
        groups: [
          { group: PDF_AGENT_TOOL_GROUP, tools: awaitingFirst(PDF_AGENT_TOOLS, catchUp) },
          {
            group: PDF_READ_TOOL_GROUP,
            tools: tools(
              headlessPdfReadTools({
                reader,
                setDeps,
                records,
                indexService: kindPorts.indexService,
              }),
            ),
          },
          {
            group: PROJECT_HEADLESS_TOOL_GROUP,
            tools: tools([
              // The takeoff guides and the drawing phase (`set_phase`).
              ...createGuideTools(setDeps),
              // The takeoff checklist (`resolve_checklist_item`).
              ...createChecklistTools({
                ...setDeps,
                guides: () => kindPorts.guides?.().catch(() => []) ?? Promise.resolve([]),
              }),
            ]),
          },
        ],
        provides: [
          'pdf-content',
          'pdf-content-set',
          ...(kindPorts.renderPage ? (['canvas'] as const) : []),
        ],
        document,
        body: (current): ProjectHeadlessBody => ({ project: current.project, save }),
        changeCounts: (before, after): AgentChangeCounts =>
          pdfChangeCounts(before.view, after.view),
        dispose() {
          stopFollowing()
          reader.dispose()
          content.close?.()
        },
      }
    },
  }
