/**
 * The Tool Chest panel (item views plan): the tool sets of this browser as collapsible group
 * headers of an `ItemView`, their tools as its items, in Compact list, List (rows with the tool's
 * picture) or Icons (tiles), chosen in the section menu and saved per browser
 * (`usePdfSectionItemView('toolChest')`). A click on a tool uses it in its use (Draw or Place, T1),
 * an Alt-click in the other once; the armed tool is highlighted. A tool is dragged to another place
 * in its set (several selected ones together; Alt+↑ / Alt+↓ on a focused one, RO4), in the lists
 * and in Icons. The row menus rename, move (`moveMenuEntries`), delete, switch Draw or Place, Save
 * to tool, Apply tool style to selection and Update tool from selection; the set menus add the
 * selection, rename, export and delete; the header's menu adds a set, adds the selection, imports a
 * tool set from this PDF or a PDF file, imports or exports `.auxxtools` files and chooses the view.
 * Tool sets and tools are selected with a click, ⌘/Ctrl-click and Shift-click (`useRowSelection`),
 * and Delete in a row menu acts on the selection when its row is selected.
 */
import {
  Download,
  FileInput,
  FileUp,
  Paintbrush,
  PencilRuler,
  Plus,
  RefreshCw,
  Save,
  Shapes,
  SquarePlus,
  Stamp,
  Trash2,
} from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { type MouseEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '../../ui/components/button'
import { DragCard, DragGhost } from '../../ui/components/drag-ghost'
import { DropdownMenuItem, DropdownMenuSeparator } from '../../ui/components/dropdown-menu'
import { InsertionLine } from '../../ui/components/insertion-line'
import { ItemTile, TileBadge } from '../../ui/components/item-tile'
import { ItemView, type ItemViewGroup } from '../../ui/components/item-view'
import { ItemViewMenuGroups } from '../../ui/components/item-view-menu'
import type { ItemViewSize } from '../../ui/components/item-view-model'
import { TreeRow } from '../../ui/components/tree-row'
import { useExpandScope, useExpandState } from '../../ui/lib/expand/scope'
import { reorderIds, slotToIndex } from '../../ui/hooks/reorder'
import { type ListDropTarget, useListDrag } from '../../ui/hooks/use-list-drag'
import { useRowRename } from '../../ui/rename-input'
import {
  moveMenuEntries,
  RowContextMenu,
  RowMenu,
  RowMenuEntries,
  RowMenuItem,
  RowMenuRename,
  RowMenuSeparator,
} from '../../ui/row-menu'
import { cn } from '../../ui/lib/utils'
import { Count, countText } from '../panel/count'
import { plainClick, useRowSelection } from '../panel/row-selection'
import { SectionRow, sectionChecked } from '../panel/section-row'
import { usePdfSectionItemView, usePdfSidebarSectionOpen } from '../panel/sidebar-sections'
import type { PdfArmedTool, ToolChestActions } from './actions'
import {
  addToolSet,
  deleteTool,
  deleteToolSet,
  moveTools,
  renameTool,
  renameToolSet,
} from './chest'
import type { PdfChestTool } from './model'
import { toolMenuState, toolRowDetail, toolTooltip, toolUseBadge, USE_LABEL } from './panel-rows'
import { useToolPicture } from './picture'
import { toolBadges } from './stamp'
import { pdfToolChestStore, type ToolChestStore, useToolChest } from './store'

export { toolRowDetail }

const BLANK_NAME = 'A name cannot be blank.'

/** The picture box of a tool row in List, CSS px, by size. */
const LIST_PICTURE_PX: Readonly<Record<ItemViewSize, number>> = Object.freeze({
  tiny: 20,
  small: 28,
  medium: 40,
  large: 56,
})

type AssetBytes = (assetId: string) => Promise<Uint8Array | null>

/** A tool's row key: its set's id and its own (tools are selected per set). */
const toolKey = (setId: string, toolId: string) => `${setId}\n${toolId}`

/** A tool of a set as an item of the view (its key joins the set's id and the tool's). */
interface ToolItem {
  key: string
  setId: string
  tool: PdfChestTool
  /** Its place in its set. */
  index: number
  count: number
}

/** A tool's drawn picture on a paper-white box (`useToolPicture`), a quiet box while it draws. */
function ToolPicture({
  tool,
  boxPx,
  assetBytes,
  className,
}: {
  tool: PdfChestTool
  boxPx: number
  assetBytes?: AssetBytes | undefined
  className?: string
}) {
  const box = useMemo(() => ({ widthPx: boxPx, heightPx: boxPx }), [boxPx])
  const url = useToolPicture(tool, box, assetBytes ? { assetBytes } : {})
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-sm border border-border bg-white',
        className,
      )}
      style={{ width: boxPx, height: boxPx }}
      data-pdf-tool-picture={url ? 'drawn' : 'pending'}
    >
      {url && <img src={url} alt="" draggable={false} className="pointer-events-none size-full" />}
    </span>
  )
}

/** The Draw or Place badge of a tile, a button when the tool can switch (T1). */
function UseBadge({
  tool,
  onSwitch,
}: {
  tool: PdfChestTool
  onSwitch: (use: PdfChestTool['use']) => void
}) {
  const badge = toolUseBadge(tool)
  const Icon = tool.use === 'draw' ? PencilRuler : Stamp
  const content = (
    <>
      <Icon aria-hidden="true" className="size-2.5" />
      {badge.text}
    </>
  )
  return (
    <TileBadge
      data-pdf-tool-use={tool.use}
      className="pointer-events-auto flex items-center gap-0.5 p-0"
    >
      {badge.next ? (
        <button
          type="button"
          className="flex items-center gap-0.5 px-1 hover:text-info"
          title={badge.title}
          aria-label={`${tool.name}: ${badge.title}`}
          onClick={(event) => {
            event.stopPropagation()
            if (badge.next) onSwitch(badge.next)
          }}
        >
          {content}
        </button>
      ) : (
        <span className="flex items-center gap-0.5 px-1" title={badge.title}>
          {content}
        </span>
      )}
    </TileBadge>
  )
}

export function PdfToolChestPanel({
  actions,
  store = pdfToolChestStore(),
  canAddSelection,
  armed = null,
  assetBytes,
}: {
  actions: ToolChestActions
  store?: ToolChestStore
  /** Markups are selected (Add to Tool Chest, Apply tool style and Update tool are offered). */
  canAddSelection: boolean
  /** The tool running now (`actions.armedTool()` while its run lasts), highlighted. */
  armed?: PdfArmedTool | null
  /** The session's stored files, for stamps and images in tool pictures. */
  assetBytes?: AssetBytes
}) {
  const chest = useToolChest(store)
  const [view, setView] = usePdfSectionItemView('toolChest')
  // Tool sets start closed; the one set that gains tools (Add to Tool Chest) opens to show them.
  const opened = useExpandState('open')
  const toolCounts = useRef<Map<string, number> | null>(null)
  useEffect(() => {
    const before = toolCounts.current
    toolCounts.current = new Map(chest.sets.map((set) => [set.id, set.tools.length]))
    if (!before) return
    const grown = chest.sets.filter((set) => set.tools.length > (before.get(set.id) ?? 0))
    if (grown.length === 1) opened.setOpen(grown[0].id, true)
  }, [chest])
  const [message, setMessage] = useState<string | null>(null)
  const report = (refusal: string | null | Promise<string | null>) => {
    if (refusal instanceof Promise) void refusal.then(setMessage)
    else setMessage(refusal)
  }
  const renameSet = useRowRename((id, name) => {
    if (!name.trim()) return BLANK_NAME
    store.update((c) => renameToolSet(c, id, name))
    return null
  })
  const renameToolRow = useRowRename((key, name) => {
    if (!name.trim()) return BLANK_NAME
    const [setId, toolId] = key.split('\n')
    store.update((c) => renameTool(c, setId, toolId, name))
    return null
  })
  const [sectionOpen, setSectionOpen] = usePdfSidebarSectionOpen('toolChest')
  const newSet = () => {
    let added = ''
    store.update((c) => addToolSet(c, undefined, { onAdded: (id) => (added = id) }))
    const set = store.get().sets.find((s) => s.id === added)
    if (set) {
      setSectionOpen(true)
      renameSet.start(set.id, set.name)
    }
  }
  // One selection over the rows shown: tool sets, and the tools of the open ones.
  const rowKeys = chest.sets.flatMap((set) => [
    set.id,
    ...(opened.isOpen(set.id) ? set.tools.map((tool) => toolKey(set.id, tool.id)) : []),
  ])
  const selection = useRowSelection(rowKeys)
  /** A row menu acts on the selection when its row is selected, else on its own row. */
  const keysFor = (key: string) => (selection.ids.has(key) ? selection.selection.ids : [key])
  const remove = (keys: readonly string[]) =>
    store.update((c) =>
      keys.reduce((next, key) => {
        const [setId, toolId] = key.split('\n')
        return toolId ? deleteTool(next, setId, toolId) : deleteToolSet(next, setId)
      }, c),
    )
  const deleteLabel = (key: string, one: string) => {
    const count = keysFor(key).length
    return count > 1 ? `Delete ${count} items` : one
  }
  const toggle = opened.toggle
  // The expand and collapse keys: the tool sets, which hold tools (an empty one is no level).
  const expandScope = useExpandScope({
    nodes: () =>
      chest.sets.map((set) => ({
        id: set.id,
        parentId: null,
        hasChildren: set.tools.length > 0,
        open: opened.isOpen(set.id),
      })),
    apply: opened.apply,
  })

  /** The sets as the view's groups, their tools as items. */
  const groups: ItemViewGroup<ToolItem>[] = useMemo(
    () =>
      chest.sets.map((set) => ({
        id: set.id,
        open: opened.isOpen(set.id),
        items: set.tools.map((tool, index) => ({
          key: toolKey(set.id, tool.id),
          setId: set.id,
          tool,
          index,
          count: set.tools.length,
        })),
      })),
    [chest, opened],
  )
  const setsById = new Map(chest.sets.map((set) => [set.id, set]))

  // Tools are dragged within their set (RO6): the shown tools in order, a drop that keeps every
  // set's tools in their set's place only.
  const toolKeys = groups.flatMap((group) =>
    group.open ? group.items.map((item) => item.key) : [],
  )
  const setOfKey = (key: string) => key.split('\n')[0]
  /** The shown tools' order after a drop at `target`, or null: no change, or out of its set. */
  const droppedOrder = (movingIds: readonly string[], target: ListDropTarget) => {
    if (target.kind !== 'slot' || new Set(movingIds.map(setOfKey)).size !== 1) return null
    const toIndex = slotToIndex(toolKeys, movingIds, target.slot)
    if (toIndex === null) return null
    const order = reorderIds(toolKeys, movingIds, toIndex)
    return order.every((key, at) => setOfKey(key) === setOfKey(toolKeys[at])) ? order : null
  }
  const toolDrag = useListDrag({
    ids: toolKeys,
    selectedIds: selection.selection.ids,
    // A grid drag (a vertical line between tiles) while Icons shows tiles side by side.
    layout: 'auto',
    keyboard: true,
    canDrop: (movingIds, target) => droppedOrder(movingIds, target) !== null,
    onStart: (_movingIds, grabId) => {
      if (!selection.ids.has(grabId)) selection.set({ ids: [grabId], anchor: grabId })
    },
    onDrop: (movingIds, target) => {
      const order = droppedOrder(movingIds, target)
      if (!order) return
      const setId = setOfKey(movingIds[0])
      const inSet = order.filter((key) => setOfKey(key) === setId)
      store.update((c) =>
        moveTools(
          c,
          setId,
          movingIds.map((key) => key.split('\n')[1]),
          inSet.indexOf(movingIds[0]),
        ),
      )
    },
  })
  const dragged = toolDrag.drag
  const toolCard = (key: string) => {
    const [setId, toolId] = key.split('\n')
    const tool = setsById.get(setId)?.tools.find((each) => each.id === toolId)
    return (
      <DragCard
        key={key}
        icon={tool?.use === 'draw' ? <SidebarIcon id="pen" /> : <SidebarIcon id="stamp" />}
        name={tool?.name ?? ''}
      />
    )
  }

  /** A plain click uses the tool in its use, an Alt-click in the other once (T1). */
  const clickTool = (item: ToolItem, event: MouseEvent) => {
    selection.click(item.key, event)
    if (plainClick(event)) report(actions.useTool(item.tool.id, { invert: event.altKey }))
  }

  const toolMenu = (item: ToolItem) => {
    const { tool, key, setId, index, count } = item
    const state = toolMenuState(tool, armed, canAddSelection)
    return (
      <>
        <RowMenuItem
          disabled={!state.switchTo}
          title={state.switchTo ? undefined : toolUseBadge(tool).title}
          onSelect={() => report(actions.setUse(tool.id, state.switchTo ?? tool.use))}
        >
          {tool.use === 'draw' ? <Stamp /> : <PencilRuler />}
          {`Use as ${USE_LABEL[tool.use === 'draw' ? 'place' : 'draw']}`}
        </RowMenuItem>
        <RowMenuItem
          disabled={!state.canSave}
          title={
            state.canSave ? undefined : 'Draw with this tool and change its style in the bar first.'
          }
          onSelect={() => report(actions.saveToTool())}
        >
          <Save />
          Save to tool
        </RowMenuItem>
        <RowMenuItem
          disabled={!state.canUseSelection}
          title={state.canUseSelection ? undefined : 'Select markups first.'}
          onSelect={() => report(actions.applyToolStyle(tool.id))}
        >
          <Paintbrush />
          Apply tool style to selection
        </RowMenuItem>
        <RowMenuItem
          disabled={!state.canUseSelection}
          title={state.canUseSelection ? undefined : 'Select markups first.'}
          onSelect={() => report(actions.updateToolFromSelection(tool.id))}
        >
          <RefreshCw />
          Update tool from selection
        </RowMenuItem>
        <RowMenuSeparator />
        <RowMenuRename onSelect={() => renameToolRow.start(key, tool.name)} />
        <RowMenuSeparator />
        <RowMenuEntries
          entries={moveMenuEntries({
            index,
            count,
            onMove: (toIndex) => store.update((c) => moveTools(c, setId, [tool.id], toIndex)),
          })}
        />
        <RowMenuSeparator />
        <RowMenuItem variant="destructive" onSelect={() => remove(keysFor(key))}>
          <Trash2 />
          {deleteLabel(key, 'Delete tool')}
        </RowMenuItem>
      </>
    )
  }

  const renderTool = (
    item: ToolItem,
    context: { mode: 'compact' | 'list' | 'icons'; size: ItemViewSize; boxPx: number },
  ) => {
    const { tool, key } = item
    const renaming = renameToolRow.row(key, `Rename ${tool.name}`)
    const menu = toolMenu(item)
    const selected = selection.ids.has(key)
    const isArmed = armed?.toolId === tool.id
    const tooltip = toolTooltip(tool)
    if (context.mode === 'icons') {
      const badges = toolBadges(tool)
      const tile = (
        <ItemTile
          picture={<ToolPicture tool={tool} boxPx={context.boxPx} assetBytes={assetBytes} />}
          boxPx={context.boxPx}
          caption={tool.name}
          captionContent={
            renaming && (
              <span className="flex items-center justify-center gap-0.5">
                {renaming.titleContent}
                {renaming.actions}
              </span>
            )
          }
          tooltip={tooltip}
          badges={{
            topLeft: (
              <UseBadge tool={tool} onSwitch={(use) => report(actions.setUse(tool.id, use))} />
            ),
            bottomLeft: (badges.scale || badges.count !== null) && (
              <span className="flex min-w-0 gap-0.5">
                {badges.scale && (
                  <TileBadge data-pdf-tool-scale-chip={badges.scaleTitle}>{badges.scale}</TileBadge>
                )}
                {badges.count !== null && (
                  <TileBadge
                    data-pdf-tool-count={badges.count}
                    title={countText(badges.count, 'markup', 'markups')}
                  >
                    {`×${badges.count}`}
                  </TileBadge>
                )}
              </span>
            ),
          }}
          menu={<RowMenu label={`Tool actions ${tool.name}`}>{menu}</RowMenu>}
          current={isArmed}
          selected={selected}
          selecting={selection.selecting}
          onSelectChange={(checked, modifiers) => selection.check(key, checked, modifiers)}
          selectionLabel={`Select tool ${tool.name}`}
          ariaLabel={`Tool ${tool.name}`}
          onClick={renaming ? undefined : (event) => clickTool(item, event)}
          onCaptionDoubleClick={() => renameToolRow.start(key, tool.name)}
        />
      )
      return (
        <div
          data-pdf-tool={tool.id}
          data-pdf-tool-armed={isArmed || undefined}
          data-list-drag-row={key}
          className={cn(dragged?.movingIds.includes(key) && 'opacity-50')}
        >
          {renaming ? tile : <RowContextMenu items={menu}>{tile}</RowContextMenu>}
        </div>
      )
    }
    const pictured = context.mode === 'list'
    const row = (
      <TreeRow
        compact
        depth={2}
        label={
          <span className="flex min-w-0 items-center gap-2" title={tooltip}>
            {pictured && (
              <ToolPicture
                tool={tool}
                boxPx={LIST_PICTURE_PX[context.size]}
                assetBytes={assetBytes}
              />
            )}
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{tool.name}</span>
              {pictured && (
                <span className="truncate text-muted-foreground text-xs">
                  {toolRowDetail(tool)}
                </span>
              )}
            </span>
          </span>
        }
        icon={
          pictured ? undefined : tool.use === 'draw' ? (
            <SidebarIcon id="pen" />
          ) : (
            <SidebarIcon id="stamp" />
          )
        }
        titleContent={renaming?.titleContent}
        secondary={
          renaming || pictured ? undefined : (
            <span className="text-muted-foreground text-xs">{toolRowDetail(tool)}</span>
          )
        }
        ariaLabel={`Tool ${tool.name}`}
        description={`Use ${tool.name}`}
        active={isArmed || selected}
        selectable
        selecting={selection.selecting}
        selected={selected}
        selectionLabel={`Select tool ${tool.name}`}
        onDoubleClick={() => renameToolRow.start(key, tool.name)}
        onSelectChange={(checked, modifiers) => selection.check(key, checked, modifiers)}
        onClick={renaming ? undefined : (event) => clickTool(item, event)}
        trailing={
          renaming?.actions ?? <RowMenu label={`Tool actions ${tool.name}`}>{menu}</RowMenu>
        }
      />
    )
    return (
      <div
        data-pdf-tool={tool.id}
        data-pdf-tool-armed={isArmed || undefined}
        data-list-drag-row={key}
        className={cn(dragged?.movingIds.includes(key) && 'opacity-50')}
      >
        {renaming ? row : <RowContextMenu items={menu}>{row}</RowContextMenu>}
      </div>
    )
  }

  const renderSet = (group: ItemViewGroup<ToolItem>, mode: 'compact' | 'list' | 'icons') => {
    const set = setsById.get(group.id)
    if (!set) return null
    const renaming = renameSet.row(set.id, `Rename ${set.name}`)
    return (
      <TreeRow
        compact
        depth={1}
        label={set.name}
        icon={<SidebarIcon id="tool-set" />}
        titleContent={renaming?.titleContent}
        secondary={
          renaming ? undefined : (
            <Count value={set.tools.length} title={countText(set.tools.length, 'tool', 'tools')} />
          )
        }
        secondaryPlacement="title"
        ariaLabel={`Tool set ${set.name}`}
        active={selection.ids.has(set.id)}
        selectable
        selecting={selection.selecting}
        selected={selection.ids.has(set.id)}
        selectionLabel={`Select tool set ${set.name}`}
        onSelectChange={(checked, modifiers) => selection.check(set.id, checked, modifiers)}
        onClick={renaming ? undefined : (event) => selection.click(set.id, event)}
        onDoubleClick={() => renameSet.start(set.id, set.name)}
        expandable
        expandId={set.tools.length > 0 ? set.id : undefined}
        isOpen={group.open}
        onToggleOpen={() => toggle(set.id)}
        trailing={renaming?.actions}
        endActions={
          renaming ? undefined : (
            <RowMenu label={`Tool set actions ${set.name}`}>
              <DropdownMenuItem
                disabled={!canAddSelection}
                onSelect={() => report(actions.addSelection(set.id))}
              >
                <SquarePlus />
                Add selection to this set
              </DropdownMenuItem>
              <RowMenuRename onSelect={() => renameSet.start(set.id, set.name)} />
              <DropdownMenuItem onSelect={() => report(actions.exportSets([set.id]))}>
                <Download />
                Export tool set…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => remove(keysFor(set.id))}>
                <Trash2 />
                {deleteLabel(set.id, 'Delete tool set')}
              </DropdownMenuItem>
            </RowMenu>
          )
        }
      >
        {/* An empty open set (lists only; a grid header keeps one line): the action when it can run. */}
        {mode !== 'icons' && set.tools.length === 0 && (
          <div className="flex min-h-7 items-center pr-2 pl-16 text-xs text-muted-foreground">
            {canAddSelection ? (
              <Button
                variant="ghost"
                size="xs"
                className="-ml-2"
                onClick={() => report(actions.addSelection(set.id))}
              >
                <SquarePlus />
                Add the selected markups
              </Button>
            ) : (
              <span>No tools yet</span>
            )}
          </div>
        )}
      </TreeRow>
    )
  }

  return (
    <div className="pdf-tool-chest" aria-label="Tool Chest">
      <SectionRow
        sectionId="toolChest"
        label="Tool Chest"
        icon={<SidebarIcon id="panel-tool-chest" />}
        open={sectionOpen}
        onToggle={() => setSectionOpen(!sectionOpen)}
        nested
        selection={{
          selected: sectionChecked(rowKeys, selection.ids),
          selecting: selection.selecting,
          label: 'Select all tool sets and tools',
          onChange: (checked) => selection.set({ ids: checked ? rowKeys : [], anchor: null }),
        }}
        secondary={
          <Count
            value={chest.sets.length}
            title={countText(chest.sets.length, 'tool set', 'tool sets')}
          />
        }
        menu={
          <>
            <DropdownMenuItem onSelect={newSet}>
              <Plus />
              New tool set
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!canAddSelection}
              onSelect={() => report(actions.addSelection())}
            >
              <SquarePlus />
              Add selection to the Tool Chest
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => report(actions.importFromDocument())}>
              <Shapes />
              Import tool set from this PDF
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => report(actions.importFromPdfFile())}>
              <FileInput />
              Import tool set from a PDF file…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => report(actions.importToolsFile())}>
              <FileUp />
              Import .auxxtools file…
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!chest.sets.length}
              onSelect={() => report(actions.exportSets())}
            >
              <Download />
              Export all tool sets…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={selection.selection.ids.length === 0}
              onSelect={() => remove(selection.selection.ids)}
            >
              <Trash2 />
              Delete selected
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <ItemViewMenuGroups view={view} onChange={setView} />
          </>
        }
      >
        {chest.sets.length ? (
          <div
            ref={toolDrag.listRef}
            {...toolDrag.listProps}
            {...expandScope}
            className={cn('relative', dragged?.phase === 'dragging' && 'select-none')}
          >
            <ItemView
              groups={groups}
              getId={(item) => item.key}
              mode={view.mode}
              size={view.size}
              renderGroupHeader={(group, { mode }) => renderSet(group, mode)}
              renderItem={(item, context) => renderTool(item, context)}
              onKeyMove={(key, event) => selection.select(key, { shift: event.shiftKey })}
            />
            {dragged?.phase === 'dragging' && dragged.mark && <InsertionLine mark={dragged.mark} />}
            {dragged && (
              <DragGhost
                pointer={toolDrag.pointer}
                grab={dragged.grab}
                count={dragged.movingIds.length}
                settleTo={dragged.settleTo}
                onSettled={toolDrag.settled}
                cards={[dragged.grabId, ...dragged.movingIds.filter((id) => id !== dragged.grabId)]
                  .slice(0, 4)
                  .map(toolCard)}
              />
            )}
          </div>
        ) : (
          <div className="flex flex-col items-start gap-2 py-2 pr-3 pl-8 text-xs text-muted-foreground">
            <p>No tool sets yet</p>
            <div className="flex flex-wrap gap-1.5">
              <Button variant="outline" size="xs" onClick={newSet}>
                <Plus />
                Create a tool set
              </Button>
              <Button
                variant="outline"
                size="xs"
                onClick={() => report(actions.importFromDocument())}
              >
                <Shapes />
                Import from this PDF
              </Button>
            </div>
          </div>
        )}
        {message && (
          <p role="alert" className="error px-3 text-xs">
            {message}
          </p>
        )}
      </SectionRow>
    </div>
  )
}
