/**
 * The Set tree (`set-tree-model.ts`): one set's members as the builder's and the Estimator's Set
 * section and the PDF app's Set panel all list them, under the app's own section header. The
 * members at the top of the set sit under PDFs, Designs and Estimates, then each folder; a PDF
 * opens to its sheets (the app's `sheets`). It behaves as the other sidebar lists do:
 *
 * - **Open state:** groups, folders and PDFs open and close with their chevron, a group's or a
 *   folder's title too, and stay as they were left, per set and the same in every app
 *   (`useTreeOpen` on `set:<id>`). Groups start open, folders and PDFs closed; the document open
 *   here opens to its sheets, and its folder opens, when it becomes the current one (shown open,
 *   not saved: `reveal`).
 * - **Selection:** a member's icon turns into a checkbox on hover (every checkbox shows while
 *   several are checked); a group's or a folder's checks all its members (all, some, none). A
 *   click selects the member and opens it (the app's `open`; a member the app cannot find:
 *   Locate file… where offered); ⌘/Ctrl-click adds or removes it and Shift-click selects a range,
 *   neither opening anything. The open document is marked by its icon, as the page being read in
 *   Pages.
 * - **Menus:** the ⋯ button and a right-click on a member offer the app's Open items, then the
 *   set's edits: Move up and Move down, the folders, Discipline ▸, Phase ▸ (PDFs) and Remove from
 *   set. On a member of a selection of several, the folder, discipline, phase and remove edits act
 *   on every selected member. A folder offers Rename folder… and Remove folder (its members go to
 *   the top of the set). Every edit is one step of the set's own history (the app's `edit`).
 */
import {
  Check,
  FileSearch,
  FolderInput,
  FolderPlus,
  FolderX,
  Milestone,
  Split,
  Tag,
  Trash2,
} from 'lucide-react'
import type { ColourIconId } from './colour-icons/action-icon'
import { SidebarIcon } from './icons/sidebar-icon'
import { type MouseEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { PDF_ONLY } from '../config/app-edition'
import { DRAWING_PHASE_LABELS, DRAWING_PHASES, type DrawingPhase } from '../guides/phase'
import type { ProjectDocument, ProjectMemberKind } from '../persistence/project-document'
import {
  memberDisciplineNames,
  memberDisciplineText,
  SET_DISCIPLINE_LABELS,
  SET_DISCIPLINES,
} from '../persistence/set-disciplines'
import {
  addSetFolder,
  moveSetMembers,
  removeSetFolder,
  renameSetFolder,
  setMembersDiscipline,
  setMembersFolder,
  setMembersPhase,
  setMemberMoveIndex,
  setMemberPlace,
} from '../persistence/set-edits'
import { removeSetMembers } from '../persistence/set-members'
import { sheetPageRenderer, type SheetPageInfo } from '../shell/sheet-beside'
import { Count, countText } from './components/count'
import { sectionChecked } from './components/section-row'
import { EmptySection } from './components/section'
import { Spinner } from './components/spinner'
import { TREE_ROW_INDENT_PX, TreeRow } from './components/tree-row'
import { DocumentIcon } from './document-icon'
import {
  moveMenuEntries,
  RowContextMenu,
  RowMenu,
  RowMenuEntries,
  RowMenuItem,
  RowMenuSeparator,
  RowMenuSub,
} from './row-menu'
import { plainClick, useRowSelection } from './row-selection'
import { SetNameDialog } from './set-name-dialog'
import { SheetThumbnail } from './sheet-thumbnail'
import {
  type SetTreeMemberLookup,
  type SetTreeMemberRow,
  setTree,
  setTreeOpenKey,
  setTreeRowCollapsed,
  setTreeRowId,
} from './set-tree-model'
import { useTreeOpen } from './sidebar-tree-preference'

export interface SetMembersTreeProps {
  set: ProjectDocument
  /** How the app finds each member (name, found). */
  lookup: SetTreeMemberLookup
  /** The member open here (its `documentId`): marked, opened to its sheets, its folder opened. */
  currentId: string | null
  /** Applies `change` to the set as one step `label` of its history; the app tells a refusal. */
  edit(label: string, change: (set: ProjectDocument) => ProjectDocument): void
  /** A member's click: opens it as the app does; absent for a member: nothing to open here. */
  openerOf(row: SetTreeMemberRow): (() => void) | undefined
  /** The Open items at the top of a member's menu (Open, Open beside, Open in PDF app). */
  openItems?(row: SetTreeMemberRow): ReactNode
  /**
   * More items of one member's menu after its Open items (Split by discipline… of a PDF); absent or
   * null for a row: none.
   */
  memberItems?(row: SetTreeMemberRow): ReactNode
  /** Locate file… for a PDF the app cannot find (the PDF app); absent: not offered. */
  locate?(row: SetTreeMemberRow): void
  /** A found PDF's sheets under its open row; absent: PDFs do not open to their sheets here. */
  sheets?(row: SetTreeMemberRow, depth: number): ReactNode
  /** A PDF's sheet count once known, beside its name. */
  sheetCount?(row: SetTreeMemberRow): number | null
  /** The pointer over a kind's rows: its app loaded ahead. */
  onPreviewKind?(kind: ProjectMemberKind): void
  /** Every kind's group, an empty one too (the rail's Items, for its New entries). */
  allKinds?: boolean
  /** A kind group's ⋯ menu (the rail's Items: New PDF…, New board…); absent or null: none. */
  groupMenu?(kind: ProjectMemberKind): ReactNode
  /** A member's title as a rename field, with its Accept and Cancel (`useRowRename`'s `row`). */
  renameRow?(id: string, label: string): { titleContent: ReactNode; actions: ReactNode } | null
}

type NameRequest =
  | { kind: 'new-folder'; memberIds: readonly string[] }
  | { kind: 'folder'; folderId: string; name: string }

/** Each member kind's colour icon (CI12). */
const KIND_ICONS: Readonly<Record<ProjectMemberKind, ColourIconId>> = {
  pdf: 'doc-pdf',
  design: 'doc-design',
  estimate: 'doc-estimate',
  board: 'doc-board',
}

/** The data attribute on a member's name, by kind (the browser specs find members by it). */
const NAME_ATTRIBUTE: Readonly<Record<ProjectMemberKind, string>> = {
  pdf: 'data-pdf-set-member',
  design: 'data-pdf-set-design',
  estimate: 'data-pdf-set-estimate',
  board: 'data-pdf-set-board',
}

const plural = (count: number) => (count === 1 ? 'document' : 'documents')

export function SetMembersTree(props: SetMembersTreeProps) {
  const { set, currentId, edit } = props
  const allKinds = !!props.allKinds
  const tree = useMemo(
    () => setTree(set, props.lookup, currentId, allKinds),
    [set, props.lookup, currentId, allKinds],
  )
  const selection = useRowSelection(tree.order)
  const treeOpen = useTreeOpen(setTreeOpenKey(set.documentId), setTreeRowCollapsed)
  const [nameRequest, setNameRequest] = useState<NameRequest | null>(null)
  const folders = set.folders ?? []
  const rowsById = useMemo(
    () => new Map(tree.nodes.flatMap((node) => node.rows.map((row) => [row.id, row] as const))),
    [tree],
  )

  // The member open here opens to its sheets, and its folder opens, when it becomes current;
  // revealed, not saved, so a folder the user collapsed stays saved collapsed.
  const opened = useRef<string | null>(null)
  const current = currentId ? rowsById.get(currentId) : undefined
  const sheetsShown = !!props.sheets
  useEffect(() => {
    if (!current || opened.current === `${set.documentId}:${current.id}`) return
    opened.current = `${set.documentId}:${current.id}`
    if (current.kind === 'pdf' && sheetsShown && current.found)
      treeOpen.reveal(setTreeRowId.member(current.id))
    const { folderId } = current.member
    if (folderId !== undefined && folders.some((folder) => folder.id === folderId))
      treeOpen.reveal(setTreeRowId.folder(folderId))
  }, [current, set.documentId, sheetsShown, folders, treeOpen])

  /** The members a row's menu acts on: the selection when the row is in it, else the row. */
  const targetsOf = (row: SetTreeMemberRow): SetTreeMemberRow[] =>
    selection.ids.has(row.id) && selection.ids.size > 1
      ? tree.order.flatMap((id) => (selection.ids.has(id) ? [rowsById.get(id)!] : []))
      : [row]
  const checkAll = (ids: readonly string[], on: boolean) => {
    const given = new Set(ids)
    selection.set({
      ids: tree.order.filter((id) =>
        on ? given.has(id) || selection.ids.has(id) : !given.has(id) && selection.ids.has(id),
      ),
      anchor: selection.selection.anchor,
    })
  }
  const labelOf = (targets: readonly SetTreeMemberRow[]) =>
    targets.length === 1 ? targets[0]!.name : `${targets.length} ${plural(targets.length)}`

  const memberMenu = (row: SetTreeMemberRow) => {
    const targets = targetsOf(row)
    const ids = targets.map((target) => target.id)
    const several = targets.length > 1
    const place = several ? null : setMemberPlace(set, row.id)
    const anyInFolder = targets.some((target) => target.member.folderId !== undefined)
    const allDiscipline = (discipline: string) =>
      targets.every((target) => target.member.discipline === discipline)
    const allPhase = (phase: DrawingPhase | undefined) =>
      targets.every((target) => target.member.phase === phase)
    const opens = !several && props.openItems?.(row)
    const extra = !several && props.memberItems?.(row)
    return (
      <>
        {opens}
        {!several && !row.found && row.kind === 'pdf' && props.locate && (
          <RowMenuItem data-testid="pdf-set-locate" onSelect={() => props.locate?.(row)}>
            <FileSearch />
            Locate file…
          </RowMenuItem>
        )}
        {extra}
        {(opens || extra || (!row.found && props.locate)) && !several && <RowMenuSeparator />}
        {place && (
          <RowMenuEntries
            entries={moveMenuEntries({
              ...place,
              onMove: (toIndex) =>
                edit(`Move ${row.name}`, (next) => {
                  const index = setMemberMoveIndex(next, row.id, toIndex)
                  return index === null ? next : moveSetMembers(next, [row.id], index)
                }),
            })}
          />
        )}
        {anyInFolder && (
          <RowMenuItem
            onSelect={() =>
              edit(`Move ${labelOf(targets)} to the top`, (next) =>
                setMembersFolder(next, ids, null),
              )
            }
          >
            <FolderInput />
            Move to the top of the set
          </RowMenuItem>
        )}
        {folders
          .filter((folder) => targets.some((target) => target.member.folderId !== folder.id))
          .map((folder) => (
            <RowMenuItem
              key={folder.id}
              onSelect={() =>
                edit(`Move ${labelOf(targets)} to ${folder.name}`, (next) =>
                  setMembersFolder(next, ids, folder.id),
                )
              }
            >
              <FolderInput />
              {`Move to ${folder.name}`}
            </RowMenuItem>
          ))}
        <RowMenuItem onSelect={() => setNameRequest({ kind: 'new-folder', memberIds: ids })}>
          <FolderPlus />
          Move to new folder…
        </RowMenuItem>
        {/* Discipline ▸ the fixed list (A11): the guess from the sheet numbers, corrected here. */}
        {targets.some((target) => target.kind !== 'estimate') && (
          <RowMenuSub
            label={
              <>
                <Tag />
                Discipline
              </>
            }
          >
            {SET_DISCIPLINES.map((discipline) => (
              <RowMenuItem
                key={discipline}
                data-testid={`pdf-set-discipline-${discipline}`}
                onSelect={() =>
                  edit(`Discipline of ${labelOf(targets)}`, (next) =>
                    setMembersDiscipline(next, ids, allDiscipline(discipline) ? null : discipline),
                  )
                }
              >
                {allDiscipline(discipline) ? <Check /> : <span className="size-4" />}
                {SET_DISCIPLINE_LABELS[discipline]}
              </RowMenuItem>
            ))}
          </RowMenuSub>
        )}
        {/* Phase ▸ a drawing's own phase (TG3), or the set's. */}
        {targets.every((target) => target.kind === 'pdf') && (
          <RowMenuSub
            label={
              <>
                <Milestone />
                Phase
              </>
            }
          >
            <RowMenuItem
              data-testid="pdf-set-member-phase-inherit"
              onSelect={() =>
                edit(`Phase of ${phaseLabelOf(targets)}`, (next) =>
                  setMembersPhase(next, ids, null),
                )
              }
            >
              {allPhase(undefined) ? <Check /> : <span className="size-4" />}
              {set.phase
                ? `Same as the project (${DRAWING_PHASE_LABELS[set.phase]})`
                : 'Same as the project'}
            </RowMenuItem>
            <RowMenuSeparator />
            {DRAWING_PHASES.map((phase) => (
              <RowMenuItem
                key={phase}
                data-testid={`pdf-set-member-phase-${phase}`}
                onSelect={() =>
                  edit(`Phase of ${phaseLabelOf(targets)}`, (next) =>
                    setMembersPhase(next, ids, phase),
                  )
                }
              >
                {allPhase(phase) ? <Check /> : <span className="size-4" />}
                {DRAWING_PHASE_LABELS[phase]}
              </RowMenuItem>
            ))}
          </RowMenuSub>
        )}
        <RowMenuSeparator />
        <RowMenuItem
          variant="destructive"
          onSelect={() => {
            edit(`Remove ${labelOf(targets)}`, (next) => removeSetMembers(next, ids))
            if (several) selection.set({ ids: [], anchor: null })
          }}
        >
          <Trash2 />
          {several ? `Remove ${targets.length} from project` : 'Remove from project'}
        </RowMenuItem>
      </>
    )
  }

  const memberRow = (row: SetTreeMemberRow, depth: number) => {
    const open = props.openerOf(row)
    const menu = memberMenu(row)
    const rowId = setTreeRowId.member(row.id)
    const expandable = row.kind === 'pdf' && row.found && !!props.sheets
    const isOpen = expandable && treeOpen.isOpen(rowId)
    const sheets = row.kind === 'pdf' ? (props.sheetCount?.(row) ?? null) : null
    const missing = props.locate
      ? `${row.member.fileName || row.name} cannot be found. Use Locate file… to find it.`
      : `${row.name} is not in the library.`
    const { phase } = row.member
    // "Architectural + 2" for a mixed PDF (VS11), every discipline in the tooltip.
    const discipline = memberDisciplineText(row.member)
    const disciplineNames = memberDisciplineNames(row.member)
    return (
      <RowContextMenu key={row.id} items={menu}>
        <TreeRow
          compact
          depth={depth}
          icon={
            <DocumentIcon id={row.found ? row.id : undefined}>
              {row.found ? (
                <span
                  data-current={row.current || undefined}
                  className={row.current ? 'text-info' : undefined}
                >
                  <SidebarIcon id={KIND_ICONS[row.kind]} />
                </span>
              ) : (
                <SidebarIcon id="doc-missing" />
              )}
            </DocumentIcon>
          }
          label={
            <span className="flex min-w-0 items-baseline">
              <span className="truncate" {...{ [NAME_ATTRIBUTE[row.kind]]: row.id }}>
                {row.name}
              </span>
              {discipline && (
                <span
                  className="ml-1.5 shrink-0 text-muted-foreground"
                  data-pdf-set-discipline
                  {...(disciplineNames.length > 1 && { title: disciplineNames.join(', ') })}
                >
                  {discipline}
                </span>
              )}
              {phase && (
                <span
                  className="ml-1.5 min-w-0 shrink-[4] truncate text-muted-foreground"
                  data-pdf-set-member-phase={phase}
                  title={`Its own phase: ${DRAWING_PHASE_LABELS[phase]}`}
                >
                  {DRAWING_PHASE_LABELS[phase]}
                </span>
              )}
            </span>
          }
          ariaLabel={row.name}
          description={row.found ? (row.current ? 'Open here' : undefined) : missing}
          rowClassName={row.found ? undefined : 'text-muted-foreground'}
          rowProps={{ 'data-set-tree-member': row.id }}
          secondary={
            sheets !== null ? (
              <Count value={sheets} title={countText(sheets, 'sheet', 'sheets')} />
            ) : undefined
          }
          secondaryPlacement="title"
          active={selection.ids.has(row.id)}
          selectable
          selecting={selection.selecting}
          selected={selection.ids.has(row.id)}
          selectionLabel={`Select ${row.name}`}
          onSelectChange={(checked, modifiers) => selection.check(row.id, checked, modifiers)}
          onClick={(event: MouseEvent) => {
            selection.click(row.id, event)
            if (!plainClick(event)) return
            if (open) open()
            else if (!row.found && row.kind === 'pdf') props.locate?.(row)
          }}
          expandable={expandable}
          isOpen={isOpen}
          onToggleOpen={() => treeOpen.toggle(rowId)}
          endActions={<RowMenu label={`Member actions ${row.name}`}>{menu}</RowMenu>}
          {...props.renameRow?.(row.id, `Name of ${row.name}`)}
        >
          {isOpen && props.sheets?.(row, depth + 1)}
        </TreeRow>
      </RowContextMenu>
    )
  }

  /** A group's or a folder's checkbox over its members. */
  const groupSelection = (ids: readonly string[], label: string) => ({
    selectable: ids.length > 0,
    selecting: selection.selecting,
    selected: sectionChecked(ids, selection.ids),
    selectionLabel: `Select all ${label}`,
    onSelectChange: (checked: boolean) => checkAll(ids, checked),
  })

  const submitName = (name: string) => {
    const request = nameRequest
    setNameRequest(null)
    if (!request) return
    if (request.kind === 'folder') {
      edit(`Rename folder ${request.name}`, (next) => renameSetFolder(next, request.folderId, name))
      return
    }
    const id = globalThis.crypto.randomUUID()
    const label = `Move ${request.memberIds.length} ${plural(request.memberIds.length)} to ${name}`
    edit(label, (next) => setMembersFolder(addSetFolder(next, name, id), request.memberIds, id))
    // The members moved into the new folder stay in sight.
    treeOpen.setOpen(setTreeRowId.folder(id), true)
  }

  return (
    <>
      {tree.nodes.length === 0 ? (
        <SetEmptyRow depth={0}>
          No documents in this project yet: add them with Manage project…
        </SetEmptyRow>
      ) : (
        tree.nodes.map((node) => {
          const ids = node.rows.map((row) => row.id)
          if (node.type === 'group') {
            const rowId = setTreeRowId.group(node.kind)
            const isOpen = treeOpen.isOpen(rowId)
            const menu = props.groupMenu?.(node.kind)
            return (
              <TreeRow
                key={rowId}
                compact
                depth={0}
                icon={<SidebarIcon id={KIND_ICONS[node.kind]} />}
                label={node.label}
                secondary={
                  <Count
                    value={node.rows.length}
                    title={`${node.rows.length} ${node.label.toLowerCase()}`}
                  />
                }
                secondaryPlacement="title"
                rowProps={{ 'data-set-tree-group': node.kind }}
                expandable
                isOpen={isOpen}
                onToggleOpen={() => treeOpen.toggle(rowId)}
                onPreviewChange={(active) => active && props.onPreviewKind?.(node.kind)}
                endActions={
                  menu ? <RowMenu label={`${node.label} actions`}>{menu}</RowMenu> : undefined
                }
                {...groupSelection(ids, node.label)}
              >
                {isOpen &&
                  (node.rows.length ? (
                    node.rows.map((row) => memberRow(row, 1))
                  ) : (
                    <SetEmptyRow depth={1}>
                      No {node.kind === 'pdf' ? node.label : node.label.toLowerCase()} yet
                    </SetEmptyRow>
                  ))}
              </TreeRow>
            )
          }
          const { folder } = node
          const rowId = setTreeRowId.folder(folder.id)
          const isOpen = treeOpen.isOpen(rowId)
          const menu = (
            <>
              <RowMenuItem
                onSelect={() =>
                  setNameRequest({ kind: 'folder', folderId: folder.id, name: folder.name })
                }
              >
                <FolderInput />
                Rename folder…
              </RowMenuItem>
              <RowMenuItem
                onSelect={() =>
                  edit(`Remove folder ${folder.name}`, (next) => removeSetFolder(next, folder.id))
                }
              >
                <FolderX />
                Remove folder
              </RowMenuItem>
            </>
          )
          return (
            <RowContextMenu key={rowId} items={menu}>
              <TreeRow
                compact
                depth={0}
                icon={<SidebarIcon id={isOpen ? 'doc-folder-open' : 'doc-folder'} />}
                label={folder.name}
                secondary={
                  <Count
                    value={node.rows.length}
                    title={countText(node.rows.length, 'item', 'items')}
                  />
                }
                secondaryPlacement="title"
                rowProps={{ 'data-pdf-set-folder': folder.id }}
                expandable
                isOpen={isOpen}
                onToggleOpen={() => treeOpen.toggle(rowId)}
                endActions={<RowMenu label={`Folder actions ${folder.name}`}>{menu}</RowMenu>}
                {...groupSelection(ids, `in ${folder.name}`)}
              >
                {isOpen &&
                  (node.rows.length ? (
                    node.rows.map((row) => memberRow(row, 1))
                  ) : (
                    <SetEmptyRow depth={1}>No documents in this folder</SetEmptyRow>
                  ))}
              </TreeRow>
            </RowContextMenu>
          )
        })
      )}
      {nameRequest && (
        <SetNameDialog
          title={nameRequest.kind === 'folder' ? 'Rename folder' : 'New folder'}
          description={`Folders group the project’s PDFs${PDF_ONLY ? ' and boards' : ', designs and estimates'}.`}
          label="Folder name"
          initial={nameRequest.kind === 'folder' ? nameRequest.name : 'New folder'}
          submitLabel={nameRequest.kind === 'new-folder' ? 'Create' : 'Rename'}
          onSubmit={submitName}
          onCancel={() => setNameRequest(null)}
        />
      )}
    </>
  )
}

/** The phase edit's label: a PDF's file name, or the count. */
const phaseLabelOf = (targets: readonly SetTreeMemberRow[]) =>
  targets.length === 1
    ? targets[0]!.member.fileName || targets[0]!.name
    : `${targets.length} ${plural(targets.length)}`

/** An empty list in the tree: one `EmptySection` line indented as a row at `depth`. */
export function SetEmptyRow({ depth, children }: { depth: number; children: ReactNode }) {
  return (
    <div style={{ paddingLeft: `${depth * TREE_ROW_INDENT_PX}px` }}>
      <EmptySection orientation="horizontal" title={children} className="my-1 mr-2 min-h-8" />
    </div>
  )
}

/** A sheet's thumbnail box in the Set tree (the PDF app's Set panel's size). */
const SHEET_THUMBNAIL_BOX = 'h-12 w-10'

/**
 * A PDF's sheets read through the shell's sheet port (the builder, the Estimator and the project
 * rail's Files, which do not load the PDF app): labels in page order, `onShow` on a click; with
 * `thumbnails`, each sheet's picture before its label, as the PDF app's Set panel shows them.
 */
export function LibrarySheetRows({
  documentId,
  depth,
  onShow,
  onPages,
  describe,
  thumbnails,
  badge,
}: {
  documentId: string
  depth: number
  onShow: (pageId: string) => void
  /** The pages once read (the row's sheet count). */
  onPages?: (count: number) => void
  /** A sheet row's tooltip. */
  describe: (label: string) => string
  /** Pictures of the sheets, drawn lazily (`SheetThumbnail`); `version` changes with the PDF. */
  thumbnails?: { version: string } | null
  /** What follows a sheet's label (its revision in the project's register). */
  badge?: (pageId: string) => ReactNode
}) {
  const [pages, setPages] = useState<readonly SheetPageInfo[] | string | null>(null)
  const reported = useRef(onPages)
  reported.current = onPages
  useEffect(() => {
    let live = true
    const renderer = sheetPageRenderer()
    if (!renderer) {
      setPages('Sheets cannot be shown here.')
      return
    }
    void renderer
      .then((loaded) => loaded.document(documentId))
      .then(
        (info) => {
          if (!live) return
          setPages('refusal' in info ? info.refusal : info.pages)
          if (!('refusal' in info)) reported.current?.(info.pages.length)
        },
        () => live && setPages('The PDF could not be read.'),
      )
    return () => {
      live = false
    }
  }, [documentId])
  if (pages === null)
    return (
      <TreeRow
        compact
        depth={depth}
        icon={<Spinner aria-label="Reading" />}
        label="Reading sheets…"
      />
    )
  if (typeof pages === 'string') return <SetEmptyRow depth={depth}>{pages}</SetEmptyRow>
  if (!pages.length) return <SetEmptyRow depth={depth}>No sheets</SetEmptyRow>
  return (
    <>
      {pages.map((page) => (
        <TreeRow
          key={page.id}
          compact
          depth={depth}
          icon={thumbnails ? undefined : <SidebarIcon id="doc-sheet" />}
          label={
            <span className="flex min-w-0 items-center gap-2" data-pdf-set-sheet={page.id}>
              {thumbnails && (
                <SheetThumbnail
                  documentId={documentId}
                  pageId={page.id}
                  version={thumbnails.version}
                  className={SHEET_THUMBNAIL_BOX}
                />
              )}
              <span className="truncate">{page.label}</span>
              {badge?.(page.id)}
            </span>
          }
          ariaLabel={page.label}
          description={describe(page.label)}
          onClick={() => onShow(page.id)}
        />
      ))}
    </>
  )
}

/**
 * Split by discipline… in a PDF member's menu, for a PDF found whose home is this project:
 * `onSelect` asks the PDF app for the review (`requestVolumeSplit`). Null for other rows.
 */
export function splitByDisciplineItem(row: SetTreeMemberRow, onSelect: () => void): ReactNode {
  if (row.kind !== 'pdf' || !row.found || row.member.role) return null
  return (
    <RowMenuItem data-testid="pdf-set-split-by-discipline" onSelect={onSelect}>
      <Split />
      Split by discipline…
    </RowMenuItem>
  )
}
