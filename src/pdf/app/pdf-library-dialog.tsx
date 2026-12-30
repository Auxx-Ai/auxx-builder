/**
 * The library of both kinds shown in the PDF app (File › Library, the welcome screen's Open from
 * library): the design app's `DesignLibrary` over the platform's kind-neutral library, so the PDF
 * app no longer leaves for the design app to show it. A PDF opens as a tab here; a design opens in
 * the design app (`onOpenDesign`). A PDF open in this app is renamed and trashed through the
 * session, so its unsaved changes are kept and its revision stays its own. Sets are listed with the
 * PDFs; opening one shows it in the Set panel (P5-l), and its first member when no PDF is open.
 * Templates are listed under Templates with their sections as chips and a menu: Rename, Duplicate,
 * Update from current PDF…, Set as default for new PDFs, Export `.auxx`, Move to folder, Delete. A
 * PDF or a design is added to a set with Add to set… (set schema 2).
 */
import { useEffect, useState } from 'react'
import { releaseUnusedStorageWhenIdle } from '../../persistence/asset-release'
import {
  browserDrawingIndexStore,
  releaseUnusedDrawingIndex,
} from '../../persistence/drawing-index-store'
import { AUXX_EXTENSION, AUXX_MIME } from '../../persistence/auxx-format'
import type { LibraryEntry, LibraryFolder } from '../../persistence/library-entry'
import { usePlatform } from '../../platform/platform-context'
import { useCloudChanges } from '../../ui/cloud-library'
import { toast } from '../../ui/components/sonner'
import { createProjectInLibrary, isSetCandidateKind } from '../../persistence/set-members'
import { AddToSetDialog } from '../../ui/add-to-set-dialog'
import { createFileInSaveInFolder } from '../../ui/save-in-row'
import { DesignLibrary, type LibraryTemplateActions } from '../../ui/design-library'
import { useLibraryEntries, useLibraryRefresh } from '../../shell/library-store'
import type { PdfSession } from '../session/pdf-session'
import { TEMPLATE_SECTION_LABELS, TEMPLATE_SECTIONS } from '../template/model'
import type { TemplateSaveRequest } from '../template/save-template-dialog'
import { type PdfTemplateStore, usePdfTemplates } from '../template/store'
import { openedBoardStore } from '../board/board-store'
import { renameBoard } from '../board/edits'

const NO_ENTRIES: readonly LibraryEntry[] = []
const NO_FOLDERS: readonly LibraryFolder[] = []

export function PdfLibraryDialog({
  open,
  onOpenChange,
  session,
  version,
  activeDocumentId,
  showDocument,
  closeTabs,
  showSet,
  showBoard,
  onNewBoard,
  setChanged,
  addToSet,
  onOpenDesign,
  onNewDesign,
  onNewPdf,
  onImport,
  templates,
  onSaveTemplate,
  onOpenEstimator,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  session: PdfSession | null
  /** The session's version: the list is read again after its changes while open. */
  version: number
  activeDocumentId: string | null
  /** Opens a PDF of the library as a tab and makes it active. */
  showDocument: (id: string) => void
  /** Closes the tabs of a PDF moved to Trash. */
  closeTabs: (id: string) => void
  /** Shows a set in the Set panel (it has no tab). */
  showSet: (id: string) => void
  /** Opens a detail board as a tab. */
  showBoard: (id: string) => void
  /** New › Detail board: a new board in the library, opened as a tab. */
  onNewBoard: () => void
  /** A set was renamed or moved to Trash here: the Set panel reads it again. */
  setChanged: (id: string) => void
  /** Add to set…: a PDF, design or estimate added to set `setId`; resolves to the refusal, or null. */
  addToSet?: (
    setId: string,
    document: { id: string; name: string; kind: 'pdf' | 'design' | 'estimate' | 'board' },
  ) => Promise<string | null>
  /** Leaves for the design app on the design `id`. */
  onOpenDesign: (id: string) => void
  /** Leaves for the design app's New Design dialog. */
  onNewDesign: () => void
  /** The New PDF dialog (File › New PDF…). */
  onNewPdf: () => void
  /** File › Import…: a PDF or an `.auxx` (a design's goes to the design app). */
  onImport: () => void
  /** The library's templates. */
  templates: PdfTemplateStore
  /** Opens Save as template… / Update template… on the active PDF; null: no PDF is open. */
  onSaveTemplate: ((request: TemplateSaveRequest) => void) | null
  /**
   * Leaves for the Estimator (`ES-1`): a stored estimate or cost book (`id`), or its New dialog of
   * `kind` (no `id`). Absent: estimates and cost books are not listed. The router passes it wherever
   * the platform has the PDF app, so every PDF route has it (the embed has neither).
   */
  onOpenEstimator?: (kind: 'estimate' | 'cost-book' | 'guide', id?: string) => void
}) {
  const { library, assets, files, cloudDocuments, documentFiles, projectSheets } = usePlatform()
  const templateList = usePdfTemplates(templates)
  const [folders, setFolders] = useState(NO_FOLDERS)
  const [listed, setListed] = useState(0)
  // Add to set…: the document.
  const [adding, setAdding] = useState<LibraryEntry | null>(null)
  // A cloud action (Move to organization) changes a link without a session change.
  const cloudChanges = useCloudChanges(cloudDocuments, open)
  // The shared listing: read only while open, again after every action and session change.
  const listing = useLibraryEntries(library, open)
  useLibraryRefresh(library, open, [listed, version, templateList, cloudChanges])
  const entries = listing.failed ? NO_ENTRIES : listing.entries
  useEffect(() => {
    if (!open) return
    let current = true
    void library.listFolders().then(
      (next) => {
        if (current) setFolders(next)
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [open, listed, version, library, templateList, cloudChanges])
  const action = async (run: () => Promise<unknown>): Promise<boolean> => {
    try {
      await run()
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
      return false
    } finally {
      setListed((n) => n + 1)
      // The template store does not hear this tab's own library writes.
      void templates.reload()
    }
  }
  const templateActions = ((): LibraryTemplateActions => {
    const byId = new Map(templateList.templates.map((t) => [t.documentId, t]))
    return {
      sections: (id) => {
        const template = byId.get(id)
        return template
          ? TEMPLATE_SECTIONS.filter((name) => template.sections[name] !== undefined).map(
              (name) => TEMPLATE_SECTION_LABELS[name],
            )
          : []
      },
      newFromPdf: onSaveTemplate && (() => onSaveTemplate({ mode: 'create' })),
      updateFromPdf: onSaveTemplate && ((id) => onSaveTemplate({ mode: 'update', templateId: id })),
      duplicate: (id) => action(() => templates.duplicate(id)),
      setDefault: (id) => action(() => templates.setDefault(id)),
      exportAuxx: (id) =>
        action(async () => {
          const bytes = await templates.exportAuxx(id, {
            bytes: async (assetId) => {
              const blob = await assets.get(assetId)
              return blob
                ? { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type }
                : null
            },
          })
          const name = byId.get(id)?.name.trim() || 'Template'
          await files.saveFile(bytes, `${name}${AUXX_EXTENSION}`, AUXX_MIME)
        }),
    }
  })()
  const storedRevision = async (id: string): Promise<string> =>
    (await library.readLibrary()).documents[id]?.document.revisionId ?? ''
  const isOpen = (id: string, kind: string) => kind === 'pdf' && !!session?.get(id)
  return (
    <>
      <DesignLibrary
        open={open}
        onOpenChange={onOpenChange}
        entries={entries}
        activeId={activeDocumentId ?? undefined}
        // The library opens on Projects.
        initialView="sets"
        sets
        onOpen={async (id, kind) => {
          // A template opens nowhere: its row checks it.
          if (kind === 'template') return false
          if (kind === 'pdf') {
            showDocument(id)
            return true
          }
          if (kind === 'project') {
            showSet(id)
            return true
          }
          if (kind === 'board') {
            showBoard(id)
            return true
          }
          // The open PDFs are saved before the route change unmounts the session.
          if (session && !(await session.flush())) {
            toast.error('A PDF could not be saved. Download it before leaving the PDF app.')
            return false
          }
          if (kind === 'estimate' || kind === 'cost-book' || kind === 'guide') {
            if (!onOpenEstimator) return false
            onOpenEstimator(kind, id)
            return true
          }
          onOpenDesign(id)
          return true
        }}
        onRestore={(id) => action(() => library.restore(id))}
        onPermanentDelete={(id) =>
          action(async () => {
            await library.permanentlyDelete(id, true)
            releaseUnusedStorageWhenIdle(library, assets, projectSheets)
            void releaseUnusedDrawingIndex(library, browserDrawingIndexStore()).catch(() => {})
          })
        }
        onPermanentDeleteMany={(ids) =>
          action(async () => {
            await library.permanentlyDeleteMany(ids, true)
            releaseUnusedStorageWhenIdle(library, assets, projectSheets)
            void releaseUnusedDrawingIndex(library, browserDrawingIndexStore()).catch(() => {})
          })
        }
        onTrash={(id, kind) =>
          action(async () => {
            const board = kind === 'board' ? openedBoardStore(id) : null
            if (board) {
              // An open board: its pending edits saved first, its tabs closed.
              await board.flush()
              await library.trash(id, board.document.revisionId)
              closeTabs(id)
            } else if (session && isOpen(id, kind)) {
              const result = await session.trash(id)
              if (result.status === 'refused') throw new Error(result.message)
              closeTabs(id)
            } else {
              await library.trash(id, await storedRevision(id))
              if (kind === 'project') setChanged(id)
            }
          })
        }
        onRename={(id, name, kind) =>
          action(async () => {
            const board = kind === 'board' ? openedBoardStore(id) : null
            if (board) {
              // An open board is renamed as one of its edits, so its next save does not conflict.
              const result = board.run(renameBoard(name), 'Rename')
              if (!result.ok) throw new Error(result.error)
              await board.flush()
            } else if (session && isOpen(id, kind)) {
              const result = session.rename(id, name)
              if (result.status === 'rejected') throw new Error(result.errors[0])
              await session.flush(id)
            } else {
              await library.renameDocument(id, name, await storedRevision(id))
              if (kind === 'project') setChanged(id)
            }
          })
        }
        onNewDesign={onNewDesign}
        onNewPdf={onNewPdf}
        onNewBoard={onNewBoard}
        onImport={onImport}
        templates={templateActions}
        folders={{
          list: folders,
          create: async (name) => {
            let folder: LibraryFolder | null = null
            await action(async () => {
              folder = await library.createFolder(name)
            })
            return folder
          },
          rename: (id, name) => action(() => library.renameFolder(id, name)),
          remove: (id) => action(() => library.deleteFolder(id)),
          move: (ids, folderId) => action(() => library.moveToFolder(ids, folderId)),
        }}
        onAddToSet={addToSet ? setAdding : undefined}
        // A shown set that is archived stays shown (SD11); its panel reads the flag.
        onArchiveSet={(id, archived) => action(() => library.archiveProject(id, archived))}
        estimates={
          onOpenEstimator
            ? {
                onNew: (kind) =>
                  void (async () => {
                    if (session && !(await session.flush())) {
                      toast.error(
                        'A PDF could not be saved. Download it before leaving the PDF app.',
                      )
                      return
                    }
                    onOpenEstimator(kind)
                  })(),
              }
            : undefined
        }
      />
      {adding && addToSet && isSetCandidateKind(adding.kind) && (
        <AddToSetDialog
          document={{ id: adding.id, name: adding.name, kind: adding.kind }}
          listProjects={() => library.listProjects()}
          folders={folders}
          addToSet={addToSet}
          createProject={async (name, document) => {
            const created = await createProjectInLibrary(library, name, [document], toast.info)
            // Desktop: a set is a file, written in the Save in folder now.
            if (documentFiles && typeof created !== 'string')
              void createFileInSaveInFolder(
                documentFiles,
                created.documentId,
                'project',
                created.name,
              ).catch(() => {})
            return created
          }}
          onClose={() => setAdding(null)}
        />
      )}
    </>
  )
}
