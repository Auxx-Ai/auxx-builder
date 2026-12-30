/**
 * The library dialog of the Estimator (`ES-1`) and of the shell on a project page (the app
 * switcher's Design Library…): the shared library dialog listing every kind, so a document opens in
 * its app (`onOpen` routes it out; a template opens nowhere and its row checks it). The list is
 * read from the platform's library while the dialog is open and again after every action; rename,
 * Trash, restore and permanent deletion are the library's kind-neutral methods with the stored
 * revision. A PDF or design joins a set with Add to set….
 */
import { useEffect, useRef, useState } from 'react'
import { releaseUnusedStorageWhenIdle } from '../persistence/asset-release'
import type { DocumentKind, LibraryEntry, LibraryFolder } from '../persistence/library-entry'
import { usePlatform } from '../platform/platform-context'
import {
  addToSetInLibrary,
  createProjectInLibrary,
  isSetCandidateKind,
} from '../persistence/set-members'
import { AddToSetDialog } from './add-to-set-dialog'
import { toast } from './components/sonner'
import { DesignLibrary } from './design-library'
import { deviceLayout } from './lib/device-layout'
import { openingPlace } from './library-opening'
import type { LibraryPlace } from './library-places'
import { rememberedRecentDocuments } from './recent-documents'
import { useLibraryTemplateActions } from './library-template-actions'
import { useLibraryEntries, useLibraryRefresh } from '../shell/library-store'

const NO_ENTRIES: readonly LibraryEntry[] = []
const NO_FOLDERS: readonly LibraryFolder[] = []

export interface LibraryDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
  /** The view shown when the dialog opens (default Projects). */
  initialView?: LibraryPlace
  /** The open document (its row reads Current). */
  activeId?: string
  /** Opens a document of any kind; false keeps the dialog open. */
  onOpen(kind: DocumentKind, id: string): Promise<boolean>
  /** New › Estimate or Cost book; `from`: the place the library showed. */
  onNew(kind: 'estimate' | 'cost-book', from: LibraryPlace): void
  /** Import: the Estimator's Import dialog; absent: no button. */
  onImport?(): void
  /** New › Cost book from company data (the Import dialog for a new book). */
  onCompanyData?(): void
  /** A document was renamed, moved to Trash or restored here (the app reads it again). */
  onChanged?(id: string): void
  /** New › Design and PDF (the other apps' New dialogs); absent: New › Design does nothing. */
  onNewDesign?(): void
  onNewPdf?(): void
}

export function LibraryDialog({
  open,
  onOpenChange,
  initialView = 'sets',
  activeId,
  onOpen,
  onNew,
  onImport,
  onCompanyData,
  onChanged,
  onNewDesign,
  onNewPdf,
}: LibraryDialogProps) {
  const { library, assets, projectSheets, cloudDocuments } = usePlatform()
  const [folders, setFolders] = useState(NO_FOLDERS)
  const [listed, setListed] = useState(0)
  // Add to set… (builder sidebar plan): the PDF or design to add.
  const [adding, setAdding] = useState<LibraryEntry | null>(null)
  // The shared listing, read again after every action.
  const listing = useLibraryEntries(library, open)
  useLibraryRefresh(library, open, [listed])
  const entries = listing.failed ? NO_ENTRIES : listing.entries
  // Decided once per opening, with the first listing: a place never changes under the person.
  const opening = useRef<LibraryPlace | null>(null)
  if (!open) opening.current = null
  else if (!opening.current && listing.loaded)
    opening.current =
      deviceLayout() === 'desktop' ||
      cloudDocuments
        ?.organizations()
        .some(({ documents }) => documents.some(({ kind }) => kind === 'project'))
        ? initialView
        : openingPlace(initialView, entries, rememberedRecentDocuments())
  const templates = useLibraryTemplateActions(open, entries)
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
  }, [open, listed, library])
  const action = async (run: () => Promise<unknown>, id?: string): Promise<boolean> => {
    try {
      await run()
      if (id) onChanged?.(id)
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
      return false
    } finally {
      setListed((n) => n + 1)
    }
  }
  const storedRevision = async (id: string): Promise<string> =>
    (await library.readLibrary()).documents[id]?.document.revisionId ?? ''
  return (
    <>
      <DesignLibrary
        open={open}
        onOpenChange={onOpenChange}
        entries={entries}
        activeId={activeId}
        initialView={opening.current ?? initialView}
        sets
        templates={templates}
        estimates={{ onNew, ...(onCompanyData ? { onCompanyData } : {}) }}
        onOpen={async (id, kind) => (kind === 'template' ? false : onOpen(kind, id))}
        onRestore={(id) => action(() => library.restore(id), id)}
        onPermanentDelete={(id) =>
          action(async () => {
            await library.permanentlyDelete(id, true)
            releaseUnusedStorageWhenIdle(library, assets, projectSheets)
          }, id)
        }
        onPermanentDeleteMany={(ids) =>
          action(async () => {
            await library.permanentlyDeleteMany(ids, true)
            releaseUnusedStorageWhenIdle(library, assets, projectSheets)
          })
        }
        onTrash={(id) => action(async () => library.trash(id, await storedRevision(id)), id)}
        onRename={(id, name) =>
          action(async () => library.renameDocument(id, name, await storedRevision(id)), id)
        }
        onNewDesign={() => {
          onOpenChange(false)
          onNewDesign?.()
        }}
        onNewPdf={onNewPdf}
        onImport={onImport}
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
        onAddToSet={setAdding}
      />
      {adding && isSetCandidateKind(adding.kind) && (
        <AddToSetDialog
          document={{ id: adding.id, name: adding.name, kind: adding.kind }}
          listProjects={() => library.listProjects()}
          folders={folders}
          addToSet={(setId, document) => addToSetInLibrary(library, setId, [document], toast.info)}
          createProject={(name, document) =>
            createProjectInLibrary(library, name, [document], toast.info)
          }
          onClose={() => setAdding(null)}
          onAdded={() => setListed((n) => n + 1)}
        />
      )}
    </>
  )
}
