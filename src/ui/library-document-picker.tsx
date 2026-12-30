/**
 * Checks documents for a dialog in one tree under a search: **Open PDFs** (the documents open in
 * tabs), **Library** (the library's others, by folder) and, with `upload`, **From computer**
 * (files picked with Browse… or dropped on the tree, which the owner imports into the library).
 * Each group is a collapsible row whose checkbox checks all its documents; a search filters every
 * group and opens the ones it lists. Used by the Sets dialog's pickers (`set-document-choices.tsx`)
 * and by Project › Bring in issue's Existing file.
 */
import { FileText, Folder, FolderOpen, Library, MonitorUp, Upload } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import type { LibraryFolder } from '../persistence/library-entry'
import { Button } from './components/button'
import { InputGroup, InputGroupInput } from './components/input-group'
import { Spinner } from './components/spinner'
import { TreeRow } from './components/tree-row'
import { libraryTree } from './library/library-tree'
import { DocumentIcon } from './document-icon'
import { useCheckRange } from './row-selection'
import { useFileDropTarget } from '../shell/ui/file-drop/targets'
import { SearchClearButton } from './components/search-clear'

/** A document the picker lists: its library id, name and folder. */
export interface LibraryPickerItem {
  id: string
  name: string
  folderId?: string
}

type Group = 'open' | 'library' | 'computer'

/** All, some (indeterminate) or none of `ids` checked. */
function checkedState(ids: readonly string[], checked: ReadonlySet<string>) {
  const count = ids.filter((id) => checked.has(id)).length
  return count === 0 ? false : count === ids.length ? true : ('indeterminate' as const)
}

export function LibraryDocumentPicker({
  open: openItems = [],
  entries,
  folders,
  checked,
  onCheckedChange,
  disabled = false,
  noun = 'PDF',
  openTitle,
  upload,
}: {
  /** The documents open in tabs, listed first; empty: no Open group. */
  open?: readonly LibraryPickerItem[]
  /** The first group's title; default "Open PDFs" (Bring in issue: "In this project"). */
  openTitle?: string
  /** The library's documents not in `open`; null while the library is read. */
  entries: readonly LibraryPickerItem[] | null
  folders: readonly LibraryFolder[]
  checked: ReadonlySet<string>
  onCheckedChange: (checked: Set<string>) => void
  disabled?: boolean
  /** What a document is called in the labels ("PDF"). */
  noun?: string
  /** Files from the computer: `pick` asks for them, `importFiles` imports them into the library. */
  upload?: {
    pick: () => Promise<File[]>
    /** The imported documents; refusals are the owner's to report. */
    importFiles: (files: File[]) => Promise<LibraryPickerItem[]>
  }
}) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<Group>>(() => new Set(['open']))
  const [closedFolders, setClosedFolders] = useState<readonly string[]>([])
  const [uploaded, setUploaded] = useState<readonly LibraryPickerItem[]>([])
  const [importing, setImporting] = useState(false)
  // The checks of the latest render: an import that ends later adds to them, not to older ones.
  const latestChecked = useRef(checked)
  latestChecked.current = checked

  const text = query.trim().toLowerCase()
  const searching = text.length > 0
  const matches = (item: LibraryPickerItem) => item.name.toLowerCase().includes(text)
  // A file from the computer is listed under From computer, not in its other group.
  const uploadedIds = new Set(uploaded.map((item) => item.id))
  const openShown = openItems.filter((item) => !uploadedIds.has(item.id) && matches(item))
  const library = entries?.filter((item) => !uploadedIds.has(item.id)) ?? null
  const tree = libraryTree(
    (library ?? []).map((item) => ({ ...item, kind: 'pdf', trashed: false, modifiedAt: null })),
    folders,
    query,
  )
  const libraryIds = [
    ...tree.groups.flatMap((group) => group.entries.map((entry) => entry.id)),
    ...tree.top.map((entry) => entry.id),
  ]
  const uploadedShown = uploaded.filter(matches)
  const selecting = checked.size > 0
  // Shift-click checks the documents shown between the last checked one and it (not those in a
  // closed group or folder).
  const checkRange = useCheckRange([
    ...(openItems.length > 0 && (searching || expanded.has('open'))
      ? openShown.map((item) => item.id)
      : []),
    ...(searching || expanded.has('library')
      ? [
          ...tree.groups.flatMap(({ folder, entries: inside }) =>
            searching || !closedFolders.includes(folder.id) ? inside.map((entry) => entry.id) : [],
          ),
          ...tree.top.map((entry) => entry.id),
        ]
      : []),
    ...(upload && (searching || expanded.has('computer'))
      ? uploadedShown.map((item) => item.id)
      : []),
  ])

  const toggle = (ids: readonly string[], on: boolean) => {
    const next = new Set(checked)
    for (const id of ids) {
      if (on) next.add(id)
      else next.delete(id)
    }
    onCheckedChange(next)
  }
  const isOpen = (group: Group) => searching || expanded.has(group)
  const setOpen = (group: Group, open: boolean) =>
    setExpanded((before) => {
      const next = new Set(before)
      if (open) next.add(group)
      else next.delete(group)
      return next
    })
  const importFiles = async (files: File[]) => {
    if (!upload || !files.length || importing) return
    setImporting(true)
    setOpen('computer', true)
    try {
      const imported = await upload.importFiles(files)
      setUploaded((before) => [
        ...before,
        ...imported.filter((item) => !before.some((known) => known.id === item.id)),
      ])
      onCheckedChange(new Set([...latestChecked.current, ...imported.map((item) => item.id)]))
    } finally {
      setImporting(false)
    }
  }
  // PDFs dropped on the tree: the window's drop layer outlines it and hands them over.
  const treeRef = useRef<HTMLDivElement | null>(null)
  useFileDropTarget(
    treeRef,
    upload && {
      accepts: ['pdf'],
      label: 'Add from computer',
      onDrop: (files) => void importFiles(files),
    },
  )
  const browse = () => {
    if (upload) void upload.pick().then(importFiles)
  }

  const row = (item: LibraryPickerItem, depth: number) => (
    <div key={item.id} role="listitem" data-testid="library-picker-document">
      <TreeRow
        compact
        depth={depth}
        title={item.name}
        icon={
          <DocumentIcon id={item.id}>
            <FileText />
          </DocumentIcon>
        }
        selectable
        selecting={selecting}
        selected={checked.has(item.id)}
        selectionLabel={`Add ${item.name}`}
        toggleSelectionOnRowClick
        onSelectChange={(on, modifiers) => toggle(checkRange.rows(item.id, on, modifiers), on)}
      />
    </div>
  )
  const empty = (message: string) => <p className="muted py-1 pl-14 text-xs">{message}</p>
  /** A group's row: collapsible, with a checkbox over its listed documents. */
  const groupRow = ({
    group,
    title,
    icon,
    ids,
    count,
    actions,
    children,
  }: {
    group: Group
    title: string
    icon: ReactNode
    ids: readonly string[]
    count: string
    actions?: ReactNode
    children: ReactNode
  }) => (
    <TreeRow
      compact
      title={title}
      icon={icon}
      secondary={count}
      secondaryPlacement="title"
      rowClassName="font-medium"
      expandable
      isOpen={isOpen(group)}
      onToggleOpen={() => setOpen(group, !isOpen(group))}
      selectable={ids.length > 0 && !disabled}
      selecting={selecting}
      selected={checkedState(ids, checked)}
      active={false}
      selectionLabel={`Select all ${title.charAt(0).toLowerCase()}${title.slice(1)}`}
      onSelectChange={(on) => toggle(ids, on)}
      actions={actions}
    >
      <div role="list" aria-label={title}>
        {children}
      </div>
    </TreeRow>
  )
  const countOf = (ids: readonly string[]) =>
    ids.length ? `${ids.filter((id) => checked.has(id)).length} of ${ids.length}` : '0'

  return (
    <div className="flex flex-col gap-1 p-2">
      <InputGroup>
        <InputGroupInput
          aria-label={`Search ${noun}s`}
          placeholder={`Search ${noun}s…`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <SearchClearButton value={query} />
      </InputGroup>
      <div ref={treeRef} className="flex flex-col rounded-md">
        {openItems.length > 0 &&
          groupRow({
            group: 'open',
            title: openTitle ?? `Open ${noun}s`,
            icon: <FileText />,
            ids: openShown.map((item) => item.id),
            count: countOf(openShown.map((item) => item.id)),
            children: openShown.length
              ? openShown.map((item) => row(item, 1))
              : empty(`No ${openTitle ? '' : 'open '}${noun} matches.`),
          })}
        {groupRow({
          group: 'library',
          title: 'Library',
          icon: <Library />,
          ids: libraryIds,
          count: library ? countOf(libraryIds) : '…',
          children:
            library === null
              ? empty('Reading the library…')
              : libraryIds.length === 0
                ? empty(
                    searching
                      ? `No ${noun} in the library matches.`
                      : `No other ${noun} in the library.`,
                  )
                : [
                    ...tree.groups.map(({ folder, entries: inside }) => {
                      const ids = inside.map((entry) => entry.id)
                      // A search opens every folder it lists.
                      const folderOpen = searching || !closedFolders.includes(folder.id)
                      return (
                        <TreeRow
                          key={folder.id}
                          compact
                          depth={1}
                          title={folder.name}
                          icon={folderOpen ? <FolderOpen /> : <Folder />}
                          secondary={countOf(ids)}
                          expandable
                          isOpen={folderOpen}
                          onToggleOpen={() =>
                            setClosedFolders((before) =>
                              before.includes(folder.id)
                                ? before.filter((id) => id !== folder.id)
                                : [...before, folder.id],
                            )
                          }
                          selectable={ids.length > 0 && !disabled}
                          selecting={selecting}
                          selected={checkedState(ids, checked)}
                          active={false}
                          selectionLabel={`Select everything in ${folder.name}`}
                          onSelectChange={(on) => toggle(ids, on)}
                        >
                          {inside.map((entry) => row(entry, 2))}
                        </TreeRow>
                      )
                    }),
                    ...tree.top.map((entry) => row(entry, 1)),
                  ],
        })}
        {upload &&
          groupRow({
            group: 'computer',
            title: 'From computer',
            icon: <MonitorUp />,
            ids: uploadedShown.map((item) => item.id),
            count: countOf(uploadedShown.map((item) => item.id)),
            actions: (
              <Button size="xs" variant="ghost" disabled={disabled || importing} onClick={browse}>
                {importing ? <Spinner /> : <Upload />}
                Browse…
              </Button>
            ),
            children: uploadedShown.length
              ? uploadedShown.map((item) => row(item, 1))
              : empty(
                  importing
                    ? 'Adding to the library…'
                    : searching && uploaded.length
                      ? `No ${noun} from the computer matches.`
                      : `Browse… or drop ${noun}s here to add them to the library.`,
                ),
          })}
      </div>
    </div>
  )
}
