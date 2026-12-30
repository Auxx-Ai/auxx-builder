/**
 * The **Save in** row of the dialogs that create a document (desktop only): the folder the new
 * document's file is written to when Create is pressed, middle-truncated with its full path as the
 * tooltip, and **Choose…** for the native folder picker. There is no Save dialog. The folder starts
 * at the default folder setting, else the folder used last for the kind, else Documents; a name
 * another file has becomes `<Name> 2.pdf` with an inline warning.
 *
 * `useSaveIn` gives the dialog the state and `create(id)`, which writes and links the document
 * (`DocumentFileHost.createFile`). Off desktop (no `documentFiles`) it is null and the row renders
 * nothing.
 */
import { useCallback, useEffect, useState } from 'react'
import type { DocumentKind } from '../persistence/library-entry'
import type { DocumentFileHost, NewFileLocation } from '../platform/platform'
import { useDocumentFiles } from '../platform/platform-context'
import { Button } from './components/button'
import { FieldPanelRow } from './field-panel'

/** `path` shortened in the middle to at most `max` characters (the ends kept, an ellipsis between). */
export function middleTruncate(path: string, max = 40): string {
  if (path.length <= max) return path
  const keep = max - 1
  const head = Math.ceil(keep / 2)
  return `${path.slice(0, head)}…${path.slice(path.length - (keep - head))}`
}

/** The file a new document of `kind` named `name` is written to: `<Name>.pdf` or `<Name>.auxx`. */
export function newDocumentFileName(name: string, kind: DocumentKind): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are refused by file systems
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim()
  return `${cleaned || 'Untitled'}${kind === 'pdf' ? '.pdf' : '.auxx'}`
}

/**
 * Writes a document just created to a free `<Name>.auxx` (or `.pdf`) in the Save in folder its
 * kind starts in and links it, with no dialog and no Save in row (D9): the Sets dialog's + New set
 * and Add to set…'s New set… on desktop. False when it could not (a message has been shown).
 */
export async function createFileInSaveInFolder(
  host: DocumentFileHost,
  id: string,
  kind: DocumentKind,
  name: string,
): Promise<boolean> {
  const folder = await host.newDocumentFolder(kind)
  const fileName = await host.freeFileName(folder, newDocumentFileName(name, kind))
  return host.createFile(id, { folder, fileName })
}

export interface SaveIn {
  /** The folder, or null while it is read. */
  folder: string | null
  /** The file name asked for (`<Name>.pdf`). */
  fileName: string
  /** The free name the file gets (`<Name> 2.pdf` when the asked-for one is taken). */
  freeName: string
  choose(): Promise<void>
  /** Where the file goes now; null while the folder is read. */
  location(): NewFileLocation | null
  /** Writes the created document `id` to its file in the folder and links it (no question). */
  create(id: string): Promise<boolean>
}

/** The Save in state of a dialog creating a `kind` named `name`; null off desktop. */
export function useSaveIn(kind: DocumentKind, name: string): SaveIn | null {
  const host = useDocumentFiles()
  const [folder, setFolder] = useState<string | null>(null)
  const fileName = newDocumentFileName(name, kind)
  const [free, setFree] = useState<{ asked: string; name: string } | null>(null)
  useEffect(() => {
    if (!host) return
    let live = true
    void host
      .newDocumentFolder(kind)
      .then((found) => live && setFolder((current) => current ?? found))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [host, kind])
  useEffect(() => {
    if (!host || !folder) return
    let live = true
    void host
      .freeFileName(folder, fileName)
      .then((name) => live && setFree({ asked: `${folder}\n${fileName}`, name }))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [host, folder, fileName])
  const choose = useCallback(async () => {
    if (!host) return
    const chosen = await host.chooseFolder(folder ?? undefined)
    if (chosen) setFolder(chosen)
  }, [host, folder])
  if (!host) return null
  const freeName = free?.asked === `${folder}\n${fileName}` ? free.name : fileName
  const location = () => (folder ? { folder, fileName: freeName } : null)
  return {
    folder,
    fileName,
    freeName,
    choose,
    location,
    create: async (id) => {
      const where = location()
      return where ? host.createFile(id, where) : false
    },
  }
}

/** The row itself, inside a `FieldPanel`; nothing off desktop. */
export function SaveInRow({ saveIn, disabled }: { saveIn: SaveIn | null; disabled?: boolean }) {
  if (!saveIn) return null
  const { folder, fileName, freeName } = saveIn
  const taken = freeName !== fileName
  return (
    <FieldPanelRow title="Save in">
      <div className="flex w-full min-w-0 flex-col gap-1 px-2 py-1">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="min-w-0 flex-1 truncate text-sm"
            title={folder ?? undefined}
            data-testid="save-in-folder"
          >
            {folder ? middleTruncate(folder) : '…'}
          </span>
          <Button
            variant="ghost"
            size="xs"
            className="shrink-0"
            disabled={disabled}
            aria-label="Choose folder"
            onClick={() => void saveIn.choose()}
          >
            Choose…
          </Button>
        </div>
        <span
          className={taken ? 'text-xs text-warning' : 'muted text-xs'}
          role={taken ? 'alert' : undefined}
          data-testid="save-in-file"
        >
          {taken
            ? `A file with this name is in this folder; saving as ${freeName}`
            : `Saved as ${freeName}`}
        </span>
      </div>
    </FieldPanelRow>
  )
}
