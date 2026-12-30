/**
 * Clip to board's board picker: the library's boards in the library picker, the boards open in tabs
 * first; New board… at the foot makes one and picks it.
 */
import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { LibraryEntry, LibraryFolder } from '../../persistence/library-entry'
import { Input } from '../../ui/components/input'
import { TreeRow } from '../../ui/components/tree-row'
import { SetPickerDialog, type SetPickerEntry } from '../../ui/set-picker-dialog'

export function BoardPickerDialog({
  listLibrary,
  folders = [],
  openFirst = [],
  description,
  createBoard,
  onPick,
  onClose,
}: {
  listLibrary: () => Promise<LibraryEntry[]>
  folders?: readonly LibraryFolder[]
  /** Boards open in tabs, listed first. */
  openFirst?: readonly string[]
  description: string
  /** New board…: a new board named `name`; resolves to its id, or to the refusal. */
  createBoard: (name: string) => Promise<{ id: string } | string>
  onPick: (board: { id: string; name: string }) => void
  onClose: () => void
}) {
  const [boards, setBoards] = useState<SetPickerEntry[] | null>(null)
  useEffect(() => {
    let live = true
    void listLibrary().then(
      (entries) => {
        if (!live) return
        const rows = entries
          .filter((entry) => entry.kind === 'board' && !entry.trashed)
          .map((entry) => ({
            documentId: entry.id,
            name: entry.name,
            ...(entry.folderId !== undefined && { folderId: entry.folderId }),
          }))
        const rank = (id: string) => {
          const at = openFirst.indexOf(id)
          return at < 0 ? openFirst.length : at
        }
        setBoards(rows.sort((a, b) => rank(a.documentId) - rank(b.documentId)))
      },
      () => {
        if (live) setBoards([])
      },
    )
    return () => {
      live = false
    }
  }, [])
  const [naming, setNaming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const create = () => {
    if (naming === null || !naming.trim() || busy) return
    setBusy(true)
    void createBoard(naming.trim()).then((made) => {
      setBusy(false)
      if (typeof made === 'string') setError(made)
      else onPick({ id: made.id, name: naming.trim() })
    })
  }
  const footer =
    naming === null ? (
      <div data-testid="board-picker-new">
        <TreeRow
          compact
          title="New board…"
          icon={<Plus aria-hidden="true" />}
          onRowClick={() => {
            setError(null)
            setNaming('Detail board')
          }}
        />
      </div>
    ) : (
      <div className="flex flex-col gap-1 px-1 py-0.5">
        <Input
          aria-label="New board name"
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          value={naming}
          disabled={busy}
          onChange={(event) => setNaming(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') create()
            else if (event.key === 'Escape') setNaming(null)
          }}
        />
        <p className={error ? 'text-destructive text-xs' : 'muted text-xs'}>
          {error ?? 'Enter makes the board and clips to it; Esc goes back.'}
        </p>
      </div>
    )
  return (
    <SetPickerDialog
      title="Clip to board"
      description={description}
      entries={boards}
      folders={folders}
      kind="board"
      empty="No board found"
      footer={footer}
      dismissable={naming === null && !busy}
      onCancel={onClose}
      onPick={(entry) => onPick({ id: entry.documentId, name: entry.name })}
    />
  )
}
