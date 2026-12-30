/**
 * The Form fields section of the PDF sidebar (`FA-h`): shown when the document has fields; under
 * each page its widgets in Tab order, with the field kind's icon, the name, a dot for a required
 * field and an icon for a linked or calculated value. Rows as the other sidebar sections draw them:
 * the count beside the title, pages collapsed until opened (a filter shows every match), a checkbox
 * on hover and a ⋯ menu. Compact rows, only those in view rendered on long forms, and a filter box
 * by name.
 *
 * - **Outside the Edit form session** the list is read only: a click goes to the field (and, in
 *   fill, focuses it: `onGoToField`). The header's **Edit** button asks to enter the session
 *   (`onRequestEdit`); a row's checkbox or its menu's Edit enters it with those fields selected.
 * - **In the session** (`inSession`) a click selects (⌘/Ctrl adds, Shift a range; the checkboxes
 *   add and remove; the session owns the selection: `selectedWidgetIds`, `onSelectWidgets`), a drag
 *   reorders within the page (`useListDrag`, one Tab order command), a double-click renames the
 *   field, and the menu has Sort by rows, Sort by columns (the selection when the row is selected,
 *   else its page) and Delete.
 *
 * Commands go through `run` with the form authoring `context` (the source's fields, for the
 * adoption the first change makes, FA17).
 */
import { Calculator, Columns3, Link, LocateFixed, PencilRuler, Rows3, Trash2 } from 'lucide-react'
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { type MouseEvent, type ReactNode, useMemo, useRef, useState } from 'react'
import { DragGhost } from '../../ui/components/drag-ghost'
import { DropdownMenuItem } from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { InsertionLine } from '../../ui/components/insertion-line'
import { TreeRow } from '../../ui/components/tree-row'
import { withExpandChange } from '../../ui/lib/expand/levels'
import { useExpandScope } from '../../ui/lib/expand/scope'
import { TreeRowList } from '../../ui/components/tree-row-list'
import { useListDrag } from '../../ui/hooks/use-list-drag'
import { cn } from '../../ui/lib/utils'
import { useRowRename } from '../../ui/rename-input'
import { useCheckRange } from '../../ui/row-selection'
import {
  RowContextMenu,
  RowMenu,
  RowMenuItem,
  RowMenuRename,
  RowMenuSeparator,
} from '../../ui/row-menu'
import {
  deleteFormWidgetsMutation,
  type FormAuthoringContext,
  renameFormFieldMutation,
  setFormTabOrderMutation,
} from '../commands/form-authoring'
import { sortFormTabOrderMutation } from '../commands/form-tab-order'
import type { PdfDocumentForm } from '../forms/document-form'
import type { PdfFormTabSort, PdfFormTabSortTarget } from '../forms/tab-order-sort'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfPage } from '../model/document'
import { Count, countText } from './count'
import {
  type FormFieldRow,
  type FormFieldRowKind,
  type FormFieldWidgetRow,
  formFieldClickSelection,
  formFieldDropOrder,
  formFieldPageIds,
  formFieldRowIds,
  formFieldRows,
  shownFormFieldRows,
} from './form-fields-model'
import { SectionRow, sectionChecked } from './section-row'
import { usePdfSidebarSectionOpen } from './sidebar-sections'
import { SearchInput } from '../../ui/components/search-clear'

/** The section's rows are compact: render only those in view from 100 rows on. */
const FORM_FIELD_LIST_VIRTUALIZE = Object.freeze({ rowHeightPx: 28 })

/** Each field kind's colour icon (CI12): the Form ribbon's field tools. */
export const FORM_FIELD_KIND_ICONS: Readonly<Record<FormFieldRowKind, ColourIconId>> =
  Object.freeze({
    text: 'form-text',
    date: 'form-date',
    number: 'form-number',
    checkbox: 'form-checkbox',
    radio: 'form-radio',
    dropdown: 'form-dropdown',
    listbox: 'form-list-box',
    signature: 'form-signature',
    button: 'form-button',
  })

const KIND_NAMES: Readonly<Record<FormFieldRowKind, string>> = Object.freeze({
  text: 'Text field',
  date: 'Date field',
  number: 'Number field',
  checkbox: 'Checkbox',
  radio: 'Radio button',
  dropdown: 'Dropdown',
  listbox: 'List box',
  signature: 'Signature field',
  button: 'Button',
})

const NO_IDS: readonly string[] = Object.freeze([])

export interface PdfFormFieldsSectionProps {
  document: { pages: readonly Pick<PdfPage, 'id' | 'label'>[] }
  /** The document's fields (`documentForm`). */
  form: PdfDocumentForm
  /** Runs one command on the document; absent: nothing can be changed here. */
  run?: PdfRunCommand
  /** The form authoring context (the source's fields, for adoption). */
  context?: FormAuthoringContext
  /** The Edit form session runs (FA-d): the list edits. */
  inSession?: boolean
  /** The session's selected widgets. */
  selectedWidgetIds?: readonly string[]
  /** The session's selection set from the list. */
  onSelectWidgets?(widgetIds: readonly string[]): void
  /** Outside the session: show the widget's field (and focus it in fill). */
  onGoToField?(pageId: string, widgetId: string): void
  /**
   * Enter the Edit form session with `widgetIds` selected (the header's Edit button: none);
   * absent: no button, no checkboxes outside the session.
   */
  onRequestEdit?(widgetIds?: readonly string[]): void
  /** A refused command's reason (or null once one succeeds). */
  onMessage?(message: string | null): void
}

function FieldIcon({ kind }: { kind: FormFieldRowKind }) {
  return (
    <span data-form-field-kind={kind} className="inline-flex shrink-0">
      <SidebarIcon id={FORM_FIELD_KIND_ICONS[kind]} />
    </span>
  )
}

/** The row's marks after its name: the required dot, the link or calculation icon. */
function FieldMarks({ row }: { row: FormFieldWidgetRow }) {
  if (!row.required && !row.source) return null
  return (
    <span className="flex shrink-0 items-center gap-1">
      {row.required && (
        <span
          data-form-field-required
          title="Required"
          className="size-1.5 rounded-full bg-destructive"
        />
      )}
      {row.source === 'link' && (
        <Link
          data-form-field-source="link"
          aria-label="Value from a link"
          className="size-3 text-muted-foreground"
        />
      )}
      {row.source === 'calculation' && (
        <Calculator
          data-form-field-source="calculation"
          aria-label="Calculated value"
          className="size-3 text-muted-foreground"
        />
      )}
    </span>
  )
}

export function PdfFormFieldsSection(props: PdfFormFieldsSectionProps) {
  const { form, document, run, context, inSession = false } = props
  const selectedIds = props.selectedWidgetIds ?? NO_IDS
  const [open, setOpen] = usePdfSidebarSectionOpen('formFields')
  const [query, setQuery] = useState('')
  // Pages are collapsed until opened; one holding a selected field opens unless closed.
  const [toggled, setToggled] = useState<{
    open: ReadonlySet<string>
    closed: ReadonlySet<string>
  }>({ open: new Set(), closed: new Set() })
  const [error, setError] = useState<string | null>(null)
  const anchor = useRef<string | null>(null)
  const filtering = query.trim().length > 0
  const allRows = useMemo(
    () => formFieldRows(form, document.pages, query),
    [form, document.pages, query],
  )
  const openPageIds = useMemo(() => {
    const open = new Set(toggled.open)
    if (inSession)
      for (const id of selectedIds) {
        const pageId = form.widgetById(id)?.widget.pageId
        if (pageId && !toggled.closed.has(pageId)) open.add(pageId)
      }
    return open
  }, [toggled, inSession, selectedIds, form])
  const rows = useMemo(
    () => shownFormFieldRows(allRows, openPageIds, filtering),
    [allRows, openPageIds, filtering],
  )
  // The expand and collapse keys: the pages; none while a filter shows every match.
  const expandScope = useExpandScope({
    nodes: () =>
      filtering
        ? []
        : allRows.flatMap((row) =>
            row.kind === 'page'
              ? [
                  {
                    id: row.pageId,
                    parentId: null,
                    hasChildren: row.count > 0,
                    open: openPageIds.has(row.pageId),
                  },
                ]
              : [],
          ),
    apply: (change) =>
      setToggled((current) => ({
        open: withExpandChange(current.open, 'open', change),
        closed: withExpandChange(current.closed, 'collapsed', change),
      })),
  })
  const allIds = useMemo(() => formFieldRowIds(allRows), [allRows])
  const ids = useMemo(() => formFieldRowIds(rows), [rows])
  const checkRange = useCheckRange(ids)
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])
  const editable = inSession && !!run
  const togglePage = (pageId: string) => {
    const opening = !openPageIds.has(pageId)
    setToggled((current) => {
      const open = new Set(current.open)
      const closed = new Set(current.closed)
      if (opening) {
        open.add(pageId)
        closed.delete(pageId)
      } else {
        open.delete(pageId)
        closed.add(pageId)
      }
      return { open, closed }
    })
  }
  /**
   * A checkbox: in the session it adds `widgetIds` to the selection or takes them out; outside it
   * a check enters the session with them selected.
   */
  const checkable = inSession ? !!props.onSelectWidgets : !!props.onRequestEdit
  const check = (widgetIds: readonly string[], on: boolean) => {
    if (!inSession) {
      if (on) props.onRequestEdit?.(widgetIds)
      return
    }
    const rest = selectedIds.filter((id) => !widgetIds.includes(id))
    props.onSelectWidgets?.(on ? [...rest, ...widgetIds] : rest)
  }
  const checked = (widgetIds: readonly string[]) =>
    inSession ? sectionChecked(widgetIds, selected) : false
  const selecting = inSession && selectedIds.length > 1

  const report = (refusal: string | null) => {
    setError(refusal)
    props.onMessage?.(refusal)
    return refusal
  }
  const command = (mutate: Parameters<PdfRunCommand>[0]) =>
    run ? report(run(mutate)) : 'The form cannot be changed here.'
  const rename = useRowRename((widgetId, name) => {
    const fieldId = form.widgetById(widgetId)?.field.id
    return fieldId
      ? command(renameFormFieldMutation(fieldId, name, {}, context))
      : 'This form field is no longer in the document.'
  })
  const sort = (target: PdfFormTabSortTarget, by: PdfFormTabSort) =>
    command(sortFormTabOrderMutation(target, by, context))
  /** A row's menu acts on the selection when its row is selected, else on its own widget. */
  const targetsOf = (id: string) => (selected.has(id) ? [...selectedIds] : [id])

  const drag = useListDrag({
    ids,
    selectedIds,
    disabled: !editable || filtering,
    canDrop: (movingIds, target) =>
      target.kind === 'slot' && formFieldDropOrder(form, ids, movingIds, target.slot) !== null,
    onStart: (_movingIds, grabId) => {
      if (!selected.has(grabId)) props.onSelectWidgets?.([grabId])
    },
    onDrop: (movingIds, target) => {
      const order =
        target.kind === 'slot' ? formFieldDropOrder(form, ids, movingIds, target.slot) : null
      if (order) command(setFormTabOrderMutation(order.pageId, order.widgetIds, context))
    },
  })

  if (!form.hasFields) return null

  const clickWidget = (row: FormFieldWidgetRow, event: MouseEvent) => {
    if (!inSession) {
      props.onGoToField?.(row.pageId, row.id)
      return
    }
    const next = formFieldClickSelection(ids, selectedIds, row.id, anchor.current, {
      toggle: event.metaKey || event.ctrlKey,
      range: event.shiftKey,
    })
    if (!event.shiftKey) anchor.current = row.id
    props.onSelectWidgets?.(next)
  }

  /** Outside the session a row's menu goes to its fields and edits them; null: no menu. */
  const pageMenu = (pageId: string): ReactNode =>
    editable ? (
      <>
        <RowMenuItem onSelect={() => sort({ pageIds: [pageId] }, 'rows')}>
          <Rows3 />
          Sort by rows
        </RowMenuItem>
        <RowMenuItem onSelect={() => sort({ pageIds: [pageId] }, 'columns')}>
          <Columns3 />
          Sort by columns
        </RowMenuItem>
      </>
    ) : props.onRequestEdit ? (
      <RowMenuItem onSelect={() => props.onRequestEdit?.(formFieldPageIds(allRows, pageId))}>
        <PencilRuler />
        Edit the page’s fields
      </RowMenuItem>
    ) : null

  const widgetMenu = (row: FormFieldWidgetRow): ReactNode => {
    if (!editable)
      return props.onGoToField || props.onRequestEdit ? (
        <>
          {props.onGoToField && (
            <RowMenuItem onSelect={() => props.onGoToField?.(row.pageId, row.id)}>
              <LocateFixed />
              Go to field
            </RowMenuItem>
          )}
          {props.onRequestEdit && (
            <RowMenuItem onSelect={() => props.onRequestEdit?.([row.id])}>
              <PencilRuler />
              Edit field
            </RowMenuItem>
          )}
        </>
      ) : null
    const targets = targetsOf(row.id)
    const several = targets.length > 1
    const sortTarget: PdfFormTabSortTarget = several
      ? { widgetIds: targets }
      : { pageIds: [row.pageId] }
    return (
      <>
        <RowMenuRename
          disabledReason={row.locked ? 'A locked form field cannot be renamed.' : undefined}
          onSelect={() => rename.start(row.id, row.name)}
        />
        <RowMenuSeparator />
        <RowMenuItem onSelect={() => sort(sortTarget, 'rows')}>
          <Rows3 />
          {several ? 'Sort selected by rows' : 'Sort by rows'}
        </RowMenuItem>
        <RowMenuItem onSelect={() => sort(sortTarget, 'columns')}>
          <Columns3 />
          {several ? 'Sort selected by columns' : 'Sort by columns'}
        </RowMenuItem>
        <RowMenuSeparator />
        <RowMenuItem
          variant="destructive"
          onSelect={() => command(deleteFormWidgetsMutation(targets, context))}
        >
          <Trash2 />
          {several ? `Delete ${targets.length} fields` : 'Delete'}
        </RowMenuItem>
      </>
    )
  }

  const renderRow = (row: FormFieldRow): ReactNode => {
    if (row.kind === 'page') {
      const menu = pageMenu(row.pageId)
      const pageIds = formFieldPageIds(allRows, row.pageId)
      const pageRow = (
        <TreeRow
          compact
          icon={<SidebarIcon id="doc-sheet" />}
          label={row.label}
          ariaLabel={`Page ${row.label}`}
          secondary={<Count value={row.count} title={countText(row.count, 'field', 'fields')} />}
          secondaryPlacement="title"
          selectable={checkable}
          selecting={selecting}
          selected={checked(pageIds)}
          selectionLabel={`Select the fields on page ${row.label}`}
          onSelectChange={(on) => check(pageIds, on)}
          expandable={!filtering}
          expandId={row.count > 0 ? row.pageId : undefined}
          isOpen={filtering || openPageIds.has(row.pageId)}
          onToggleOpen={() => togglePage(row.pageId)}
          endActions={
            menu ? <RowMenu label={`Page fields ${row.label}`}>{menu}</RowMenu> : undefined
          }
        />
      )
      return (
        <div data-form-fields-page={row.pageId}>
          {menu ? <RowContextMenu items={menu}>{pageRow}</RowContextMenu> : pageRow}
        </div>
      )
    }
    const renaming = editable ? rename.row(row.id, `Rename ${row.name}`) : null
    const isSelected = inSession && selected.has(row.id)
    const menu = widgetMenu(row)
    const widgetRow = (
      <TreeRow
        compact
        depth={1}
        icon={<FieldIcon kind={row.fieldKind} />}
        label={
          <span className="flex min-w-0 items-center gap-1.5" data-list-drag-target>
            <span className="truncate" title={editable ? 'Double-click to rename' : undefined}>
              {row.name}
            </span>
            <FieldMarks row={row} />
          </span>
        }
        titleContent={renaming?.titleContent}
        secondary={
          renaming ? undefined : (
            <Count value={row.number} title={`Tab order ${row.number} on this page`} />
          )
        }
        secondaryPlacement="title"
        ariaLabel={`${KIND_NAMES[row.fieldKind]} ${row.name}`}
        description={row.required ? 'Required' : undefined}
        active={isSelected}
        selectable={checkable && !renaming}
        selecting={selecting}
        selected={isSelected}
        selectionLabel={`Select ${row.name}`}
        onSelectChange={(on, modifiers) => check(checkRange.rows(row.id, on, modifiers), on)}
        onClick={renaming ? undefined : (event) => clickWidget(row, event)}
        onDoubleClick={editable && !row.locked ? () => rename.start(row.id, row.name) : undefined}
        endActions={
          renaming || !menu ? undefined : (
            <RowMenu label={`Form field actions ${row.name}`}>{menu}</RowMenu>
          )
        }
        trailing={renaming?.actions}
      />
    )
    return (
      <div
        data-list-drag-row={row.id}
        data-form-field-row={row.id}
        data-selected={isSelected || undefined}
        className={cn(
          drag.drag?.phase === 'dragging' && drag.drag.movingIds.includes(row.id) && 'opacity-40',
        )}
      >
        {menu && !renaming ? <RowContextMenu items={menu}>{widgetRow}</RowContextMenu> : widgetRow}
      </div>
    )
  }

  const fieldCount = form.fields.length
  return (
    <SectionRow
      sectionId="formFields"
      label="Form fields"
      icon={<SidebarIcon id="form-fields" />}
      open={open}
      onToggle={() => setOpen(!open)}
      secondary={<Count value={fieldCount} title={countText(fieldCount, 'field', 'fields')} />}
      selection={
        checkable && allIds.length > 0
          ? {
              selected: checked(allIds),
              selecting,
              label: 'Select all form fields',
              onChange: (on) => check(allIds, on),
            }
          : undefined
      }
      description={
        inSession
          ? 'Drag to change the Tab order; double-click to rename.'
          : 'The Tab order of the fields, page by page.'
      }
      actions={
        !inSession && props.onRequestEdit ? (
          <IconButton
            variant="ghost"
            size="icon-xs"
            label="Edit form"
            onClick={() => props.onRequestEdit?.()}
          >
            <PencilRuler />
          </IconButton>
        ) : undefined
      }
      menu={
        editable ? (
          <>
            <DropdownMenuItem
              onSelect={() => sort({ pageIds: document.pages.map((page) => page.id) }, 'rows')}
            >
              <Rows3 />
              Sort all pages by rows
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => sort({ pageIds: document.pages.map((page) => page.id) }, 'columns')}
            >
              <Columns3 />
              Sort all pages by columns
            </DropdownMenuItem>
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-1" data-form-fields-section="">
        <div className="px-2 pt-1">
          <SearchInput
            type="search"
            aria-label="Filter form fields"
            placeholder="Filter by name…"
            value={query}
            className="h-7"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        {rows.length === 0 ? (
          <p className="panel-empty" {...expandScope}>
            No matching form fields
          </p>
        ) : (
          <div
            ref={drag.listRef}
            {...drag.listProps}
            {...expandScope}
            className="relative"
            data-form-field-list
          >
            <TreeRowList
              items={rows}
              getKey={(row) => (row.kind === 'page' ? `page:${row.pageId}` : row.id)}
              virtualize={FORM_FIELD_LIST_VIRTUALIZE}
              renderRow={renderRow}
            />
            {drag.drag?.phase === 'dragging' && drag.drag.mark && (
              <InsertionLine mark={drag.drag.mark} />
            )}
            {drag.drag && (
              <DragGhost
                pointer={drag.pointer}
                grab={drag.drag.grab}
                count={drag.drag.movingIds.length}
                settleTo={drag.drag.settleTo}
                onSettled={drag.settled}
                cards={drag.drag.movingIds.slice(0, 3).map((id) => (
                  <span
                    key={id}
                    className="flex max-w-48 items-center gap-2 rounded-md border bg-popover px-2 py-1 text-sm shadow-md"
                  >
                    <span className="truncate">{form.widgetById(id)?.field.name ?? ''}</span>
                  </span>
                ))}
              />
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="error px-3 text-xs">
            {error}
          </p>
        )}
      </div>
    </SectionRow>
  )
}
