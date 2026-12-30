/**
 * Items by kind (project Home, H13): Drawings by discipline, Models, Estimates, Boards and the
 * project's Files under collapsible headings with their counts, an empty group too ("No boards
 * yet"). A heading's ⋯ offers its New entries (`groupMenu`: New PDF…, New board…). A row opens its
 * document in its app; its ⋯ and a right-click offer Open and Rename (`onRename`). A row is a
 * rename field while renamed (`renameRow`: Rename, or the board New board just made); a file opens
 * in the system's viewer, and a PDF file offers Open as drawing (added as a member, then opened).
 */
import { ChevronRight, ExternalLink, File, FileText, Link2, Trash2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Count } from '../components/count'
import { cn } from '../lib/utils'
import {
  isPdfFile,
  type ProjectDocumentRef,
  type ProjectItemGroupId,
  type ProjectOverview,
  type ProjectRow,
  projectItemGroups,
} from '../project-workspace'
import { RowContextMenu, RowMenu, RowMenuItem, RowMenuRename, RowMenuSeparator } from '../row-menu'
import type { ProjectFile } from '../../project-records/records'
import { DocumentRow, Empty, formatDate } from './parts'
import type { ProjectFileActions } from './project-files'

export function ItemsByKind({
  setId,
  overview,
  files,
  focused,
  onOpen,
  fileActions,
  groupMenu,
  renameRow,
  onRename,
}: {
  setId: string
  overview: ProjectOverview
  files: readonly ProjectFile[]
  focused: ProjectDocumentRef | null
  onOpen: (target: ProjectDocumentRef & { setId: string }) => void
  fileActions: ProjectFileActions
  /** A group's ⋯ menu (its New entries); null: none. */
  groupMenu: (group: ProjectItemGroupId) => ReactNode
  /** A row's rename field with its Accept and Cancel (`useRowRename`'s `row`), or null. */
  renameRow: (id: string, label: string) => { titleContent: ReactNode; actions: ReactNode } | null
  /** A document row's Rename: its row becomes a rename field (`renameRow`). */
  onRename: (row: ProjectRow) => void
}) {
  const groups = projectItemGroups(overview, files)
  const [collapsed, setCollapsed] = useState<ReadonlySet<ProjectItemGroupId>>(new Set())
  const toggle = (id: ProjectItemGroupId) =>
    setCollapsed((before) => {
      const next = new Set(before)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const open = (ref: ProjectDocumentRef) => () => onOpen({ kind: ref.kind, id: ref.id, setId })
  const documentRow = (row: ProjectRow) => {
    const renaming = renameRow(row.id, `Name of ${row.name}`)
    if (renaming)
      return (
        <div key={row.id} className="flex items-center gap-1 px-1 py-0.5" data-project-row={row.id}>
          <div className="min-w-0 flex-1">{renaming.titleContent}</div>
          {renaming.actions}
        </div>
      )
    const items = (
      <>
        <RowMenuItem onSelect={open(row)}>
          <ExternalLink />
          Open
        </RowMenuItem>
        <RowMenuRename onSelect={() => onRename(row)} />
      </>
    )
    return (
      <RowContextMenu key={row.id} items={items}>
        <div className="group/tree-row flex items-center rounded-md hover:bg-accent">
          <div className="min-w-0 flex-1">
            <DocumentRow row={row} selected={focused?.id === row.id} onOpen={open(row)} />
          </div>
          <RowMenu label={`Document actions ${row.name}`}>{items}</RowMenu>
        </div>
      </RowContextMenu>
    )
  }
  return (
    <div className="flex flex-col gap-1 p-1 text-xs" data-project-items-by-kind>
      {groups.map((group) => {
        const shut = collapsed.has(group.id)
        const menu = groupMenu(group.id)
        return (
          <section key={group.id} aria-label={group.label} data-project-item-group={group.id}>
            <div className="group/tree-row flex items-center rounded-md hover:bg-accent">
              <button
                type="button"
                aria-expanded={!shut}
                className="flex min-w-0 flex-1 items-center gap-1 px-1 py-1 text-left font-medium [&_svg]:size-3.5"
                onClick={() => toggle(group.id)}
              >
                <ChevronRight className={cn('transition-transform', !shut && 'rotate-90')} />
                <span className="flex-1">{group.label}</span>
                <span className="font-normal text-muted-foreground tabular-nums">
                  <Count value={group.count} title={`${group.count} in ${group.label}`} />
                </span>
              </button>
              {menu && <RowMenu label={`${group.label} actions`}>{menu}</RowMenu>}
            </div>
            {!shut && (
              <div className="flex flex-col gap-0.5 pl-3">
                {group.count === 0 && <Empty>No {group.label.toLowerCase()} yet</Empty>}
                {group.id === 'drawings' &&
                  group.disciplines.map((discipline) => (
                    <div key={discipline.discipline ?? 'none'} className="flex flex-col gap-0.5">
                      {group.disciplines.length > 1 && (
                        <h3 className="px-2 pt-1 text-[11px] text-muted-foreground">
                          {discipline.label} ({discipline.rows.length})
                        </h3>
                      )}
                      {discipline.rows.map(documentRow)}
                    </div>
                  ))}
                {(group.id === 'models' || group.id === 'estimates' || group.id === 'boards') &&
                  group.rows.map(documentRow)}
                {group.id === 'files' &&
                  group.files.map((file) => (
                    <FileRow
                      key={file.id}
                      file={file}
                      actions={fileActions}
                      onOpenDrawing={(id) => onOpen({ kind: 'pdf', id, setId })}
                    />
                  ))}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}

function FileRow({
  file,
  actions,
  onOpenDrawing,
}: {
  file: ProjectFile
  actions: ProjectFileActions
  onOpenDrawing: (documentId: string) => void
}) {
  const pdf = isPdfFile(file)
  const Icon = file.url && !file.assetId ? Link2 : pdf ? FileText : File
  const items = (
    <>
      <RowMenuItem onSelect={() => actions.open(file)}>
        <ExternalLink />
        Open
      </RowMenuItem>
      {pdf && (
        <RowMenuItem
          data-testid="project-file-open-as-drawing"
          onSelect={() => void actions.openAsDrawing(file).then((id) => id && onOpenDrawing(id))}
        >
          <FileText />
          Open as drawing
        </RowMenuItem>
      )}
      <RowMenuSeparator />
      <RowMenuItem variant="destructive" onSelect={() => actions.remove(file)}>
        <Trash2 />
        Remove from project
      </RowMenuItem>
    </>
  )
  return (
    <RowContextMenu items={items}>
      <div
        className="group/tree-row flex items-center rounded-md hover:bg-accent"
        data-project-file={file.id}
      >
        <button
          type="button"
          title={file.note ?? file.name}
          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left [&_svg]:size-3.5 [&_svg]:shrink-0"
          onClick={() => actions.open(file)}
        >
          <Icon />
          <span className="min-w-0 flex-1 truncate">{file.name}</span>
          <span className="shrink-0 text-muted-foreground">{formatDate(file.addedAt)}</span>
        </button>
        <RowMenu label={`File actions ${file.name}`}>{items}</RowMenu>
      </div>
    </RowContextMenu>
  )
}
