/**
 * Takeoff › Fields… (stream H), in place of the Categories dialog (was Zone sets…): the project's
 * one field list, in the Design library layout (`DialogSidebarPane`).
 *
 * - **The sidebar** lists the fields in their order (the workbook's column order, F20), one New field
 *   at its foot opening a menu of kinds (Choice, Number, Length, Yes/no). A field's ⋯: Rename, Delete (with what it
 *   takes: the values held of it everywhere and the zones left setting nothing; refused while a
 *   formula reads it) and the moves; a drag and Alt+↑/↓ move it too (RO9). A search (names of fields
 *   and choices) and a filter (a family's fields, Calculated, From cost book, Project's own) narrow
 *   it as the Projects dialog's do; while narrowed the moves are off, a place being the whole list's.
 * - **The pane header** has the field's name, New choice and the search.
 * - **The pane** holds the field's settings in one panel: Kind; for a choice field Values (one,
 *   several as copies like Levels, several as tags like edge tags, F11); Applies to (objects, edges,
 *   both); Used by (U1: one list per field, empty meaning every family; the family's dialog edits
 *   the same list from its side); a number's Unit (`field-units.ts`); its Default, in the input
 *   its kind takes or a formula (F4, `FieldValueRow`); Required; Read-only (F23); Split rows (F21); the
 *   drawing reads it (F8). For a choice field the choices follow as a table:
 *   swatch, name (renaming reaches every value held of it), pattern, its own Used by (U2: empty
 *   means every family the field reaches), what it brings (F7: "High bay" brings Clear height 6 m)
 *   and its zones. A row's ⋯: Select zones, the moves and Delete (its values and the zones left
 *   setting nothing go with it).
 *
 * A Rows field has its usual rows, then the table of its variables and New variable in the header;
 * a variable opens under a crumb (`Field › Variable`), which Escape or the crumb leaves
 * (`rows-field-pane.tsx`).
 *
 * Every edit is one undo step, applied at once (`commands/field-list.ts`). Repeat and the measures
 * are built in and not listed (F3, F18).
 */
import { registerPerfProbe } from '../../integrations/pdf/perf-probes'
import { ChevronRight, Plus, TextCursorInput, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { isDepthField, isLevelsField } from '../../project-records/fixed-fields'
import { rowsChoiceAdded, rowsVariableAdded } from '../../project-records/rows-variable-edits'
import { Button } from '../../ui/components/button'
import { DialogNavPage } from '../../ui/components/dialog-nav'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { SelectGroup, SelectItem, SelectLabel, SelectSeparator } from '../../ui/components/select'
import { TooltipProvider } from '../../ui/components/tooltip'
import { ColorPopover } from '../../ui/color-popover/color-popover'
import { FillPatternOverlay } from '../../ui/fill-pattern-preview'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { typeDialogFieldPanel } from '../../ui/field-panel-presets'
import { type UsedByOption, UsedByPicker } from '../../ui/used-by-picker'
import { REGION_FILL_PATTERN_NAMES } from '../../model/fill-patterns'
import {
  DATA_TABLE_CELL_CLASS,
  DATA_TABLE_LABEL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  DataTableCell,
  type DataTableColumn,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from '../../ui/data-table'
import { TextCell } from '../../ui/data-table-cells'
import {
  DialogSidebar,
  DialogSidebarFilter,
  type DialogSidebarItem,
  DialogSidebarPane,
  type DialogSidebarProps,
  DialogSidebarSearch,
} from '../../ui/dialog-sidebar'
import { DialogSidebarNarrow } from '../../ui/dialog-sidebar-phone'
import { useConfirm } from '../../ui/hooks/use-confirm'
import { cn } from '../../ui/lib/utils'
import { useRowRename } from '../../ui/rename-input'
import {
  moveMenuEntries,
  RowMenu,
  RowMenuDelete,
  RowMenuEntries,
  RowMenuItem,
  RowMenuSeparator,
} from '../../ui/row-menu'
import type { DisplayPreferences } from '../../units/display'
import {
  addFieldChoiceMutation,
  addFieldMutation,
  moveFieldMutation,
  readOnlyClearCount,
} from '../commands/field-list'
import {
  PdfCheckboxField,
  PdfFillPatternPanel,
  PdfOutputRow,
  PdfPickerField,
  PdfSelectField,
} from '../inspector/fields'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfMeasureFormat } from '../model/calibration'
import { newPdfId, type PdfDocument } from '../model/document'
import {
  fieldReadOnlyBookMessage,
  fieldReadOnlyMessage,
  type PdfField,
  type PdfFieldAppliesTo,
  type PdfFieldChoice,
  type PdfFieldKind,
  holeFieldRefusal,
  isFieldFormula,
  isHoleField,
  type PdfFieldPlaceValues,
  type PdfRowsVariable,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from '../model/field'
import {
  applyFillPatternPatch,
  fillPatternFieldState,
  fillPatternPatchRefusal,
  type PdfFillPatternPatch,
} from '../model/fill-pattern-edit'
import type { PdfFillPattern, PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { cascadeRefusal } from '../store/file-store'
import type { SheetQuery, SheetStoreCascades } from '../store/types'
import { PdfDialog, PdfDialogActions } from '../settings/dialog-parts'
import { type FieldListFilter, fieldNameKey, fieldsInList, projectFieldsOf } from './field-list'
import { fieldUnitOptions, fieldUnitPatch, fieldUnitValue } from './field-units'
import { FIELD_KIND_LABELS, heldFormulaDefault, newFieldName } from './field-defaults'
import {
  FIELD_KIND_ICONS,
  type FieldFormulaScope,
  FieldValueRow,
  placeFormulaScope,
} from './field-value-row'
import { documentFormat, fieldValueText } from './field-values'
import { ProjectTotalsPane, type ProjectTotalsHistory } from './project-totals-pane'
import { RowsVariablePane, RowsVariablesTable } from './rows-field-pane'
import { useFamilyNames } from './use-family-names'
import { zonesByChoice } from './zones-by-choice'
import { fieldFilterFamilies, usedByOptions } from './used-by'

export interface PdfZoneSetsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The view: the field list. */
  document: PdfDocument
  /** Every page's takeoff (the store's query). */
  sheets: SheetQuery
  run: PdfRunCommand
  /**
   * The store's cascades over every page: a field's edits and its delete (a choice renamed or
   * deleted with them) run through `editField` and `deleteField`, so a project's sheets that are
   * not loaded follow; the other list edits run as one command each through `run`.
   */
  cascades: SheetStoreCascades
  /** The units of length fields (the app's); feet and inches by default. */
  realLength?: DisplayPreferences
  /** Select markups (Select zones); the dialog closes. Absent: not offered. */
  onSelect?: (ids: string[]) => void
  /** The field shown when the dialog opens (the condition dialog's Edit fields…); else the first. */
  setId?: string | null
  /**
   * A choice was renamed (`to`) or deleted (`null`): a draft open beneath follows its default with
   * it. Called with the field id.
   */
  onValueChanged?: (fieldId: string, from: string, to: string | null) => void
  /** The project the sheet in front is of, whose totals the Totals tab edits; absent: no tab. */
  project?: { id: string; editor: ProjectTotalsHistory } | null
}

/** The Fields dialog under its new name; `PdfZoneSetsDialog` is how the app mounts it. */
export type PdfFieldsDialogProps = PdfZoneSetsDialogProps

const DEFAULT_LENGTH: DisplayPreferences = { displayUnits: 'imperial', imperialDenominator: 16 }

const APPLIES_TO: readonly PdfFieldAppliesTo[] = ['objects', 'edges', 'both', 'holes']
const APPLIES_TO_LABELS: Readonly<Record<PdfFieldAppliesTo, string>> = {
  objects: 'Objects',
  edges: 'Edges',
  both: 'Objects and edges',
  holes: 'Holes',
}
/**
 * What a field may be given to: Holes only where it could hold it (HF2, HF4), a choice field with one value
 * or tags and nothing a hole could not hold, or where it already applies to holes.
 */
export const appliesToChoices = (field: PdfField): readonly PdfFieldAppliesTo[] =>
  APPLIES_TO.filter(
    (value) =>
      value !== 'holes' ||
      isHoleField(field) ||
      holeFieldRefusal({ ...field, appliesTo: 'holes' }) === null,
  )

/** F11: one value, or several as tags (edge tags). Copies are the system Levels field's alone (PLV1). */
const SEVERAL = ['one', 'tags'] as const
type Several = (typeof SEVERAL)[number]
const SEVERAL_LABELS: Readonly<Record<Several, string>> = {
  one: 'One value',
  tags: 'Several: tags',
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
const known = <V,>(value: V) => ({ value, mixed: false })

/** "Choice 1", "Choice 2", …: the first name `field` has not. */
export function newChoiceName(field: Pick<PdfField, 'choices'>): string {
  const taken = new Set((field.choices ?? []).map((choice) => fieldNameKey(choice.name)))
  for (let n = 1; ; n++) if (!taken.has(`choice ${n}`)) return `Choice ${n}`
}

/** The zones in `markups` giving any value of field `fieldId`. */
const zonesOfField = (markups: readonly PdfMarkup[], fieldId: string) =>
  markups.filter(
    (markup) =>
      markup.kind === 'zone' && (markup as PdfZoneMarkup).zoneFields?.[fieldId] !== undefined,
  )

/**
 * What a choice brings as text (F7): "Clear height 6 m · Repeat ×9", in the list's order; '' for
 * nothing.
 */
export function bringsText(
  document: Pick<PdfDocument, 'records'>,
  brings: PdfFieldPlaceValues | undefined,
): string {
  if (!brings) return ''
  const fields = [REPEAT_FIELD as PdfField, ...projectFieldsOf(document)]
  return fields
    .filter((field) => brings[field.id] !== undefined)
    .map((field) => {
      const brought = brings[field.id]
      if (isFieldFormula(brought)) return `${field.name} = ${brought.text}`
      return field.id === REPEAT_FIELD_ID
        ? `${field.name} ×${brought}`
        : `${field.name} ${fieldValueText(document, field.id, brought)}`
    })
    .join(' · ')
}

/** How many times the dialog's contents were built (`__auxxPerfStats`): none while closed. */
let dialogBodyRenders = 0
registerPerfProbe('pdfFieldsDialogBodyRenders', () => dialogBodyRenders)

/** The field the dialog shows. A field deleted meanwhile (Undo) falls back to the first. */
const chosenField = (document: PdfDocument, chosen: string | null): PdfField | undefined => {
  const fields = projectFieldsOf(document)
  return fields.find((item) => item.id === chosen) ?? fields[0]
}

/**
 * The dialog itself, in every render of the app, holds only what outlives a closing: the chosen field,
 * the searches and the variable open, and the open rename. Its contents (`FieldsPage`) are the dialog's
 * children, which the dialog mounts only while open and keeps through its close animation, so a closed
 * dialog builds no list.
 */
export function PdfZoneSetsDialog(props: PdfZoneSetsDialogProps) {
  const { open, onOpenChange, document, cascades, setId = null, project } = props
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<'fields' | 'totals'>('fields')
  const [totalsMessage, setTotalsMessage] = useState<string | null>(null)
  const pane = project ? tab : 'fields'
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  const [listQuery, setListQuery] = useState('')
  const [listFilter, setListFilter] = useState<FieldListFilter>('all')
  const [openVariableId, setOpenVariableId] = useState<string | null>(null)
  const leaveVariable = () => {
    setOpenVariableId(null)
    setQuery('')
  }
  // Opened on a field, or anew: the list unnarrowed, so that field is on it.
  useEffect(() => {
    if (!open) return
    setListQuery('')
    setListFilter('all')
    setTab('fields')
    setTotalsMessage(null)
    if (!setId) return
    setChosen(setId)
    setOpenVariableId(null)
    setQuery('')
  }, [open, setId])
  // Here, not in the contents: the book's names are in hand when the dialog opens.
  const familyNames = useFamilyNames(document)
  const act = (refusal: string | null) => {
    setError(refusal)
    return refusal
  }
  const renameField = useRowRename((id, name) =>
    act(cascadeRefusal(cascades.editField(id, { name }))),
  )
  const [confirm, ConfirmDialog] = useConfirm()
  // A variable gone meanwhile (Undo), or another field chosen, is no variable open.
  const variableOpen = () =>
    !!openVariableId &&
    !!chosenField(document, chosen)?.variables?.some((entry) => entry.id === openVariableId)
  const close = () => onOpenChange(false)
  return (
    <TooltipProvider>
      <PdfDialog
        open={open}
        onOpenChange={onOpenChange}
        title="Fields"
        // With a variable open, Escape goes back to its field's pane.
        onEscapeKeyDown={(event: { preventDefault(): void }) => {
          if (!variableOpen()) return
          event.preventDefault()
          leaveVariable()
        }}
        description="The project's fields: choices like Phase and numbers like Clear height, each used by the families you pick. A value comes by hand, from a zone or a view, or from a default."
        crumbs={
          project
            ? [
                {
                  label: 'Fields',
                  active: pane === 'fields',
                  onClick: () => setTab('fields'),
                },
                {
                  label: 'Totals',
                  active: pane === 'totals',
                  onClick: () => setTab('totals'),
                },
              ]
            : [{ label: 'Fields' }]
        }
        page={pane}
      >
        <DialogNavPage value="fields" size="3xl">
          <FieldsPage
            {...props}
            error={error}
            act={act}
            query={query}
            setQuery={setQuery}
            chosen={chosen}
            setChosen={setChosen}
            listQuery={listQuery}
            setListQuery={setListQuery}
            listFilter={listFilter}
            setListFilter={setListFilter}
            openVariableId={openVariableId}
            setOpenVariableId={setOpenVariableId}
            leaveVariable={leaveVariable}
            familyNames={familyNames}
            renameField={renameField}
            confirm={confirm}
            close={close}
          />
        </DialogNavPage>
        {project ? (
          <DialogNavPage value="totals" size="3xl">
            <ProjectTotalsPane
              projectId={project.id}
              editor={project.editor}
              document={document}
              onMessage={setTotalsMessage}
            />
            <PdfDialogActions error={totalsMessage} cancelLabel="Done" onCancel={close} />
          </DialogNavPage>
        ) : null}
      </PdfDialog>
      {ConfirmDialog()}
    </TooltipProvider>
  )
}

/** The Fields page: the list and the chosen field's pane, mounted only while the dialog is open. */
function FieldsPage({
  document,
  sheets,
  run,
  cascades,
  realLength,
  onSelect,
  onValueChanged,
  error,
  act,
  query,
  setQuery,
  chosen,
  setChosen,
  listQuery,
  setListQuery,
  listFilter,
  setListFilter,
  openVariableId,
  setOpenVariableId,
  leaveVariable,
  familyNames,
  renameField,
  confirm,
  close,
}: Pick<
  PdfZoneSetsDialogProps,
  'document' | 'sheets' | 'run' | 'cascades' | 'realLength' | 'onSelect' | 'onValueChanged'
> & {
  error: string | null
  act: (refusal: string | null) => string | null
  query: string
  setQuery: (query: string) => void
  chosen: string | null
  setChosen: (id: string | null) => void
  listQuery: string
  setListQuery: (query: string) => void
  listFilter: FieldListFilter
  setListFilter: (filter: FieldListFilter) => void
  openVariableId: string | null
  setOpenVariableId: (id: string | null) => void
  leaveVariable: () => void
  familyNames: ReturnType<typeof useFamilyNames>
  renameField: ReturnType<typeof useRowRename>
  confirm: ReturnType<typeof useConfirm>[0]
  close: () => void
}) {
  dialogBodyRenders++
  const units = realLength ?? DEFAULT_LENGTH
  const format = documentFormat(document)
  const fields = projectFieldsOf(document)
  const field = chosenField(document, chosen)
  // A variable gone meanwhile (Undo), or another field chosen, falls back to the field's pane.
  const variable = field?.variables?.find((entry) => entry.id === openVariableId)
  const filterFamilies = fieldFilterFamilies(document.records, familyNames)
  // A family gone meanwhile (Undo) lifts its filter.
  const shownFilter: FieldListFilter =
    listFilter.startsWith('family:') &&
    !filterFamilies.some((family) => `family:${family.id}` === listFilter)
      ? 'all'
      : listFilter
  const listed = fieldsInList(fields, document.records.takeoffFolders, listQuery, shownFilter)
  const narrowed = !!listQuery.trim() || shownFilter !== 'all'
  /** A field edited on every sheet (`editFieldMutation` through the store's cascade). */
  const editField = (id: string, patch: Partial<Omit<PdfField, 'id'>>) =>
    cascadeRefusal(cascades.editField(id, patch))
  const choose = (id: string) => {
    setChosen(id)
    setOpenVariableId(null)
    setQuery('')
  }
  const select = (ids: string[]) => {
    onSelect?.(ids)
    close()
  }
  const markups = document.records.markups
  const deleteField = async (target: PdfField) => {
    const zones = zonesOfField(markups, target.id).length
    const ok =
      (await confirm({
        title: 'Delete field',
        description: `Delete ${target.name} and every value held of it${zones ? `, with the zones that set only it (of ${plural(zones, 'zone')} setting it)` : ''}? Undo brings it back.`,
        confirmText: 'Delete',
        destructive: true,
      })) === true
    if (ok) act(cascadeRefusal(cascades.deleteField(target.id)))
  }
  /**
   * F23: on says how many values it removes, then clears them in the field's one edit. In a project
   * the count covers the sheets loaded, so it asks whatever the count and says so.
   */
  const setReadOnly = async (target: PdfField, on: boolean) => {
    if (on) {
      const count = readOnlyClearCount(document, target.id)
      const project = !!sheets.scope
      if (count > 0 || project) {
        const values = plural(count, 'value')
        const held = project
          ? `It removes ${values} on the sheets loaded, and any on the other sheets`
          : `It removes ${values}`
        const ok =
          (await confirm({
            title: 'Make field read-only',
            description: `Make ${target.name} read-only? ${held}: by hand, on count items and edges, on zones, by view and in what choices bring. Its defaults stay. Undo brings them back.`,
            confirmText: 'Make read-only',
            destructive: true,
          })) === true
        if (!ok) return
      }
    }
    act(editField(target.id, { readOnly: on ? true : undefined }))
  }
  const sidebarItems: DialogSidebarItem<string>[] = fields.map((entry) => ({
    value: entry.id,
    label: entry.name,
    icon: FIELD_KIND_ICONS[entry.kind],
    ...(entry.kind === 'choice' ? { count: entry.choices?.length ?? 0 } : {}),
    ...(entry.kind === 'rows' ? { count: entry.variables?.length ?? 0 } : {}),
    data: { 'data-testid': `pdf-field-${entry.id}` },
    menu: {
      label: `Field actions ${entry.name}`,
      entries: [
        {
          label: 'Rename',
          icon: <TextCursorInput />,
          onSelect: () => {
            if (entry.id !== field?.id) choose(entry.id)
            renameField.start(entry.id, entry.name)
          },
        },
        {
          label: 'Delete field',
          icon: <Trash2 />,
          destructive: true,
          onSelect: () => void deleteField(entry),
        },
      ],
    },
  }))
  const addField = (kind: PdfFieldKind) => {
    let added: string | null = null
    const refusal = act(
      run(
        addFieldMutation(
          {
            name: newFieldName(document, kind),
            kind,
            ...(kind === 'choice' ? { choices: [], splitRows: true as const } : {}),
            ...(kind === 'rows' ? { variables: [] } : {}),
          },
          { onAdded: (id) => (added = id) },
        ),
      ),
    )
    if (!refusal && added) {
      // The new field is on the list whatever it was narrowed to.
      setListQuery('')
      setListFilter('all')
      choose(added)
    }
  }
  const edit = (patch: Partial<Omit<PdfField, 'id'>>) =>
    field ? act(editField(field.id, patch)) : null
  const writeVariables = (next: PdfRowsVariable[]) => edit({ variables: next })
  const renaming = field ? renameField.row(field.id, `Rename ${field.name}`) : null
  const header = field ? (
    renaming ? (
      renaming.titleContent
    ) : variable ? (
      <span className="flex min-w-0 items-center gap-1" data-testid="pdf-fields-crumb">
        <button
          type="button"
          className="truncate text-muted-foreground hover:text-foreground"
          data-testid="pdf-fields-crumb-field"
          onClick={leaveVariable}
        >
          {field.name}
        </button>
        <ChevronRight aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium" data-testid="pdf-fields-variable">
          {variable.name}
        </span>
      </span>
    ) : (
      <span className="truncate font-medium" data-testid="pdf-fields-field">
        {field.name}
      </span>
    )
  ) : (
    <span className="muted">No fields</span>
  )
  const actions =
    field &&
    (renaming?.actions ??
      (field.kind === 'choice' ? (
        <Button
          data-testid="pdf-fields-add-choice"
          title="New choice"
          onClick={() => act(run(addFieldChoiceMutation(field.id, newChoiceName(field))))}
        >
          <Plus aria-hidden="true" />
          <span className="max-sm:sr-only">New choice</span>
        </Button>
      ) : variable?.kind === 'choice' ? (
        <Button
          data-testid="pdf-fields-add-choice"
          title="New choice"
          onClick={() =>
            writeVariables(rowsChoiceAdded(field.variables ?? [], variable.id, newPdfId()))
          }
        >
          <Plus aria-hidden="true" />
          <span className="max-sm:sr-only">New choice</span>
        </Button>
      ) : field.kind === 'rows' && !variable ? (
        <Button
          data-testid="pdf-fields-add-variable"
          title="New variable"
          onClick={() => writeVariables(rowsVariableAdded(field.variables ?? [], newPdfId()))}
        >
          <Plus aria-hidden="true" />
          <span className="max-sm:sr-only">New variable</span>
        </Button>
      ) : undefined))
  const addAction: DialogSidebarProps<string>['addAction'] = {
    label: 'New field',
    data: { 'data-testid': 'pdf-fields-add' },
    menu: (Object.keys(FIELD_KIND_LABELS) as PdfFieldKind[]).map((kind) => ({
      label: FIELD_KIND_LABELS[kind],
      icon: FIELD_KIND_ICONS[kind],
      onSelect: () => addField(kind),
    })),
  }
  return (
    <>
      <DialogSidebarPane
        resizeId="pdf-fields"
        // The field's panel and its choices together need more than the usual height.
        className="h-[min(75vh,38rem)]"
        sidebar={
          <>
            <DialogSidebarSearch
              label="Search fields"
              placeholder="Search fields…"
              value={listQuery}
              testId="pdf-fields-search"
              onChange={setListQuery}
            />
            <DialogSidebarFilter<FieldListFilter>
              label="Filter fields"
              value={shownFilter}
              testId="pdf-fields-filter"
              onValueChange={setListFilter}
            >
              <SelectItem value="all">All fields</SelectItem>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>Setup</SelectLabel>
                <SelectItem value="calculated">Calculated</SelectItem>
                <SelectItem value="book">From cost book</SelectItem>
                <SelectItem value="own">Project's own</SelectItem>
              </SelectGroup>
              {filterFamilies.length > 0 && (
                <>
                  <SelectSeparator />
                  <SelectGroup>
                    <SelectLabel>Used by</SelectLabel>
                    {filterFamilies.map((family) => (
                      <SelectItem key={family.id} value={`family:${family.id}`}>
                        {family.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </>
              )}
            </DialogSidebarFilter>
            {narrowed && listed.length === 0 && (
              <p className="muted px-3 py-2 text-xs" data-testid="pdf-fields-no-match">
                No fields match
              </p>
            )}
            <DialogSidebar
              aria-label="Fields"
              items={sidebarItems.filter((item) => listed.some((entry) => entry.id === item.value))}
              value={field?.id ?? ''}
              onValueChange={choose}
              addAction={addAction}
              // A place is the whole list's, so no moves while it is narrowed.
              {...(!narrowed && {
                reorder: {
                  onMove: ([id]: string[], toIndex: number) =>
                    act(run(moveFieldMutation(id, toIndex))),
                },
              })}
            />
          </>
        }
        narrowSidebar={
          <DialogSidebarNarrow
            aria-label="Field"
            items={sidebarItems}
            value={field?.id ?? ''}
            onValueChange={choose}
            addAction={addAction}
          />
        }
        header={header}
        actions={actions}
        search={
          field?.kind === 'choice' || variable?.kind === 'choice'
            ? {
                value: query,
                onChange: setQuery,
                label: 'Search choices',
                placeholder: 'Search choices…',
              }
            : field?.kind === 'rows' && !variable
              ? {
                  value: query,
                  onChange: setQuery,
                  label: 'Search variables',
                  placeholder: 'Search variables…',
                }
              : undefined
        }
        contentClassName="px-3 py-2"
      >
        {!field ? (
          <p className="muted p-2 text-sm" data-testid="pdf-fields-empty">
            No fields yet. Add one with New field: a choice like Phase, a number or length like
            Clear height, or a yes/no.
          </p>
        ) : variable ? (
          <RowsVariablePane
            key={variable.id}
            document={document}
            field={field}
            variable={variable}
            query={query}
            units={units}
            format={format}
            write={writeVariables}
          />
        ) : (
          <>
            <FieldSettings
              key={field.id}
              document={document}
              field={field}
              units={units}
              format={format}
              usedByOptions={usedByOptions(document.records, familyNames, field.usedBy)}
              edit={edit}
              onReadOnly={(on) => void setReadOnly(field, on)}
            />
            {field.kind === 'rows' && (
              <RowsVariablesTable
                document={document}
                field={field}
                query={query}
                format={format}
                write={writeVariables}
                onOpen={(id) => {
                  setOpenVariableId(id)
                  setQuery('')
                }}
              />
            )}
            {field.kind === 'choice' && (
              <ChoicesTable
                document={document}
                field={field}
                query={query}
                units={units}
                editField={(patch) => act(editField(field.id, patch))}
                familyNames={familyNames}
                onSelect={onSelect ? select : undefined}
                onChanged={(from, to) => onValueChanged?.(field.id, from, to)}
                confirmZones={async (what, zones) =>
                  zones === 0 ||
                  (await confirm({
                    title: 'Delete choice',
                    description: `Delete ${what} with the zones that set only it (of ${plural(zones, 'zone')} setting it)? Undo brings them back.`,
                    confirmText: 'Delete',
                    destructive: true,
                  })) === true
                }
              />
            )}
          </>
        )}
      </DialogSidebarPane>
      <PdfDialogActions error={error} cancelLabel="Done" onCancel={close} />
    </>
  )
}

/** A Rows field's own default, in words: how many rows it holds. */
function fieldDefaultRowsText(field: PdfField): string {
  const held = field.default?.kind === 'constant' ? field.default.value : undefined
  const count = Array.isArray(held) ? held.length : 0
  return count ? plural(count, 'row') : 'No rows'
}

/** The field's settings, in one panel. */
function FieldSettings({
  document,
  field,
  units,
  format,
  usedByOptions: usedByRows,
  edit,
  onReadOnly,
}: {
  document: PdfDocument
  field: PdfField
  units: DisplayPreferences
  format: PdfMeasureFormat
  usedByOptions: readonly UsedByOption[]
  edit: (patch: Partial<Omit<PdfField, 'id'>>) => string | null
  onReadOnly: (on: boolean) => void
}) {
  const folders = document.records.takeoffFolders
  // F24: the project-wide dialog offers every field and measure, and warns of one the field's
  // families cannot supply.
  // HF9: a hole's formula reads that hole, and through it the object.
  const onHoles = isHoleField(field)
  const formulaTarget = onHoles ? 'holes' : 'objects'
  const formulaScope: FieldFormulaScope = {
    document,
    offers: { familyIds: [], kinds: [], target: formulaTarget },
    context: {
      familyIds: (field.usedBy ?? []).filter((id) => folders.some((folder) => folder.id === id)),
      kinds: [],
      target: formulaTarget,
    },
    everywhere: true,
    reach: { kind: 'field' },
  }
  // F23: a project's copy of a book field is made editable in the book.
  const bookLocked = !!field.readOnly && !!field.templateLink
  const depth = isDepthField(document.records.fields, field)
  return (
    <div className="mb-3" data-field-settings="">
      <FieldPanel {...typeDialogFieldPanel}>
        <PdfSelectField
          label="Kind"
          state={known(field.kind)}
          options={(Object.keys(FIELD_KIND_LABELS) as PdfFieldKind[]).map((kind) => ({
            value: kind,
            label: FIELD_KIND_LABELS[kind],
          }))}
          onCommit={(kind) => edit({ kind })}
        />
        {field.kind === 'choice' && !isLevelsField(field) && (
          <PdfSelectField
            label="Values"
            description="One value per object, or several as tags (like edge tags)."
            state={known<Several>(field.several === 'tags' ? 'tags' : 'one')}
            options={SEVERAL.map((value) => ({ value, label: SEVERAL_LABELS[value] }))}
            onCommit={(value) => edit({ several: value === 'one' ? undefined : value })}
          />
        )}
        {field.kind === 'rows' ? (
          <PdfOutputRow
            label="Applies to"
            value={APPLIES_TO_LABELS.objects}
            description="Rows belong to a whole object, never to an edge, a zone, a view or a count item."
          />
        ) : (
          <PdfSelectField
            label="Applies to"
            description="What the field's values are given to."
            state={known(field.appliesTo ?? 'objects')}
            options={appliesToChoices(field).map((value) => ({
              value,
              label: APPLIES_TO_LABELS[value],
            }))}
            onCommit={(value) => edit({ appliesTo: value === 'objects' ? undefined : value })}
          />
        )}
        <FieldPanelRow
          title="Used by"
          description="The families and tabs this field is used by. Every family when none is ticked."
        >
          {/* U1: the families and tabs the field is used by; empty is every family. */}
          <UsedByPicker
            look="field"
            usedBy={field.usedBy}
            options={usedByRows}
            title="The families and tabs this field is used by"
            onChange={(next) => edit({ usedBy: next ? [...next] : undefined })}
          />
        </FieldPanelRow>
        {field.kind === 'number' && (
          <>
            <PdfPickerField
              label="Unit"
              description="Length, Area, Volume and Count are measured: the value shows in the project's units and formulas read it as that quantity. Any other unit is shown after a plain number; type to make your own."
              state={known(fieldUnitValue(field))}
              options={fieldUnitOptions(field, format)}
              create={{
                noun: 'unit',
                onCreate: (name) =>
                  name.trim()
                    ? edit({ quantity: undefined, unit: name.trim() })
                    : 'Type a name for the new unit.',
              }}
              onCommit={(value) => edit(fieldUnitPatch(value))}
            />
          </>
        )}
        {field.kind === 'rows' ? (
          <PdfOutputRow
            label="Default"
            value={fieldDefaultRowsText(field)}
            description="An object with no rows of its own uses its condition's. Rows are entered on an object or in the condition dialog."
          />
        ) : (
          <>
            <FieldValueRow
              field={field}
              label="Default"
              description="The value where nothing else gives one (after the condition's and the family's). Use the ƒ button for a formula such as [Area] * [Thickness]."
              value={field.default}
              units={units}
              format={format}
              formula={formulaScope}
              onCommit={(value) => edit({ default: value ?? undefined })}
            />
            <PdfCheckboxField
              label="Required"
              description="A blank value is marked in the workbook."
              state={known(!!field.required)}
              onCommit={(on) => edit({ required: on ? true : undefined })}
            />
            <PdfCheckboxField
              label="Read-only"
              description={
                bookLocked
                  ? fieldReadOnlyBookMessage(field.name)
                  : 'Only the field, family and condition defaults give its value: no value by hand, on a count item, from a zone or a view, or from what a choice brings.'
              }
              disabled={bookLocked}
              state={known(!!field.readOnly)}
              onCommit={(on) => {
                onReadOnly(on)
                return null
              }}
            />
          </>
        )}
        {field.kind === 'length' && (
          <PdfCheckboxField
            label="Can vary across an object"
            description={
              depth
                ? `${field.name} is the system Thickness, which can always vary across an object.`
                : 'Offers Varies on an area, by edge or by point. Turning this off changes no saved value, and an object where it already varies keeps its values.'
            }
            disabled={depth}
            state={known(depth || !!field.canVary)}
            onCommit={(on) => edit({ canVary: on ? true : undefined })}
          />
        )}
        {field.kind === 'choice' && !onHoles && (
          <PdfCheckboxField
            label="Split rows"
            description="The workbook splits a family's rows by this field's value (F21)."
            state={known(!!field.splitRows)}
            onCommit={(on) => edit({ splitRows: on ? true : undefined })}
          />
        )}
        {field.kind !== 'rows' && !onHoles && (
          <PdfCheckboxField
            label="Drawing reads it"
            description="The drawing reads it (band Thickness, a count's W × L, Slope), so zones and views never set it (F8)."
            state={known(!!field.drawingReads)}
            onCommit={(on) => {
              // F25: a formula on a field the drawing reads would never run.
              const holder = on ? heldFormulaDefault(document, field) : null
              return holder
                ? `${field.name} holds a formula in ${holder}, and the drawing cannot read a formula. Turn it off with ƒ there first.`
                : edit({ drawingReads: on ? true : undefined })
            }}
          />
        )}
      </FieldPanel>
    </div>
  )
}

/** A choice field's choices (U2, F7): swatch, name, pattern, Used by, what it brings, zones. */
function ChoicesTable({
  document,
  field,
  query,
  units,
  editField,
  familyNames,
  onSelect,
  onChanged,
  confirmZones,
}: {
  document: PdfDocument
  field: PdfField
  query: string
  units: DisplayPreferences
  /** Edits the field on every sheet; answers the refusal, or null. */
  editField: (patch: Partial<Omit<PdfField, 'id'>>) => string | null
  familyNames: ReturnType<typeof useFamilyNames>
  onSelect?: (ids: string[]) => void
  /** A choice was renamed (`to`) or deleted (`null`). */
  onChanged: (from: string, to: string | null) => void
  confirmZones: (what: string, zones: number) => Promise<boolean>
}) {
  const choices = field.choices ?? []
  const text = query.trim().toLowerCase()
  const rows = useMemo(
    () => choices.filter((choice) => !text || choice.name.toLowerCase().includes(text)),
    [choices, text],
  )
  const zonesOf = useMemo(
    () => zonesByChoice(document.records.markups, field.id),
    [document.records.markups, field.id],
  )
  /** Every choice with `id` changed by `change`, written as one edit of the field. */
  const editChoice = (id: string, change: (choice: PdfFieldChoice) => PdfFieldChoice | null) =>
    editField({
      choices: choices.flatMap((choice) => {
        if (choice.id !== id) return [choice]
        const next = change(structuredClone(choice))
        return next ? [next] : []
      }),
    })
  const move = (id: string, toIndex: number) => {
    const list = [...choices]
    const from = list.findIndex((choice) => choice.id === id)
    const [moved] = list.splice(from, 1)
    list.splice(Math.max(0, Math.min(list.length, toIndex)), 0, moved)
    return editField({ choices: list })
  }
  if (!choices.length)
    return (
      <p className="muted p-2 text-sm" data-testid="pdf-fields-no-choices">
        No choices in {field.name} yet. Add one with New choice, or draw a zone and name one.
      </p>
    )
  if (!rows.length) return <p className="muted p-2 text-sm">No matching choices.</p>
  const columns: DataTableColumn[] = [
    { key: 'name', heading: 'Choice', width: 160 },
    { key: 'pattern', heading: 'Pattern', width: 110 },
    { key: 'used-by', heading: 'Used by', width: 150 },
    // HF7: a holes field's choices bring nothing.
    ...(isHoleField(field) ? [] : [{ key: 'brings', heading: 'Brings', width: 170 }]),
    { key: 'zones', heading: 'Zones', width: 60 },
  ]
  const usedByChoices = usedByOptions(document.records, familyNames)
  return (
    <DataTable
      label={`Choices of ${field.name}`}
      columns={columns}
      last={{ heading: '', minWidth: 40 }}
      storageKey="auxx.pdf.fields.choices.columns"
      data-testid="pdf-fields-choices"
    >
      <tbody>
        {rows.map((choice) => {
          const zones = zonesOf(choice.name)
          const index = choices.indexOf(choice)
          const color = choice.color ?? '#868e96'
          return (
            <DataTableRow key={choice.id} data-field-choice={choice.name}>
              <DataTableRowLabel>
                <div className={DATA_TABLE_LABEL_CLASS}>
                  <ColorPopover
                    label={`Color of ${choice.name}`}
                    value={color}
                    triggerTitle
                    triggerClassName="size-4 shrink-0 rounded-sm border p-0"
                    onPick={(next) =>
                      next && editChoice(choice.id, (c) => ({ ...c, color: next.toLowerCase() }))
                    }
                  >
                    <span className="block size-full rounded-sm" style={{ background: color }} />
                  </ColorPopover>
                  <TextCell
                    label={`Name of ${choice.name}`}
                    value={choice.name}
                    onCommit={(next) => {
                      if (next.trim() === choice.name) return null
                      const refusal = editChoice(choice.id, (c) => ({ ...c, name: next.trim() }))
                      if (!refusal) onChanged(choice.name, next.trim())
                      return refusal
                    }}
                  />
                </div>
              </DataTableRowLabel>
              <DataTableCell>
                <ChoicePatternCell
                  name={choice.name}
                  color={color}
                  pattern={choice.fillPattern}
                  onCommit={(patch) => {
                    const refusal = fillPatternPatchRefusal(patch)
                    if (refusal) return refusal
                    return editChoice(choice.id, (c) => {
                      const next = applyFillPatternPatch(c.fillPattern, patch, color)
                      if (next) c.fillPattern = next
                      else delete c.fillPattern
                      return c
                    })
                  }}
                />
              </DataTableCell>
              <DataTableCell>
                {/* U2: empty is every family the field reaches. */}
                <UsedByPicker
                  look="cell"
                  testId="choice-used-by"
                  usedBy={choice.usedBy}
                  options={usedByChoices}
                  title={`The families ${choice.name} is offered to`}
                  onChange={(next) =>
                    void editChoice(choice.id, (c) => {
                      if (next?.length) c.usedBy = [...next]
                      else delete c.usedBy
                      return c
                    })
                  }
                />
              </DataTableCell>
              {!isHoleField(field) && (
                <DataTableCell>
                  <BringsCell
                    document={document}
                    field={field}
                    choice={choice}
                    units={units}
                    onCommit={(brings) =>
                      editChoice(choice.id, (c) => {
                        if (Object.keys(brings).length) c.brings = brings
                        else delete c.brings
                        return c
                      })
                    }
                  />
                </DataTableCell>
              )}
              <DataTableCell>
                <span className={DATA_TABLE_TEXT_CLASS}>{zones.length || '—'}</span>
              </DataTableCell>
              <DataTableLastCell>
                <RowMenu label={`Choice actions ${choice.name}`} visible>
                  {onSelect && (
                    <RowMenuItem
                      disabled={!zones.length}
                      onSelect={() => onSelect(zones.map((zone) => zone.id))}
                    >
                      Select zones
                    </RowMenuItem>
                  )}
                  {onSelect && <RowMenuSeparator />}
                  <RowMenuEntries
                    entries={moveMenuEntries({
                      index,
                      count: choices.length,
                      reason: text ? 'Clear the search to move choices' : undefined,
                      onMove: (toIndex) => move(choice.id, toIndex),
                    })}
                  />
                  <RowMenuSeparator />
                  <RowMenuDelete
                    label={zones.length ? `Delete with ${plural(zones.length, 'zone')}` : 'Delete'}
                    onSelect={async () => {
                      if (!(await confirmZones(choice.name, zones.length))) return
                      if (!editChoice(choice.id, () => null)) onChanged(choice.name, null)
                    }}
                  />
                </RowMenu>
              </DataTableLastCell>
            </DataTableRow>
          )
        })}
      </tbody>
    </DataTable>
  )
}

/**
 * What a choice brings (F7): a popover with a row per other field (Repeat first), each with the
 * input of its kind (`FieldValueRow`) or a formula behind ƒ (F24); None or the row's dot brings
 * nothing. A read-only field shows greyed with the reason (F23).
 */
function BringsCell({
  document,
  field,
  choice,
  units,
  onCommit,
}: {
  document: PdfDocument
  field: PdfField
  choice: PdfFieldChoice
  units: DisplayPreferences
  onCommit: (brings: PdfFieldPlaceValues) => string | null
}) {
  const others = [REPEAT_FIELD as PdfField, ...projectFieldsOf(document)].filter(
    // HF7: no choice brings a holes field.
    (entry) => entry.id !== field.id && !isHoleField(entry),
  )
  const shown = bringsText(document, choice.brings)
  const formulaScope = placeFormulaScope(document)
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`What ${choice.name} brings`}
          title={shown || undefined}
          className={DATA_TABLE_CELL_CLASS}
        >
          <span className={cn('truncate', !shown && 'text-muted-foreground')}>{shown || '—'}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 gap-2 p-2">
        <div className="px-1">
          <p className="text-sm font-medium">{choice.name} brings</p>
          <p className="text-xs text-muted-foreground">
            Where {choice.name} is given, these values come with it.
          </p>
        </div>
        <div className="max-h-72 overflow-y-auto" data-field-brings="">
          <FieldPanel orientation="horizontal" defaultLabelWidth={140} resizeId="field-brings">
            {others.map((other) => {
              const value = choice.brings?.[other.id]
              return (
                <FieldValueRow
                  key={other.id}
                  field={other}
                  label={other.name}
                  value={
                    value === undefined
                      ? undefined
                      : isFieldFormula(value)
                        ? value
                        : { kind: 'constant', value }
                  }
                  units={units}
                  format={documentFormat(document)}
                  formula={{
                    ...formulaScope,
                    reach: { kind: 'choice', fieldId: field.id, choice: choice.name },
                  }}
                  {...(other.readOnly ? { readOnlyReason: fieldReadOnlyMessage(other.name) } : {})}
                  onCommit={(next) => {
                    const brings = { ...choice.brings }
                    if (next?.kind === 'constant') brings[other.id] = next.value
                    else if (next?.kind === 'formula') brings[other.id] = next
                    else delete brings[other.id]
                    return onCommit(brings)
                  }}
                />
              )
            })}
          </FieldPanel>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** A choice's Pattern cell: its swatch with the hatch, opening the Pattern panel. */
function ChoicePatternCell({
  name,
  color,
  pattern,
  onCommit,
}: {
  name: string
  color: string
  pattern: PdfFillPattern | undefined
  onCommit: (patch: PdfFillPatternPatch) => string | null
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Pattern of ${name}`}
          className={DATA_TABLE_CELL_CLASS}
          data-category-pattern={pattern?.pattern ?? 'none'}
        >
          <span
            aria-hidden="true"
            className="relative block size-4 shrink-0 overflow-hidden rounded-sm border"
            style={{ background: color }}
          >
            {pattern && <FillPatternOverlay pattern={pattern.pattern} color={pattern.color} />}
          </span>
          <span className="truncate">
            {pattern ? REGION_FILL_PATTERN_NAMES[pattern.pattern] : REGION_FILL_PATTERN_NAMES.none}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <PdfFillPatternPanel state={fillPatternFieldState([pattern])!} onCommit={onCommit} />
      </PopoverContent>
    </Popover>
  )
}
