/**
 * One document of the library picked from a searchable list grouped by the library's folders: the
 * PDF app's Locate file… and Add to set… in every app's library (builder sidebar plan; before,
 * `src/pdf/project/set-dialogs.tsx`).
 */
import { Building2, Files, FileText, Folder, FolderOpen, LayoutDashboard } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { LibraryFolder } from '../persistence/library-entry'
import { InputGroup, InputGroupInput } from './components/input-group'
import { TreeRow } from './components/tree-row'
import { libraryTree } from './library/library-tree'
import { DocumentIcon } from './document-icon'
import { DocumentDialog, DocumentDialogActions, DocumentDialogBody } from './document-dialog-parts'
import { SearchClearButton } from './components/search-clear'

/** A document the picker lists: its library id, name and folder. */
export interface SetPickerEntry {
  documentId: string
  name: string
  folderId?: string
}

/**
 * One document of the library, picked from a searchable list grouped by the library's folders:
 * Add to set… (the sets) and Locate file… (the PDFs). A click on a row picks it. `entries` null while
 * the library is read.
 */
export function SetPickerDialog({
  title,
  description,
  entries,
  folders = [],
  kind,
  empty,
  onPick,
  onCancel,
  footer,
  dismissable,
}: {
  title: string
  description: string
  entries: readonly SetPickerEntry[] | null
  folders?: readonly LibraryFolder[]
  /** What the list holds: its rows' icon and the search field's placeholder. */
  kind: 'project' | 'pdf' | 'design' | 'board'
  /** What the list says when nothing matches. */
  empty: string
  onPick: (entry: SetPickerEntry) => void
  onCancel: () => void
  /** Below the list, after a rule: Add to set…'s New set… row. */
  footer?: ReactNode
  /** False while a row of `footer` is edited: Escape and a click outside leave the dialog open. */
  dismissable?: boolean
}) {
  const [query, setQuery] = useState('')
  const [closed, setClosed] = useState<readonly string[]>([])
  const tree = libraryTree(
    (entries ?? []).map((entry) => ({
      id: entry.documentId,
      name: entry.name,
      kind,
      trashed: false,
      modifiedAt: null,
      ...(entry.folderId !== undefined && { folderId: entry.folderId }),
    })),
    folders,
    query,
  )
  const byId = new Map((entries ?? []).map((entry) => [entry.documentId, entry]))
  const Icon =
    kind === 'project'
      ? Files
      : kind === 'design'
        ? Building2
        : kind === 'board'
          ? LayoutDashboard
          : FileText
  const searching = !!query.trim()
  const row = (id: string, depth: number) => {
    const entry = byId.get(id)
    if (!entry) return null
    return (
      <div key={id} role="listitem" data-testid="pdf-set-picker-entry">
        <TreeRow
          compact
          depth={depth}
          title={entry.name}
          icon={
            <DocumentIcon id={entry.documentId}>
              <Icon aria-hidden="true" />
            </DocumentIcon>
          }
          onRowClick={() => onPick(entry)}
        />
      </div>
    )
  }
  const count = tree.top.length + tree.groups.reduce((sum, group) => sum + group.entries.length, 0)
  return (
    <DocumentDialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel()
      }}
      title={title}
      description={description}
      {...(dismissable !== undefined && { dismissable })}
    >
      <DocumentDialogBody className="gap-1 p-2">
        <InputGroup>
          <InputGroupInput
            aria-label="Search the library"
            placeholder={
              kind === 'project'
                ? 'Search projects…'
                : kind === 'design'
                  ? 'Search designs…'
                  : kind === 'board'
                    ? 'Search boards…'
                    : 'Search PDFs…'
            }
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <SearchClearButton value={query} />
        </InputGroup>
        {entries === null ? (
          <p className="muted px-2 py-1 text-xs">Reading the library…</p>
        ) : count === 0 ? (
          <p className="muted px-2 py-1 text-xs">{empty}</p>
        ) : (
          <div role="list" aria-label={title} className="flex flex-col">
            {tree.groups.map(({ folder, entries: inside }) => {
              const open = searching || !closed.includes(folder.id)
              return (
                <TreeRow
                  key={folder.id}
                  compact
                  title={folder.name}
                  icon={open ? <FolderOpen aria-hidden="true" /> : <Folder aria-hidden="true" />}
                  secondary={String(inside.length)}
                  secondaryPlacement="title"
                  expandable
                  isOpen={open}
                  onToggleOpen={() =>
                    setClosed((before) =>
                      before.includes(folder.id)
                        ? before.filter((id) => id !== folder.id)
                        : [...before, folder.id],
                    )
                  }
                >
                  {inside.map((entry) => row(entry.id, 1))}
                </TreeRow>
              )
            })}
            {tree.top.map((entry) => row(entry.id, 0))}
          </div>
        )}
        {footer && <div className="mt-1 border-t pt-1">{footer}</div>}
      </DocumentDialogBody>
      <DocumentDialogActions onCancel={onCancel} />
    </DocumentDialog>
  )
}
