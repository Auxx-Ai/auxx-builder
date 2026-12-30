/**
 * Markup › Markup statuses (PDF-2 brief, decision 10): the document's statuses as a list, a page of
 * the PDF's section of the one settings dialog (project routes and motion; `PdfSettingsPages`).
 * Add, Rename and Delete edit the section's draft through `run` (the same commands and refusals as
 * on the PDF); the dialog's OK writes the list as one undoable edit of the document. Bluebeam's
 * five statuses can be renamed but not deleted, and a status in use cannot be deleted. A row's
 * checkbox takes the place of its icon on hover, as in the design library: a click on a row checks
 * it, and a bar over the foot of the list deletes the checked statuses in one edit.
 */
import { CircleDot, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../ui/components/button'
import { Section, SECTION_FLAT } from '../../ui/components/section'
import { RowSelectionBar } from '../../ui/components/row-selection-bar'
import { TreeRow } from '../../ui/components/tree-row'
import { TreeRowList } from '../../ui/components/tree-row-list'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { settingsDialogFieldPanel } from '../../ui/field-panel-presets'
import { cn } from '../../ui/lib/utils'
import { useRowRename } from '../../ui/rename-input'
import { RowMenu, RowMenuDelete, RowMenuRename } from '../../ui/row-menu'
import {
  addStatusMutation,
  deleteStatusMutation,
  deleteStatusesMutation,
  renameStatusMutation,
} from '../commands/statuses'
import type { PdfDocument } from '../model/document'
import type { PdfRunCommand } from '../inspector/run-command'
import { EMPTY_ROW_SELECTION } from '../panel/panel-model'
import { useRowSelection } from '../panel/row-selection'
import type { SheetQuery } from '../store/types'
import { markupStatusRows, nextListName, usesLabel } from './markup-statuses'

export interface PdfMarkupStatusesPageProps {
  document: PdfDocument
  run: PdfRunCommand
  /** The document's store's whole-set answers (uses on every page; the draft only renames). */
  query: SheetQuery
}

/** WIRING for `P2-m`: Markup › Markup statuses opens it for the active tab's document. */
export function PdfMarkupStatusesPage({ document, run, query }: PdfMarkupStatusesPageProps) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const rows = markupStatusRows(document, query)
  const rename = useRowRename((id, name) => run(renameStatusMutation(id, name)))
  const selection = useRowSelection(rows.map((row) => row.id))
  const checked = rows.filter((row) => selection.ids.has(row.id))
  const selecting = checked.length > 0
  const deletable = checked.filter((row) => !row.deleteRefusal)
  // The statuses that cannot be deleted stay checked, with the reason in the footer.
  const deleteChecked = () => {
    const kept = checked.length - deletable.length
    setError(
      run(deleteStatusesMutation(deletable.map((row) => row.id))) ??
        (kept
          ? `${kept} ${kept === 1 ? 'status was' : 'statuses were'} kept: a Bluebeam status or a status in use cannot be deleted.`
          : null),
    )
  }
  const add = () => {
    const name = draft.trim() || nextListName(document.markupStatuses, 'New status')
    const refusal = run(addStatusMutation(name))
    setError(refusal)
    if (!refusal) setDraft('')
  }
  return (
    <div className="relative flex min-h-0 shrink flex-col">
      {/* The foot is kept free for the selection bar, so the last row scrolls clear of it. */}
      <div className={cn('flex flex-col gap-3', selecting && 'pb-16')}>
        <p className="text-xs text-muted-foreground">
          The statuses a markup of this PDF can have. Export writes each as a review state.
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            add()
          }}
        >
          <FieldPanel {...settingsDialogFieldPanel}>
            <FieldPanelRow title="New status">
              <div className="flex w-full min-w-0 items-center gap-2">
                <FieldInputAdapter
                  aria-label="New status name"
                  placeholder="New status"
                  value={draft}
                  onChange={(event) => {
                    setDraft(event.target.value)
                    setError(null)
                  }}
                />
                <Button type="submit" size="xs" variant="ghost" className="shrink-0">
                  <Plus /> Add
                </Button>
              </div>
            </FieldPanelRow>
          </FieldPanel>
        </form>
        <Section
          title="Statuses"
          secondary={String(rows.length)}
          collapsible={false}
          plainTitle
          className={SECTION_FLAT}
        >
          <TreeRowList
            items={rows}
            getKey={(row) => row.id}
            renderRow={(row) => {
              const renaming = rename.row(row.id, `Rename ${row.name}`)
              return (
                <TreeRow
                  compact
                  connector={false}
                  icon={<CircleDot aria-hidden="true" />}
                  label={row.name}
                  titleContent={renaming?.titleContent}
                  secondary={usesLabel(row.uses)}
                  description={
                    row.seeded ? 'A Bluebeam status: it can be renamed, not deleted' : undefined
                  }
                  ariaLabel={`Status ${row.name}`}
                  selectable
                  selecting={selecting}
                  selected={selection.ids.has(row.id)}
                  active={false}
                  onSelectChange={(on, modifiers) => selection.check(row.id, on, modifiers)}
                  // A status has nothing to open: its row checks it.
                  toggleSelectionOnRowClick={!renaming}
                  actions={
                    renaming?.actions ?? (
                      <RowMenu label={`Status actions ${row.name}`}>
                        <RowMenuRename onSelect={() => rename.start(row.id, row.name)} />
                        <RowMenuDelete
                          label="Delete"
                          refusal={() => row.deleteRefusal}
                          onSelect={() => setError(run(deleteStatusMutation(row.id)))}
                        />
                      </RowMenu>
                    )
                  }
                />
              )
            }}
          />
        </Section>
        {error && (
          <p role="alert" className="error m-0 text-xs">
            {error}
          </p>
        )}
      </div>
      {selecting && (
        <RowSelectionBar
          label="Selected statuses"
          count={checked.length}
          onClear={() => selection.set(EMPTY_ROW_SELECTION)}
        >
          <Button
            variant="destructive-ghost"
            disabled={!deletable.length}
            title={deletable.length ? undefined : (checked[0]?.deleteRefusal ?? undefined)}
            onClick={deleteChecked}
          >
            <Trash2 /> Delete
          </Button>
        </RowSelectionBar>
      )}
    </div>
  )
}
