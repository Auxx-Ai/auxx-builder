/**
 * The board sidebar's Contents: what is on the board, grouped by kind (`contents-model.ts`). A
 * click selects the item and reveals it (panned to, the zoom kept unless it does not fit); Shift
 * adds the rows from the last one clicked, ⌘/Ctrl adds or removes one; the board's selection
 * highlights its rows. A row's menu (its ⋯ or a right-click) has the selection bar's commands on
 * that item: Rename, Lock, Open source for a clip, Delete, each one board undo step. Nothing is
 * edited in the list but through them.
 */
import { ExternalLink, Lock, LockOpen, Pencil, Pin, Trash2 } from 'lucide-react'
import { SidebarIcon } from '../../../ui/icons/sidebar-icon'
import { type MouseEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { BoardClip } from '../../../board/model'
import { TreeRow } from '../../../ui/components/tree-row'
import { RenameField } from '../../../ui/rename-input'
import { RowContextMenu, RowMenu, RowMenuItem } from '../../../ui/row-menu'
import { Count, countText } from '../../panel/count'
import { SectionRow } from '../../panel/section-row'
import { usePdfSidebarSectionOpen } from '../../panel/sidebar-sections'
import type { BoardSidebarContext } from './board-sidebar-store'
import { boardContents, type ContentsRow, contentsRange } from './contents-model'

const ROW_ICONS = {
  clip: <SidebarIcon id="board-clip" />,
  strip: <SidebarIcon id="board-strip" />,
  frame: <SidebarIcon id="board-frame" />,
  markup: <SidebarIcon id="markups-pdf" />,
} as const

export function BoardContentsSection({
  context,
  query,
}: {
  context: BoardSidebarContext
  query: string
}) {
  const [open, setOpen] = usePdfSidebarSectionOpen('boardContents')
  const { store, selection, sources, drawVersion } = context
  const revision = useSyncExternalStore(store.subscribe, () => store.snapshot)
  const ids = useSyncExternalStore(selection.subscribe, () => selection.get().ids)
  const selected = useMemo(() => new Set(ids), [ids])
  // Read again when the board changes (`revision`) or a clip's PDF arrives (`drawVersion`: its
  // name, pages and versions).
  const contents = useMemo(
    () =>
      boardContents(
        store.document.items,
        (id) => sources.document(id),
        query,
        (id) => sources.registerOf(id),
      ),
    [store, sources, revision, drawVersion, query],
  )
  const anchor = useRef<string | null>(null)
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)

  const click = (row: ContentsRow, event: MouseEvent) => {
    // Frames are not selected on the board yet (DB17): a click shows one.
    if (row.kind === 'frame') {
      context.reveal([row.id])
      return
    }
    if (event.shiftKey && anchor.current) {
      selection.select(contentsRange(contents, anchor.current, row.id), 'add')
      return
    }
    anchor.current = row.id
    if (event.metaKey || event.ctrlKey) {
      selection.select([row.id], 'toggle')
      return
    }
    selection.select([row.id])
    context.reveal([row.id])
  }

  const total = store.document.items.length
  return (
    <SectionRow
      sectionId="boardContents"
      label="Contents"
      icon={<SidebarIcon id="doc-board" />}
      open={open}
      onToggle={() => setOpen(!open)}
      secondary={total ? <Count value={total} title={countText(total, 'item', 'items')} /> : null}
      description="What is on the board; a click selects an item and brings it into view."
    >
      <div data-board-contents="" className="pb-1">
        {!total ? (
          <p className="panel-empty">Nothing on the board yet</p>
        ) : !contents.rows && !contents.connectors ? (
          <p className="panel-empty">Nothing matches the search</p>
        ) : null}
        {contents.groups.map((group) => (
          <div key={group.id} data-board-contents-group={group.id}>
            <TreeRow
              compact
              depth={0}
              label={group.label}
              rowClassName="text-muted-foreground"
              secondary={
                <Count value={group.count} title={countText(group.count, 'item', 'items')} />
              }
            />
            {group.parts.map((part) => (
              <div key={part.id} data-board-contents-part={part.id}>
                {part.label && (
                  <TreeRow
                    compact
                    depth={1}
                    label={part.label}
                    rowClassName="text-muted-foreground"
                    secondary={
                      <Count
                        value={part.rows.length}
                        title={countText(part.rows.length, 'item', 'items')}
                      />
                    }
                  />
                )}
                {part.rows.map((row) => (
                  <ContentsItemRow
                    key={row.id}
                    row={row}
                    depth={part.label ? 2 : 1}
                    selected={selected.has(row.id)}
                    renaming={renaming?.id === row.id ? renaming.name : null}
                    onRenameChange={(name) => setRenaming({ id: row.id, name })}
                    onRenameStart={() => setRenaming({ id: row.id, name: rowName(context, row) })}
                    onRenameEnd={(accept) => {
                      if (accept && renaming) context.rename(row.id, renaming.name)
                      setRenaming(null)
                    }}
                    onClick={(event) => click(row, event)}
                    context={context}
                  />
                ))}
              </div>
            ))}
          </div>
        ))}
        {contents.connectors > 0 && (
          <TreeRow
            compact
            depth={0}
            label="Connectors"
            rowClassName="text-muted-foreground"
            rowProps={{ 'data-board-contents-connectors': String(contents.connectors) }}
            secondary={
              <Count
                value={contents.connectors}
                title={countText(contents.connectors, 'connector', 'connectors')}
              />
            }
          />
        )}
      </div>
    </SectionRow>
  )
}

/** The name Rename starts from: the item's own, else what the row shows. */
function rowName(context: BoardSidebarContext, row: ContentsRow): string {
  const item = context.store.document.items.find((candidate) => candidate.id === row.id)
  return (item && 'name' in item && typeof item.name === 'string' && item.name) || row.label
}

function ContentsItemRow({
  row,
  depth,
  selected,
  renaming,
  onRenameChange,
  onRenameStart,
  onRenameEnd,
  onClick,
  context,
}: {
  row: ContentsRow
  depth: number
  selected: boolean
  /** The name being typed while Rename runs on this row, else null. */
  renaming: string | null
  onRenameChange(name: string): void
  onRenameStart(): void
  onRenameEnd(accept: boolean): void
  onClick(event: MouseEvent): void
  context: BoardSidebarContext
}) {
  const item = context.store.document.items.find((candidate) => candidate.id === row.id)
  const clip = item?.kind === 'clip' ? (item as BoardClip) : null
  const nameable = row.kind === 'clip' || row.kind === 'strip'
  const lockable = row.kind === 'clip' || row.kind === 'markup'
  const menu = (
    <>
      {nameable && (
        <RowMenuItem
          disabled={row.locked}
          title={row.locked ? 'Unlock it first' : undefined}
          onSelect={onRenameStart}
        >
          <Pencil />
          Rename
        </RowMenuItem>
      )}
      {lockable && (
        <RowMenuItem onSelect={() => context.lock([row.id], !row.locked)}>
          {row.locked ? <LockOpen /> : <Lock />}
          {row.locked ? 'Unlock' : 'Lock'}
        </RowMenuItem>
      )}
      {clip && (
        <RowMenuItem onSelect={() => context.openSource(clip)}>
          <ExternalLink />
          Open source
        </RowMenuItem>
      )}
      <RowMenuItem
        variant="destructive"
        disabled={row.locked}
        title={row.locked ? 'Locked items stay' : undefined}
        onSelect={() => context.remove([row.id])}
      >
        <Trash2 />
        Delete
      </RowMenuItem>
    </>
  )
  const badges = (
    <span className="flex items-center gap-1 text-muted-foreground">
      {row.newer && (
        <span
          className="rounded-sm border border-amber-500/60 px-1 text-[10px] text-amber-700 leading-4 dark:text-amber-300"
          title="A newer version of its page is in the PDF"
          data-contents-newer=""
        >
          Newer
        </span>
      )}
      {row.pinned && <Pin className="size-3" aria-label="Pinned" />}
      {row.locked && <Lock className="size-3" aria-label="Locked" />}
      {row.detail && <span className="max-w-24 truncate text-xs">{row.detail}</span>}
    </span>
  )
  return (
    <RowContextMenu items={menu}>
      <TreeRow
        compact
        depth={depth}
        icon={ROW_ICONS[row.kind]}
        label={
          renaming !== null ? (
            <RenameField
              label="Name"
              value={renaming}
              onChange={onRenameChange}
              onClick={(event) => event.stopPropagation()}
              onAccept={() => onRenameEnd(true)}
              onCancel={() => onRenameEnd(false)}
              onBlur={() => onRenameEnd(true)}
            />
          ) : (
            row.label
          )
        }
        secondary={badges}
        secondaryClassName="min-w-0 shrink"
        active={selected}
        ariaLabel={row.detail ? `${row.label}, ${row.detail}` : row.label}
        rowProps={{
          'data-board-contents-row': row.id,
          'data-board-contents-kind': row.kind,
          'data-selected': selected || undefined,
        }}
        onClick={renaming !== null ? undefined : onClick}
        trailing={<RowMenu label={`Actions ${row.label}`}>{menu}</RowMenu>}
      />
    </RowContextMenu>
  )
}
