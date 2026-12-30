/**
 * The project's files (project Home; `PH-8`'s Items side): files added from Items (Add files… in
 * its ⋯ menu, or dropped on the panel) are stored in the asset store, as the Estimator stores an
 * attachment's or a page style's file (`assets.put`, the `assetId` kept on the record), and listed
 * on the project (`addFile`). A file opens in the system's viewer (a new browser tab on its bytes,
 * or its link); a PDF file can be opened as a drawing: copied into the library through the PDF
 * app's lent importer and added as a member, as the Projects dialog's file drop does; Import PDFs…
 * (Drawings' ⋯, Home's Drawings › Add › From computer…) does the same with PDFs picked from the
 * computer, and PDFs dropped on Home or the settings dialog (`drop`) too. The files travel in the
 * project's `.auxx` file (`writeProjectAuxx`, `projectFileAssetIds`). Where intake is lent
 * (everywhere but the Shopify embed), PDFs added as drawings go to intake instead: split into
 * project-owned sheet files and filled into the register (`src/platform/project-intake.ts`), after
 * the intake dialog and with the progress panel (`../project-intake/intake-ui.tsx`).
 */
import { addFile, removeFile } from '../../persistence/project-records'
import type { ProjectDocument, ProjectMember } from '../../persistence/project-document'
import { sharedSetEditor } from '../../persistence/set-editor'
import { addSetMembers, setMemberOf } from '../../persistence/set-members'
import { usePlatform } from '../../platform/platform-context'
import { pdfLibraryImporter } from '../../platform/pdf-library-importer'
import type { ProjectFile } from '../../project-records/records'
import { fileDropKind } from '../../shell/file-drop/rules'
import { announcePdfIntake } from '../../shell/pdf-intake'
import { openProjectSheets } from '../../shell/project-sheets-route'
import { toast } from '../components/sonner'
import { projectSheetsIntake, runProjectIntake } from '../project-intake/intake-ui'

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

export interface ProjectFileActions {
  /** Asks for files and adds them to the project. */
  pick: () => void
  /** Adds `files` (dropped on the panel) to the project. */
  add: (files: readonly File[]) => void
  /** Opens `file` in the system's viewer. */
  open: (file: ProjectFile) => void
  /**
   * Copies PDF `file` into the library as a member of the project; resolves to its id, or null.
   * Split into sheets (intake): the project's Sheets tab opens and it resolves to null.
   */
  openAsDrawing: (file: ProjectFile) => Promise<string | null>
  /** Asks for PDFs and copies them into the library as members of the project (Import PDFs…). */
  importDrawings: () => void
  /**
   * Copies PDFs `files` (dropped on Home's Drawings, or on an app with Add to the project) into the
   * library as members of the project; resolves to their ids, or null when they were not added.
   */
  addDrawings: (files: readonly File[]) => Promise<string[] | null>
  /**
   * Copies PDFs `files` into the library as members of the project kept whole, never split into
   * sheets (a contract, a sketch: the empty Sheets tab's Add a PDF document); resolves to their
   * ids, or null when they were not added.
   */
  addDocuments: (files: readonly File[]) => Promise<string[] | null>
  /** Files dropped on Home or the settings dialog: PDFs as drawings, the others as files. */
  drop: (files: readonly File[]) => void
  remove: (file: ProjectFile) => void
}

/** What Items does with project `setId`'s files; each change is one step of the project's history. */
export function useProjectFileActions(setId: string): ProjectFileActions {
  const { library, assets, files } = usePlatform()
  const editor = sharedSetEditor(library)
  const edit = async (label: string, change: (current: ProjectDocument) => ProjectDocument) => {
    const done = await editor.edit(setId, label, change)
    if (!done.ok) toast.error(done.reason)
    return done.ok
  }
  const add = async (picked: readonly File[]) => {
    if (!picked.length) return
    try {
      const stored = await Promise.all(
        picked.map(async (file) => ({
          name: file.name || 'Untitled',
          assetId: (
            await assets.put(await file.arrayBuffer(), file.type || 'application/octet-stream')
          ).id,
        })),
      )
      await edit(stored.length === 1 ? 'Add file' : 'Add files', (current) =>
        stored.reduce((project, file) => addFile(project, file), current),
      )
    } catch (error) {
      toast.error(messageOf(error, 'The files could not be added.'))
    }
  }
  /**
   * Copies PDFs into the library and adds them as members; resolves to their ids, or null. With
   * `whole`, never through intake.
   */
  const asDrawings = async (
    label: string,
    pdfs: readonly { name: string; bytes: () => Promise<Uint8Array> }[],
    whole = false,
  ): Promise<string[] | null> => {
    const sheets = whole ? null : projectSheetsIntake()
    // The intake dialog (drawings or specs, the issue), then the progress panel.
    if (sheets) return runProjectIntake(setId, pdfs, sheets)
    const importer = pdfLibraryImporter()
    if (!importer) {
      toast.error('PDFs cannot be opened as drawings here.')
      return null
    }
    const load = await importer()
    const members: ProjectMember[] = []
    for (const pdf of pdfs) {
      const { documentId } = await load(pdf.name, await pdf.bytes())
      members.push(await setMemberOf(library, { id: documentId, name: pdf.name, kind: 'pdf' }))
    }
    const ok = await edit(label, (current) => addSetMembers(current, members))
    if (!ok) return null
    const ids = members.map((member) => member.documentId)
    // A volume of several disciplines is offered a split once indexed.
    announcePdfIntake({ projectId: setId, documentIds: ids })
    return ids
  }
  const addPicked = async (picked: readonly File[], whole: boolean): Promise<string[] | null> => {
    if (!picked.length) return []
    try {
      return await asDrawings(
        picked.length === 1 ? 'Import PDF' : 'Import PDFs',
        picked.map((file) => ({
          name: file.name || 'Untitled.pdf',
          bytes: async () => new Uint8Array(await file.arrayBuffer()),
        })),
        whole,
      )
    } catch (error) {
      toast.error(messageOf(error, 'The PDFs could not be imported.'))
      return null
    }
  }
  const addDrawings = (picked: readonly File[]) => addPicked(picked, false)
  const bytesOf = async (file: ProjectFile): Promise<Blob> => {
    if (file.assetId) {
      const blob = await assets.get(file.assetId)
      if (!blob) throw new Error(`The file of ${file.name} is not in this browser's storage.`)
      return blob
    }
    if (file.url) return (await fetch(file.url)).blob()
    throw new Error(`${file.name} has no file.`)
  }
  return {
    pick: () =>
      void files.pickFiles('', true).then(add, (error: unknown) => {
        toast.error(messageOf(error, 'The files could not be read.'))
      }),
    add: (picked) => void add(picked),
    open: (file) => {
      if (file.url && !file.assetId) {
        window.open(file.url, '_blank', 'noopener')
        return
      }
      // Opened at once so the pop-up keeps the click's gesture; the bytes follow.
      const view = window.open('', '_blank')
      void bytesOf(file).then(
        (blob) => {
          const url = URL.createObjectURL(blob)
          if (view) view.location.href = url
          else window.open(url, '_blank', 'noopener')
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
        },
        (error: unknown) => {
          view?.close()
          toast.error(messageOf(error, `${file.name} could not be opened.`))
        },
      )
    },
    openAsDrawing: async (file) => {
      try {
        const bytes = async () => new Uint8Array(await (await bytesOf(file)).arrayBuffer())
        const intake = !!projectSheetsIntake()
        const ids = await asDrawings('Open as drawing', [{ name: file.name, bytes }])
        const first = ids?.[0] ?? null
        // Split into sheets: the project's Sheets tab, not the hidden source volume, as a drop on
        // an app does (`shell-frame.tsx`).
        if (first && intake && openProjectSheets({ projectId: setId })) return null
        return first
      } catch (error) {
        toast.error(messageOf(error, `${file.name} could not be opened as a drawing.`))
        return null
      }
    },
    importDrawings: () =>
      void files
        .pickFiles('.pdf,application/pdf', true)
        .then(addDrawings, (error: unknown) =>
          toast.error(messageOf(error, 'The PDFs could not be read.')),
        ),
    addDrawings,
    addDocuments: (picked) => addPicked(picked, true),
    drop: (dropped) => {
      const pdfs = dropped.filter((file) => fileDropKind(file) === 'pdf')
      // One after the other: each is a step of the project's history.
      void add(dropped.filter((file) => !pdfs.includes(file))).then(() => addDrawings(pdfs))
    },
    remove: (file) => void edit('Remove file', (current) => removeFile(current, file.id)),
  }
}
