/**
 * What a workbook's Rows cell opens (Workbook): the same table as the Inspector's and the action
 * bar's, over the row's whole object (OP14; a row of a zone reads its share, and its object holds
 * the table). The workbook has no document, so the table reads the store and each edit is one step
 * of the file's or the project's history, on the workbook's undo list, as a cell's write is
 * (`workbook-writes.ts`). Lent to the workbook (`TakeoffMarkupLend.RowsEditor`).
 */
import { useEffect, useMemo, useReducer, useState } from 'react'
import { notifyTakeoffChanged, onTakeoffMarkupWrites } from '../../takeoff/markup-writes-slot'
import type { TakeoffRowsEditorProps } from '../../takeoff/markup-writes-slot'
import { fieldRowsLength } from '../inspector/field-rows'
import { markupRowsActions, rowsTableOfMarkups } from '../inspector/rows-table'
import { RowsPopoverTable } from '../inspector/rows-table-view'
import type { PdfRunCommand } from '../inspector/run-command'
import { isRowsField } from '../model/rows-field'
import type { SheetStore } from '../store/types'
import { documentFormat } from './field-values'
import type { WorkbookFilePrepare, WorkbookFileSteps } from './workbook-writes'

/** What the editor needs of the PDF app. */
export interface WorkbookRowsEditorDeps {
  steps: WorkbookFileSteps & WorkbookFilePrepare
  fileStore(documentId: string): SheetStore | null
  projectStore(projectId: string): SheetStore | null
  /** The project's store, its session opened with no tab when no Sheets tab has it. */
  openProject?(projectId: string): Promise<SheetStore | null>
}

const UNREADABLE = 'These rows cannot be read now.'

/** The editor over `deps`. */
export function createWorkbookRowsEditor(deps: WorkbookRowsEditorDeps) {
  return function WorkbookRowsEditor(props: TakeoffRowsEditorProps) {
    const { scope, markupId, fieldId, onStep, onUndo } = props
    const [opened, setOpened] = useState<{ store: SheetStore } | { refusal: string } | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [revision, bump] = useReducer((at: number) => at + 1, 0)
    useEffect(() => {
      let live = true
      const open = async () => {
        if (scope.kind === 'document') {
          const ready = await deps.steps.prepareFile(scope.id)
          if ('refusal' in ready) return { refusal: ready.refusal.message }
        }
        const store =
          scope.kind === 'document'
            ? deps.fileStore(scope.id)
            : (deps.projectStore(scope.id) ?? (await deps.openProject?.(scope.id)) ?? null)
        if (!store) return { refusal: 'The project’s takeoff could not be opened.' }
        await store.ensureLoaded?.(
          store.query.recordRefs({ ids: [markupId] }).map((row) => row.ref),
        )
        return { store }
      }
      void open()
        .catch((): { refusal: string } => ({ refusal: UNREADABLE }))
        .then((made) => {
          if (live) setOpened(made)
        })
      return () => {
        live = false
      }
    }, [scope.id, scope.kind, markupId])
    useEffect(() => onTakeoffMarkupWrites(bump), [])
    const store = opened && 'store' in opened ? opened.store : null
    // `revision` is what says the store moved.
    const table = useMemo(() => {
      if (!store) return null
      const refs = store.query.recordRefs({ ids: [markupId] }).map((row) => row.ref)
      const view = store.viewOf(refs)
      const markup = view.records.markups.find((entry) => entry.id === markupId)
      const field = view.records.fields?.find((entry) => entry.id === fieldId)
      if (!markup || !field || !isRowsField(field)) return null
      const length = fieldRowsLength(view, { target: { kind: 'markups', ids: [markupId] } })
      return rowsTableOfMarkups(view, [markup], field, length, documentFormat(view))
    }, [store, markupId, fieldId, revision])
    if (!opened) return <p className="px-3 py-2 text-xs text-muted-foreground">Reading rows…</p>
    if ('refusal' in opened)
      return <p className="px-3 py-2 text-xs text-muted-foreground">{opened.refusal}</p>
    if (!table) return <p className="px-3 py-2 text-xs text-muted-foreground">{UNREADABLE}</p>
    const run: PdfRunCommand = (mutate) => {
      const label = `Edit ${table.field.name}`
      setError(null)
      const done =
        scope.kind === 'document'
          ? deps.steps.runSetup(scope.id, mutate, label)
          : deps.steps.runSheets(scope.id, mutate, label, [markupId])
      void done.then((outcome) => {
        if ('refusal' in outcome) setError(outcome.refusal.message)
        else if (outcome.undo) onStep(outcome.undo)
        bump()
        notifyTakeoffChanged()
      })
      return null
    }
    return (
      <div className="min-w-0 overflow-auto" data-workbook-rows-editor={fieldId}>
        <RowsPopoverTable
          table={table}
          actions={markupRowsActions(table.ids, fieldId, run, onUndo)}
        />
        {error && (
          <p role="alert" className="border-t px-3 py-1 text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    )
  }
}
