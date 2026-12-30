/**
 * A work item's side panel (mockups "Work items on the takeoff sheet", screen 1, and "the harder
 * cases", screen A): name, unit, the quantity per row, Priced by (one item, or a lookup table of
 * the book, its cells, bands and axes edited here or a new one made, `work-item-table.tsx`), Split
 * lines by and Cost under; or, with no work item yet, the New state with Add. The project
 * workbook's Inspector and the cost book's Takeoff template tab both render it, each lending the
 * book's template, records, tables, a `commit` that runs one edit as one step of the book and a
 * `saveTable` that saves a table the same way.
 *
 * The logic is `work-item-panel-model.ts`; this file renders it.
 */
import { Sigma } from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import { Button } from '../ui/components/button'
import { Notice } from '../ui/components/notice'
import { RadioGroup, RadioGroupItemCard } from '../ui/components/radio-group'
import { RadioTab, RadioTabItem } from '../ui/components/radio-tab'
import { SearchMenu, SearchMenuSelectTrigger } from '../ui/components/search-menu'
import { Spinner } from '../ui/components/spinner'
import { CostBookPicker } from '../ui/cost-book-picker'
import { FieldInputAdapter } from '../ui/field-input-adapter'
import { FieldNote, FieldPanel, FieldPanelRow } from '../ui/field-panel'
import { inspectorFieldPanel } from '../ui/field-panel-presets'
import { FormulaField } from '../ui/formula-field/formula-field'
import { InspectorSection } from '../ui/inspector-section'
import { TextField } from '../ui/mixed-controls'
import { FIELD_FORMULA_SYNTAX, bookFormulaTokens, fieldsOfFamily } from './book-field-formula'
import type { TakeoffTemplate, TakeoffTemplateGroup } from './contract/template'
import { editField, type TemplateBookRecord, type TemplateEdit } from './contract/template-edits'
import type { TemplateBookTable } from './contract/work-item-edits'
import {
  addEdit,
  addRefusal,
  checkedField,
  costUnderEdit,
  costUnderExample,
  costUnderTabEdit,
  costUnderView,
  exampleRow,
  exampleValue,
  formulaHint,
  hostChoiceEdit,
  hostFields,
  hostLines,
  ITEM_HINT,
  itemPickerRecords,
  itemTables,
  newWorkItemDraft,
  ONE_ITEM_HINT,
  type PricedByMode,
  pricedByItemEdit,
  pricedByMode,
  pricedByTableEdit,
  pricedItem,
  SPLIT_HINT,
  splitChoices,
  splitSummary,
  splitToggleEdit,
  tabFields,
  tabMeasures,
  type WorkItemDraft,
  type WorkItemExampleRow,
  workItemFormulaChecks,
  workItemFormulaEdit,
  type WorkItemFormulaNote,
  workItemFormulaPlace,
  workItemFormulaTokens,
  workItemUnitChoices,
  workItemUnitPatch,
  workItemUnitValue,
} from './work-item-panel-model'
import { NewWorkItemTable, WorkItemTable } from './work-item-table'

const BOOK_SOURCE = 'book'
const NO_ITEM = '__no-item'

export interface WorkItemPanelProps {
  template: TakeoffTemplate
  /** The tab the work item is on (or is added to). */
  group: TakeoffTemplateGroup
  /** The work item's field id; null: the New state. */
  fieldId: string | null
  records: readonly TemplateBookRecord[]
  tables: readonly TemplateBookTable[]
  /** The tab's first rows, for the examples; none on a template. */
  rows?: readonly WorkItemExampleRow[]
  /** Why nothing can be edited (a view-only book); absent: editable. */
  readOnly?: string | null
  /** Runs one edit as one step of the book; a string is the refusal. */
  commit(edit: TemplateEdit, label: string): string | null | Promise<string | null>
  /**
   * Saves a lookup table of the book (its cells, bands, axes, or a new one) as one step of the
   * book, with `edit` of the template in the same step when given; a string is the refusal. Absent:
   * a table is shown, not edited, and no new one is made here.
   */
  saveTable?(
    table: TemplateBookTable,
    label: string,
    edit?: TemplateEdit,
  ): string | null | Promise<string | null>
  /** Add ran: the new work item's id. */
  onAdded?(fieldId: string, name: string): void
  onCancel?(): void
  /** "Open in cost book"; absent: the link does not show. */
  onOpenCostBook?(): void
  /**
   * WE44: the last save reached the book but this project did not take it (the follow failed): the
   * sentence, with what to do. Absent or null: nothing to say.
   */
  followNotice?: string | null
}

export function WorkItemPanel(props: WorkItemPanelProps) {
  const { template, fieldId } = props
  const field = fieldId
    ? template.fields?.find((entry) => entry.id === fieldId && entry.workItem)
    : undefined
  if (fieldId && !field)
    return (
      <div className="p-3" data-work-item-panel="gone">
        <Notice layout="box">This work item is no longer in the book's template.</Notice>
      </div>
    )
  return field ? (
    <HeldPanel key={field.id} {...props} fieldId={field.id} />
  ) : (
    <NewPanel {...props} />
  )
}

/** The commit with its refusal kept for the panel's foot. */
function useRun(props: WorkItemPanelProps) {
  const [refusal, setRefusal] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const landed = async (step: () => string | null | Promise<string | null>) => {
    setBusy(true)
    try {
      const answer = await step()
      setRefusal(answer)
      return answer
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      setRefusal(text)
      return text
    } finally {
      setBusy(false)
    }
  }
  const run = async (edit: TemplateEdit | { refusal: string }, label: string) => {
    if ('refusal' in edit) {
      setRefusal(edit.refusal)
      return edit.refusal
    }
    return landed(() => props.commit(edit, label))
  }
  const { saveTable } = props
  const runTable = saveTable
    ? (table: TemplateBookTable, label: string, edit?: TemplateEdit) =>
        landed(() => saveTable(table, label, edit))
    : undefined
  return { refusal, busy, run, runTable, refuse: setRefusal }
}

/** A muted line under a section's control; inside a field panel, a `FieldNote` instead. */
const Hint = ({ children }: { children: ReactNode }) => (
  <p className="pt-1.5 text-xs text-muted-foreground">{children}</p>
)

/** The Inspector's field panel round a section's rows when the section has more than rows. */
const Rows = ({ children }: { children: ReactNode }) => (
  <FieldPanel {...inspectorFieldPanel}>{children}</FieldPanel>
)

/** The good tone of mockup A's formula messages (units convert, a measure reads 0 where it does not apply). */
const GOOD_NOTE =
  'rounded-md border border-[rgb(var(--good-500)/0.3)] bg-[rgb(var(--good-500)/0.12)] px-2.5 py-1 text-xs text-[rgb(var(--good-700))]'

/** The formula box's messages, at once and in mockup A's tones: errors red, warnings amber, the rest green. */
function FormulaNotes({ notes }: { notes: readonly WorkItemFormulaNote[] }) {
  if (!notes.length) return null
  return (
    <div className="flex flex-col gap-1 pt-1" data-work-item-formula-notes="">
      {notes.map((note) =>
        note.tone === 'good' ? (
          <p key={note.text} className={GOOD_NOTE} data-work-item-formula-note="good">
            {note.text}
          </p>
        ) : (
          <div key={note.text} data-work-item-formula-note={note.tone}>
            <Notice tone={note.tone} layout="box">
              {note.text}
            </Notice>
          </div>
        ),
      )}
    </div>
  )
}

function Header({ title, note, busy }: { title: string; note?: string; busy?: boolean }) {
  return (
    <div className="flex items-center gap-2 px-3 py-2 text-sm font-medium">
      <Sigma size={14} className="shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">{title}</span>
      {busy ? (
        // WE44: from the save until the project has taken it; the controls wait meanwhile.
        <span
          className="ms-auto flex items-center gap-1 text-xs font-normal text-muted-foreground"
          data-work-item-saving=""
        >
          <Spinner className="size-3" aria-label="Saving" />
          Saving…
        </span>
      ) : null}
      {note ? (
        <span className={`${busy ? '' : 'ms-auto '}text-xs text-muted-foreground`}>{note}</span>
      ) : null}
    </div>
  )
}

function UnitSelect({
  value,
  disabled,
  onChange,
}: {
  value: string
  disabled?: boolean
  onChange(unit: string): void
}) {
  return (
    <FieldPanelRow title="Unit">
      <FieldInputAdapter
        kind="select"
        aria-label="Unit"
        disabled={disabled}
        value={workItemUnitValue(value)}
        onValueChange={onChange}
      >
        {workItemUnitChoices(value).map((code) => (
          <option key={code} value={code}>
            {code}
          </option>
        ))}
      </FieldInputAdapter>
    </FieldPanelRow>
  )
}

function useFormulaNames(
  template: TakeoffTemplate,
  group: TakeoffTemplateGroup,
  id: string | null,
) {
  return useMemo(() => {
    const fields = tabFields(template, group)
    const measures = tabMeasures(group)
    return {
      fields,
      measures,
      tokens: workItemFormulaTokens(fields, bookFormulaTokens(fields, id ?? undefined), measures),
    }
  }, [template, group, id])
}

/** One item / Table, compact, in the Priced by section's title row (WE43). */
function PricedBySwitch({
  mode,
  disabled,
  onChange,
}: {
  mode: PricedByMode
  disabled?: boolean
  onChange(mode: PricedByMode): void
}) {
  return (
    <RadioTab
      size="xs"
      aria-label="Priced by"
      value={mode}
      disabled={disabled}
      data-work-item-priced-by=""
      onValueChange={(value) => onChange(value === 'table' ? 'table' : 'item')}
    >
      <RadioTabItem value="item" className="w-auto px-2">
        One item
      </RadioTabItem>
      <RadioTabItem value="table" className="w-auto px-2">
        Table
      </RadioTabItem>
    </RadioTab>
  )
}

function ItemPicker({
  records,
  value,
  missing,
  disabled,
  onChange,
}: {
  records: readonly TemplateBookRecord[]
  value: string
  missing?: { label: string }
  disabled?: boolean
  onChange(itemId: string): void
}) {
  const picker = useMemo(() => itemPickerRecords(records, BOOK_SOURCE), [records])
  return (
    <FieldPanelRow title="Item">
      <CostBookPicker
        aria-label="Item"
        look="field"
        kinds={['item']}
        records={picker}
        sources={[{ id: BOOK_SOURCE, name: 'Cost book' }]}
        value={value}
        placeholder="Search the cost book…"
        disabled={disabled}
        {...(missing ? { missing } : {})}
        extra={value ? [{ value: NO_ITEM, title: 'No item (not priced yet)' }] : []}
        onValueChange={(next) => onChange(next === NO_ITEM ? '' : next)}
      />
    </FieldPanelRow>
  )
}

function TableSelect({
  tables,
  value,
  disabled,
  onNew,
  onChange,
}: {
  tables: readonly TemplateBookTable[]
  value: string
  disabled?: boolean
  /** "New table…" picked; absent: not offered. */
  onNew?(): void
  onChange(tableId: string): void
}) {
  const offered = itemTables(tables)
  return (
    <FieldPanelRow title="Table">
      <FieldInputAdapter
        kind="select"
        aria-label="Table"
        disabled={disabled || (!offered.length && !onNew)}
        value={value}
        onValueChange={(next) => (next === NEW_TABLE ? onNew?.() : onChange(next))}
      >
        <option value="" disabled>
          {offered.length ? 'Pick a lookup table…' : 'The book has no lookup table of items'}
        </option>
        {offered.map((table) => (
          <option key={table.id} value={table.id}>
            {table.name}
          </option>
        ))}
        {onNew ? <option value={NEW_TABLE}>New table…</option> : null}
      </FieldInputAdapter>
    </FieldPanelRow>
  )
}

const NEW_TABLE = '__new-table'

function Foot({ refusal, notice }: { refusal: string | null; notice?: string | null }) {
  if (!refusal && !notice) return null
  return (
    <div className="flex flex-col gap-2 px-3 pb-3">
      {refusal ? (
        <Notice tone="error" layout="box">
          {refusal}
        </Notice>
      ) : null}
      {notice ? (
        <div data-work-item-follow-notice="">
          <Notice tone="warning" layout="box">
            {notice}
          </Notice>
        </div>
      ) : null}
    </div>
  )
}

/** The New state (mockup 1, "New work item"): a draft, one step on Add. */
function NewPanel(props: WorkItemPanelProps) {
  const { template, group, records, tables, readOnly } = props
  const [draft, setDraft] = useState<WorkItemDraft>(newWorkItemDraft)
  const { refusal, busy, run, runTable, refuse } = useRun(props)
  const [making, setMaking] = useState(false)
  const { fields, measures, tokens } = useFormulaNames(template, group, null)
  const checks = useMemo(
    () => workItemFormulaChecks(template, checkedField(undefined, draft, group.id), fields),
    [template, group.id, fields, draft.name, draft.unit],
  )
  const set = (patch: Partial<WorkItemDraft>) => setDraft((before) => ({ ...before, ...patch }))
  const waiting = addRefusal(draft)
  const add = async () => {
    if (waiting || readOnly) return
    const id = globalThis.crypto.randomUUID()
    const answer = await run(addEdit(group.id, id, draft, records, tables), 'Add work item')
    if (!answer) props.onAdded?.(id, draft.name.trim())
  }
  const table = itemTables(tables).find((entry) => entry.id === draft.tableId)
  const tableSelect = (
    <TableSelect
      tables={tables}
      value={draft.tableId}
      disabled={!!readOnly}
      {...(runTable && !readOnly ? { onNew: () => setMaking(true) } : {})}
      onChange={(tableId) => {
        setMaking(false)
        set({ tableId })
      }}
    />
  )
  return (
    <div className="flex flex-col" data-work-item-panel="new">
      <Header title="New work item" note={group.name} busy={busy} />
      <InspectorSection title="Work item" collapsible={false}>
        <FieldPanelRow title="Name">
          <FieldInputAdapter
            kind="text"
            aria-label="Name"
            autoFocus
            placeholder="Clean up"
            disabled={!!readOnly}
            value={draft.name}
            onChange={(event) => set({ name: event.target.value })}
          />
        </FieldPanelRow>
        <UnitSelect value={draft.unit} disabled={!!readOnly} onChange={(unit) => set({ unit })} />
      </InspectorSection>
      <InspectorSection title="Quantity, per row" collapsible={false} fieldPanel={false}>
        <div>
          <FormulaField
            aria-label="Quantity, per row"
            value={draft.formula}
            syntax={FIELD_FORMULA_SYNTAX}
            tokens={tokens}
            functions={false}
            check={checks.check}
            problems="underline"
            preview={(text) => <FormulaNotes notes={checks.notes(text, null)} />}
            disabled={!!readOnly}
            onChange={(formula) => set({ formula })}
          />
        </div>
        <Hint>{formulaHint(fields, measures)}</Hint>
      </InspectorSection>
      <InspectorSection
        title="Priced by"
        collapsible={false}
        fieldPanel={false}
        actions={
          <PricedBySwitch
            mode={draft.pricedBy}
            disabled={!!readOnly}
            onChange={(pricedBy) => set({ pricedBy })}
          />
        }
      >
        {draft.pricedBy === 'item' ? (
          <Rows>
            <ItemPicker
              records={records}
              value={draft.itemId}
              disabled={!!readOnly}
              onChange={(itemId) => set({ itemId })}
            />
            <FieldNote>{ITEM_HINT}</FieldNote>
          </Rows>
        ) : (
          <>
            {table && !(making && runTable) ? null : <Rows>{tableSelect}</Rows>}
            {making && runTable ? (
              <NewWorkItemTable
                template={template}
                group={group}
                tables={tables}
                onCreate={async (made) => {
                  const answer = await runTable(made, 'New table')
                  if (!answer) {
                    setMaking(false)
                    set({ tableId: made.id })
                  }
                  return answer
                }}
                onCancel={() => setMaking(false)}
              />
            ) : table ? (
              <WorkItemTable
                template={template}
                group={group}
                table={table}
                records={records}
                lead={tableSelect}
                disabled={!!readOnly}
                {...(runTable ? { onSave: runTable } : {})}
                onTemplateEdit={run}
                onRefusal={refuse}
                {...(props.onOpenCostBook ? { onOpenCostBook: props.onOpenCostBook } : {})}
              />
            ) : null}
          </>
        )}
      </InspectorSection>
      <div className="flex gap-1 px-3 py-2">
        <Button
          size="xs"
          variant="default"
          disabled={!!waiting || busy || !!readOnly}
          title={readOnly ?? waiting ?? undefined}
          data-work-item-add=""
          onClick={() => void add()}
        >
          Add work item
        </Button>
        {props.onCancel ? (
          <Button size="xs" variant="ghost" onClick={props.onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
      <Foot refusal={refusal} notice={props.followNotice ?? null} />
    </div>
  )
}

/** A work item of the book: each change one step. */
function HeldPanel(props: WorkItemPanelProps & { fieldId: string }) {
  const { template, group, records, tables, readOnly, fieldId, rows = [] } = props
  const field = template.fields!.find((entry) => entry.id === fieldId)!
  const item = field.workItem ?? {}
  const { refusal, busy, run, runTable, refuse } = useRun(props)
  // WE44: nothing more is edited until the last save has been taken by the project.
  const locked = !!readOnly || busy
  const [making, setMaking] = useState(false)
  const { fields, tokens } = useFormulaNames(template, group, fieldId)
  // The formula that prices the rows, where it lives: a family's (the row's the panel was opened
  // from, or the one picked here), else the work item's own.
  const [familyId, setFamilyId] = useState<string | null>(null)
  const opened = rows.find((row) => row.family)?.family ?? null
  const place = useMemo(
    () =>
      workItemFormulaPlace(template, group, field, familyId ? { id: familyId } : { name: opened }),
    [template, group, field, familyId, opened],
  )
  const checks = useMemo(
    () =>
      workItemFormulaChecks(
        template,
        checkedField(field, { name: field.name, unit: field.unit ?? '' }, place.family?.id),
        place.family ? fieldsOfFamily(template, place.family.id) : fields,
      ),
    [template, field, fields, place.family?.id],
  )
  const [picked, setPicked] = useState<PricedByMode | null>(null)
  const mode = pricedByMode(item, picked)
  const example = exampleValue(exampleRow(rows, place.family), field.unit)
  const priced = pricedItem(item, records)
  const tableId = item.pricedBy?.kind === 'table' ? item.pricedBy.table.id : ''
  const table = itemTables(tables).find((entry) => entry.id === tableId)
  const tableSelect = (
    <TableSelect
      tables={tables}
      value={tableId}
      disabled={locked}
      {...(runTable && !locked ? { onNew: () => setMaking(true) } : {})}
      onChange={(next) => {
        setMaking(false)
        void run(pricedByTableEdit(fieldId, next, tables), 'Edit Priced by')
      }}
    />
  )
  const splits = useMemo(() => splitChoices(template, group, fieldId), [template, group, fieldId])
  const hosts = useMemo(() => hostFields(template, group), [template, group])
  // Built on picked with nothing saved yet: the person chooses the field (none is guessed), and
  // nothing saves until one of its choices is named as a tab.
  const [asked, setAsked] = useState<{ fieldId: string | null; hint: string | null } | null>(null)
  const under = item.costUnder
  const view = costUnderView(group.name, hosts, under, asked)
  const { builtOn, field: hostField, words } = view
  const shownUnder = under ?? (hostField ? { field: hostField.id, hosts: {} } : null)
  const toBuiltOn = (hostId: string) => {
    if (!hostId) return setAsked({ fieldId: null, hint: null })
    const edit = costUnderEdit(template, fieldId, hostId)
    if ('refusal' in edit) return setAsked({ fieldId: hostId, hint: edit.refusal })
    setAsked(null)
    void run(edit, 'Edit Cost under')
  }
  return (
    <div className="flex flex-col" data-work-item-panel={fieldId}>
      <Header title={field.name} note={group.name} busy={busy} />
      <InspectorSection title="Work item" collapsible={false}>
        <TextField
          label="Name"
          value={field.name}
          disabled={locked}
          onCommit={(name) => {
            void run(editField(fieldId, { name }), 'Rename work item')
            return null
          }}
        />
        <UnitSelect
          value={field.unit ?? ''}
          disabled={locked}
          onChange={(unit) => void run(editField(fieldId, workItemUnitPatch(unit)), 'Edit unit')}
        />
      </InspectorSection>
      <InspectorSection title="Quantity, per row" collapsible={false} fieldPanel={false}>
        {place.families.length > 1 ? (
          <Rows>
            <FieldPanelRow title="Family">
              <FieldInputAdapter
                kind="select"
                aria-label="Formula of the family"
                value={place.family?.id ?? ''}
                onValueChange={setFamilyId}
              >
                {place.families.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </FieldInputAdapter>
            </FieldPanelRow>
          </Rows>
        ) : null}
        <div className={place.families.length > 1 ? 'pt-2' : undefined}>
          <FormulaField
            key={place.family?.id ?? 'own'}
            aria-label="Quantity, per row"
            value={place.text}
            syntax={FIELD_FORMULA_SYNTAX}
            tokens={tokens}
            functions={false}
            check={checks.check}
            problems="underline"
            preview={(text) => (
              <FormulaNotes
                notes={checks.notes(text, text.trim() === place.text.trim() ? example : null)}
              />
            )}
            disabled={locked}
            onCommit={(text) =>
              text.trim()
                ? run(workItemFormulaEdit(fieldId, place, text), 'Edit quantity')
                : 'A work item needs a quantity per row.'
            }
          />
        </div>
        {place.note ? <Hint>{place.note}</Hint> : null}
      </InspectorSection>
      <InspectorSection
        title="Priced by"
        collapsible={false}
        fieldPanel={false}
        actions={<PricedBySwitch mode={mode} disabled={locked} onChange={setPicked} />}
      >
        {mode === 'item' ? (
          <Rows>
            <ItemPicker
              records={records}
              value={priced.value}
              {...(priced.missing ? { missing: priced.missing } : {})}
              disabled={locked}
              onChange={(itemId) =>
                void run(pricedByItemEdit(fieldId, itemId, records), 'Edit Priced by')
              }
            />
            <FieldNote>{item.pricedBy?.kind === 'item' ? ONE_ITEM_HINT : ITEM_HINT}</FieldNote>
          </Rows>
        ) : (
          <>
            {table && !(making && runTable) ? null : <Rows>{tableSelect}</Rows>}
            {making && runTable ? (
              <NewWorkItemTable
                template={template}
                group={group}
                tables={tables}
                onCreate={async (made) => {
                  // One step: the table saved and set as this work item's Priced by.
                  const answer = await runTable(
                    made,
                    'New table',
                    pricedByTableEdit(fieldId, made.id, [made]),
                  )
                  if (!answer) {
                    setMaking(false)
                    setPicked('table')
                  }
                  return answer
                }}
                onCancel={() => setMaking(false)}
              />
            ) : table ? (
              <WorkItemTable
                template={template}
                group={group}
                table={table}
                records={records}
                lead={tableSelect}
                disabled={locked}
                {...(runTable ? { onSave: runTable } : {})}
                onTemplateEdit={run}
                onRefusal={refuse}
                {...(props.onOpenCostBook ? { onOpenCostBook: props.onOpenCostBook } : {})}
              />
            ) : item.pricedBy?.kind === 'table' ? (
              <div className="pt-2">
                <Notice tone="warning" layout="box">
                  {`The table ${item.pricedBy.table.name} is no longer in the book: the estimate shows the line unpriced.`}
                </Notice>
              </div>
            ) : null}
          </>
        )}
      </InspectorSection>
      <InspectorSection title="Split lines by" collapsible={false} fieldPanel={false}>
        <div>
          <SearchMenu
            label="Split lines by"
            noun="fields"
            several
            align="start"
            options={splits.map((choice) => ({
              id: choice.id,
              name: choice.name,
              checked: !!item.splitLinesBy?.includes(choice.id),
            }))}
            onPick={(id) => void run(splitToggleEdit(fieldId, item, id), 'Edit Split lines by')}
            trigger={
              <SearchMenuSelectTrigger
                label="Split lines by"
                value={splitSummary(item, splits)}
                className="w-full"
                disabled={locked}
                data-work-item-split=""
              />
            }
          />
        </div>
        <Hint>{SPLIT_HINT}</Hint>
      </InspectorSection>
      <InspectorSection title="Cost under" collapsible={false} fieldPanel={false}>
        <div className="flex flex-col gap-2">
          <RadioGroup
            aria-label="Cost under"
            value={builtOn ? 'builtOn' : 'tab'}
            disabled={locked}
            onValueChange={(value) => {
              if (value === 'tab') {
                setAsked(null)
                if (under) void run(costUnderTabEdit(fieldId), 'Edit Cost under')
              } else if (!under) setAsked({ fieldId: null, hint: null })
            }}
          >
            <RadioGroupItemCard
              id={`work-item-${fieldId}-tab`}
              value="tab"
              label="This tab"
              description={words.tab}
            />
            <RadioGroupItemCard
              id={`work-item-${fieldId}-built-on`}
              value="builtOn"
              label="What the row is built on"
              disabled={!hosts.length}
              description={words.builtOn}
            />
          </RadioGroup>
        </div>
        {builtOn && hosts.length ? (
          <div className="pt-2" data-work-item-cost-hosts="">
            <Rows>
              <FieldPanelRow title="Read from">
                <FieldInputAdapter
                  kind="select"
                  aria-label="Cost under, read from"
                  disabled={locked}
                  value={hostField?.id ?? ''}
                  onValueChange={toBuiltOn}
                >
                  {hostField ? null : <option value="">Choose a field…</option>}
                  {hosts.map((host) => (
                    <option key={host.id} value={host.id}>
                      {host.name}
                    </option>
                  ))}
                </FieldInputAdapter>
              </FieldPanelRow>
              {shownUnder
                ? hostLines(template, shownUnder).map((line) => (
                    <FieldPanelRow key={line.choiceId} title={line.name}>
                      <FieldInputAdapter
                        kind="select"
                        aria-label={`Cost under for ${line.name}`}
                        disabled={locked}
                        value={line.groupId || STAYS}
                        onValueChange={(groupId) => {
                          setAsked(null)
                          void run(
                            hostChoiceEdit(
                              template,
                              fieldId,
                              shownUnder,
                              line.choiceId,
                              groupId === STAYS ? '' : groupId,
                            ),
                            'Edit Cost under',
                          )
                        }}
                      >
                        <option value={STAYS}>{`Stays under ${group.name}`}</option>
                        {template.groups.map((tab) => (
                          <option key={tab.id} value={tab.id}>
                            {tab.name}
                          </option>
                        ))}
                      </FieldInputAdapter>
                    </FieldPanelRow>
                  ))
                : null}
            </Rows>
          </div>
        ) : null}
        {asked?.hint && !under ? <Hint>{asked.hint}</Hint> : null}
        {under && rows.length ? (
          <CostUnderExample
            rows={costUnderExample(template, group, under, rows, field.unit)}
            hostName={hostField?.name ?? 'Built on'}
          />
        ) : null}
        {under ? (
          <Hint>{`A row with no host stays under ${group.name}. The estimate gets one line under each element.`}</Hint>
        ) : null}
      </InspectorSection>
      <Foot refusal={refusal} notice={props.followNotice ?? null} />
    </div>
  )
}

const STAYS = '__stays'

function CostUnderExample({
  rows,
  hostName,
}: {
  rows: ReturnType<typeof costUnderExample>
  hostName: string
}) {
  return (
    <div className="mt-2 overflow-hidden rounded-md border">
      <table className="w-full border-collapse text-xs" data-work-item-cost-example="">
        <thead>
          <tr>
            {['Example row', hostName, 'Cost under'].map((title) => (
              <th
                key={title}
                className="border-b bg-muted/50 px-2 py-1 text-left font-medium text-muted-foreground"
              >
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.row} className="border-b last:border-b-0">
              <td className="px-2 py-1">{row.row}</td>
              <td className="px-2 py-1">
                {row.builtOn ?? <span className="text-muted-foreground">None</span>}
              </td>
              <td className="px-2 py-1">{row.costUnder}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
