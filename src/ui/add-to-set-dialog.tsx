/**
 * Add to set… (set schema 2): the library's sets in a picker; the one picked takes the document,
 * and a toast names it. Shared by every app's library and the builder's Set section (builder
 * sidebar plan). `exclude`: sets not offered (those already holding it). Archived sets are never
 * offered (sets dialog); New set… at the foot makes a set with the document in it (SD10).
 */
import { Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { LibraryEntry, LibraryFolder } from '../persistence/library-entry'
import type { SetCandidate } from '../persistence/set-members'
import { Button } from './components/button'
import { Input } from './components/input'
import { toast } from './components/sonner'
import { TreeRow } from './components/tree-row'
import { useTouchPointer } from './lib/pointer-kind'
import { SetPickerDialog, type SetPickerEntry } from './set-picker-dialog'

export function AddToSetDialog({
  document,
  listProjects,
  folders = [],
  exclude,
  addToSet,
  createProject,
  onClose,
  onAdded,
}: {
  document: SetCandidate
  /** The library's sets (outside Trash; archived ones are left out here too). */
  listProjects: () => Promise<LibraryEntry[]>
  folders?: readonly LibraryFolder[]
  exclude?: ReadonlySet<string>
  /** Adds `document` to set `setId`; resolves to the refusal, or null. */
  addToSet: (setId: string, document: SetCandidate) => Promise<string | null>
  /**
   * New set… (SD10): a new set named `name` holding `document` (`createProjectInLibrary`); resolves to
   * the set, or to the refusal. Absent: no New set… row.
   */
  createProject?: (
    name: string,
    document: SetCandidate,
  ) => Promise<{ documentId: string; name: string } | string>
  /** Closes the picker: a set was picked, or the picker was cancelled. */
  onClose: () => void
  /** `document` is in set `setId` now (picked, or made with New set…). */
  onAdded?: (setId: string) => void
}) {
  const [sets, setSets] = useState<SetPickerEntry[] | null>(null)
  // The sets are read once, when the picker opens.
  const read = useRef({ listProjects, exclude })
  useEffect(() => {
    let live = true
    const { listProjects, exclude } = read.current
    void listProjects().then(
      (rows) => {
        if (!live) return
        setSets(
          rows
            .filter((row) => !exclude?.has(row.id) && !row.archived)
            .map((row) => ({
              documentId: row.id,
              name: row.name,
              ...(row.folderId !== undefined && { folderId: row.folderId }),
            })),
        )
      },
      () => {
        if (live) setSets([])
      },
    )
    return () => {
      live = false
    }
  }, [])
  /** New set…'s name while it is typed; null: the row. */
  const [naming, setNaming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const touch = useTouchPointer()
  const [error, setError] = useState<string | null>(null)
  const create = () => {
    if (!createProject || naming === null || !naming.trim() || busy) return
    setBusy(true)
    void createProject(naming, document).then((created) => {
      setBusy(false)
      if (typeof created === 'string') {
        setError(created)
        return
      }
      onClose()
      toast.success(`Created ${created.name} with ${document.name}.`)
      onAdded?.(created.documentId)
    })
  }
  const footer = !createProject ? undefined : naming === null ? (
    <div data-testid="add-to-set-new-set">
      <TreeRow
        compact
        title="New project…"
        icon={<Plus aria-hidden="true" />}
        onRowClick={() => {
          setError(null)
          setNaming(`${document.name} project`)
        }}
      />
    </div>
  ) : (
    <div className="flex flex-col gap-1 px-1 py-0.5">
      <Input
        aria-label="New project name"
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
        {error ??
          (touch
            ? `Makes the project with ${document.name} in it.`
            : `Enter makes the project with ${document.name} in it; Esc goes back.`)}
      </p>
      {touch && (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => setNaming(null)}>
            Back
          </Button>
          <Button disabled={busy || !naming.trim()} onClick={create}>
            Create
          </Button>
        </div>
      )}
    </div>
  )
  return (
    <SetPickerDialog
      title="Add to project"
      description={`Choose the project to add ${document.name} to. Nothing is copied.`}
      entries={sets}
      folders={folders}
      kind="project"
      empty="No project found"
      footer={footer}
      dismissable={naming === null && !busy}
      onCancel={onClose}
      onPick={(set) => {
        onClose()
        void addToSet(set.documentId, document).then((refusal) => {
          if (refusal) toast.error(refusal)
          else {
            toast.success(`Added ${document.name} to ${set.name}.`)
            onAdded?.(set.documentId)
          }
        })
      }}
    />
  )
}
