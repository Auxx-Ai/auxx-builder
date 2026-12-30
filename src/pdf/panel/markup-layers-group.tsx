/**
 * The left panel's Markups section (PDF-2 brief, decision 11; a section of its own since October
 * 12): one switch per markup layer, saved on the document as one undoable edit (unlike the PDF
 * layer switches, which belong to the tab); New markup layer, Rename (also a double-click on the
 * row) and Delete in the row menu.
 * Deleting a layer moves its markups to the default layer. A row click selects the layer (with
 * ⌘/Ctrl and Shift as in the builder's trees); a row menu acts on the selection when its row is
 * selected.
 */
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import type { MouseEvent } from 'react'
import { useState } from 'react'
import { DropdownMenuItem, DropdownMenuSeparator } from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import {
  groupState,
  LayerToggleColumns,
  LockToggle,
  VisibilityToggle,
} from '../../ui/components/layer-toggles'
import type { MarkupLayerLocks } from '../app/ports'
import { type RowCheckModifiers, TreeRow } from '../../ui/components/tree-row'
import { TreeRowList } from '../../ui/components/tree-row-list'
import { useRowRename } from '../../ui/rename-input'
import {
  RowContextMenu,
  RowMenu,
  RowMenuDelete,
  RowMenuItem,
  RowMenuRename,
  RowMenuSeparator,
} from '../../ui/row-menu'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import {
  addLayerMutation,
  deleteLayersMutation,
  markupLayerDeleteRefusal,
  renameLayerMutation,
  setLayersVisibleMutation,
} from '../commands/layers'
import { nextListName } from '../settings/markup-statuses'
import { Count, countText } from './count'
import type { SheetQuery } from '../store/types'
import { markupLayerRows } from './markup-layers'
import { SectionRow, sectionChecked } from './section-row'

/** Adds a markup layer named after the last one; returns its id and name, or the refusal. */
export function addMarkupLayer(
  document: PdfDocument,
  run: PdfRunCommand,
): { id: string; name: string } | { refusal: string } {
  const name = nextListName(document.layers, 'Layer')
  let added: string | null = null
  const refusal = run(addLayerMutation(name, { onAdded: (id) => (added = id) }))
  if (refusal) return { refusal }
  return added ? { id: added, name } : { refusal: 'The markup layer was not added.' }
}

const NONE: ReadonlySet<string> = new Set()

export function PdfMarkupLayersSection({
  document,
  run,
  query,
  open,
  onToggle,
  selected = NONE,
  selecting = false,
  onRowClick,
  onRowCheck,
  onAllCheck,
  locks,
}: {
  document: PdfDocument
  run: PdfRunCommand
  /** The document's store's whole-set answers (uses on every page). */
  query: SheetQuery
  open: boolean
  onToggle: () => void
  selected?: ReadonlySet<string>
  /** Several rows of the section are selected: every checkbox shows. */
  selecting?: boolean
  onRowClick?: (id: string, event: MouseEvent) => void
  /** A row's checkbox; `modifiers.shift` (a Shift-click) sets the range from the anchor. */
  onRowCheck?: (id: string, checked: boolean, modifiers: RowCheckModifiers) => void
  /** The section's checkbox: every layer selected, or none. */
  onAllCheck?: (checked: boolean) => void
  /** The tab's locks over the layers (`pick-locks.ts`); absent: no lock buttons. */
  locks?: MarkupLayerLocks | undefined
}) {
  const [error, setError] = useState<string | null>(null)
  const rows = markupLayerRows(document, query)
  const selectedIds = rows.filter((row) => selected.has(row.id)).map((row) => row.id)
  const rename = useRowRename((id, name) => run(renameLayerMutation(id, name)))
  const add = () => {
    const added = addMarkupLayer(document, run)
    setError('refusal' in added ? added.refusal : null)
    if ('id' in added) {
      if (!open) onToggle()
      rename.start(added.id, added.name)
    }
  }
  const setVisible = (ids: readonly string[], visible: boolean) =>
    setError(run(setLayersVisibleMutation(ids, visible)))
  /** The layers of `ids` that can be deleted (the default layer stays). */
  const deletable = (ids: readonly string[]) => ids.filter((id) => !markupLayerDeleteRefusal(id))
  const remove = (ids: readonly string[]) => setError(run(deleteLayersMutation(deletable(ids))))
  const all = rows.map((row) => row.id)
  /**
   * The lock and eye of the layers of `ids` (a row's, or every one on the header). The eye is the
   * saved, undoable visibility; the lock is the tab's only.
   */
  const toggles = (ids: readonly string[], name: string) => {
    const visible = rows.filter((row) => ids.includes(row.id)).map((row) => row.visible)
    return (
      <LayerToggleColumns>
        {locks && (
          <LockToggle
            state={groupState(
              ids.map((id) => (locks.isLocked(id) ? 'locked' : 'unlocked')),
              'unlocked',
            )}
            name={name}
            onToggle={() =>
              locks.setLocked(
                ids,
                ids.some((id) => !locks.isLocked(id)),
              )
            }
          />
        )}
        <VisibilityToggle
          state={groupState(
            visible.map((on) => (on ? 'shown' : 'hidden')),
            'shown',
          )}
          name={name}
          disabledReason={ids.length ? undefined : 'No markup layers'}
          data={
            ids.length === 1
              ? { 'data-markup-layer-visible': visible[0] ? 'true' : 'false' }
              : undefined
          }
          onToggle={() => setVisible(ids, !visible.some(Boolean))}
        />
      </LayerToggleColumns>
    )
  }
  return (
    <SectionRow
      sectionId="markupLayers"
      label="Markups"
      icon={<SidebarIcon id="markups-pdf" />}
      open={open}
      onToggle={onToggle}
      secondary={
        <Count
          value={rows.length}
          title={countText(rows.length, 'markup layer', 'markup layers')}
        />
      }
      description="Markup layers are saved with the PDF; hiding one is an undoable edit."
      nested
      trailing={toggles(all, 'all markup layers')}
      selection={{
        selected: sectionChecked(all, selected),
        selecting,
        label: 'Select all markup layers',
        onChange: (checked) => onAllCheck?.(checked),
      }}
      actions={
        <IconButton
          variant="ghost"
          size="icon-xs"
          label="New markup layer"
          data-testid="pdf-markup-layers-add"
          onClick={add}
        >
          <Plus />
        </IconButton>
      }
      menu={
        <>
          <DropdownMenuItem onSelect={add}>
            <Plus />
            New markup layer
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={selectedIds.length === 0}
            onSelect={() => setVisible(selectedIds, true)}
          >
            <Eye />
            Show selected
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={selectedIds.length === 0}
            onSelect={() => setVisible(selectedIds, false)}
          >
            <EyeOff />
            Hide selected
          </DropdownMenuItem>
          <DropdownMenuItem disabled={all.length === 0} onSelect={() => setVisible(all, true)}>
            <Eye />
            Show all
          </DropdownMenuItem>
          <DropdownMenuItem disabled={all.length === 0} onSelect={() => setVisible(all, false)}>
            <EyeOff />
            Hide all
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            disabled={deletable(selectedIds).length === 0}
            onSelect={() => remove(selectedIds)}
          >
            <Trash2 />
            Delete selected
          </DropdownMenuItem>
        </>
      }
    >
      <TreeRowList
        items={rows}
        getKey={(row) => row.id}
        renderRow={(row) => {
          const renaming = rename.row(row.id, `Rename ${row.name}`)
          // The row's menu acts on the selection when its row is selected, else on its own layer.
          const targets = deletable(selected.has(row.id) ? selectedIds : [row.id])
          // One list of entries, two triggers: the three-dot menu and a right-click on the row.
          const menu = (
            <>
              <RowMenuRename onSelect={() => rename.start(row.id, row.name)} />
              <RowMenuItem onSelect={add}>
                <Plus />
                New markup layer
              </RowMenuItem>
              <RowMenuSeparator />
              <RowMenuDelete
                label={targets.length > 1 ? `Delete ${targets.length} layers` : 'Delete'}
                refusal={() => (targets.length > 0 ? null : markupLayerDeleteRefusal(row.id))}
                onSelect={() => remove(targets)}
              />
            </>
          )
          const layerRow = (
            <TreeRow
              compact
              depth={1}
              label={row.name}
              icon={<SidebarIcon id="markup-layer" />}
              titleContent={renaming?.titleContent}
              secondary={
                renaming ? undefined : (
                  <Count
                    value={row.uses}
                    title={`${countText(row.uses, 'markup', 'markups')} on this layer`}
                  />
                )
              }
              ariaLabel={`Markup layer ${row.name}`}
              rowClassName={row.visible ? undefined : 'text-muted-foreground'}
              active={selected.has(row.id)}
              selectable
              selecting={selecting}
              selected={selected.has(row.id)}
              selectionLabel={`Select markup layer ${row.name}`}
              onSelectChange={(checked, modifiers) => onRowCheck?.(row.id, checked, modifiers)}
              onClick={renaming ? undefined : (event) => onRowClick?.(row.id, event)}
              onDoubleClick={() => rename.start(row.id, row.name)}
              trailing={
                renaming?.actions ?? (
                  <>
                    <RowMenu label={`Markup layer actions ${row.name}`}>{menu}</RowMenu>
                    {toggles([row.id], `markup layer ${row.name}`)}
                  </>
                )
              }
            />
          )
          return renaming ? layerRow : <RowContextMenu items={menu}>{layerRow}</RowContextMenu>
        }}
      />
      {error && (
        <p role="alert" className="error px-3 text-xs">
          {error}
        </p>
      )}
    </SectionRow>
  )
}
