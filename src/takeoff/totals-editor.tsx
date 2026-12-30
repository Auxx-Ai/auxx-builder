/**
 * The Totals tab, the same in the Fields dialog and the template's `FieldsPane`: the Design library
 * layout, a total's settings in one panel. It holds no document: the host lends its totals, what a
 * formula may name and four edits, each one undo step of its own history, each answering a refusal
 * or null.
 *
 * - **Sidebar:** the totals in their order, one New total at its foot, ⋯ Rename and Delete, and the moves,
 *   as the Fields dialog's list. Delete is at once (Undo brings it back); it is refused while another
 *   total reads it.
 * - **Formula:** `FormulaField`, with the check's message live under it, as a field's. Open at rest
 *   rather than `FormulaValue`, whose host cannot hear the text: a filtered read is a badge only while
 *   the text holds it (`totalFormulaTokens`).
 * - **Filter:** the picker writes what a person would type, through `withTotalFilter` (PO18), all its
 *   ticks as one edit on Apply. The badge's ids are bound when the text is saved, so a rename carries
 *   (`totalWithCurrentNames` shows it).
 * - **Unit:** only what fits the result (PO33); a compound as text (PO34).
 * - **A book's linked copy in a project** is edited as a field's copy is: all of it is the project's own
 *   and stays until a book's change of that aspect is taken (`template-changes.ts`).
 */
import { Sigma, TextCursorInput, Trash2, X } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { FIELD_FORMULA_SYNTAX } from '../formula/condition-formula'
import type { TakeoffUnitSystem } from '../formula/result-units'
import {
  foldTotalName,
  type TakeoffTotal,
  type TakeoffTotalEdit,
} from '../project-records/takeoff-totals'
import { type TotalFormulaContext, totalWithCurrentNames } from '../project-records/total-formula'
import { ChecklistPanel } from '../ui/checklist-add-button'
import {
  AnchoredCardFooter,
  AnchoredCardHeader,
  anchoredPopoverClassName,
} from '../ui/components/anchored-card'
import { Button } from '../ui/components/button'
import { Checkbox } from '../ui/components/checkbox'
import { IconButton } from '../ui/components/icon-button'
import { Notice } from '../ui/components/notice'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '../ui/components/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/components/select'
import {
  DialogSidebar,
  type DialogSidebarItem,
  DialogSidebarPane,
  type DialogSidebarProps,
  DialogSidebarSearch,
} from '../ui/dialog-sidebar'
import { DialogSidebarNarrow } from '../ui/dialog-sidebar-phone'
import { FieldInputAdapter } from '../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../ui/field-panel'
import { typeDialogFieldPanel } from '../ui/field-panel-presets'
import { FormulaField } from '../ui/formula-field/formula-field'
import { cn } from '../ui/lib/utils'
import { useRowRename } from '../ui/rename-input'
import {
  heldTotalFilterValues,
  newTotalName,
  pickedTotalFilterValues,
  toggledTotalFilterValue,
  type TotalFilterDraft,
  type TotalFilterOption,
  totalFilterChecklist,
  totalFilterOptions,
  totalFilterSentence,
  totalFilterWrites,
  totalFormulaEdit,
  totalFormulaProblems,
  totalFormulaReads,
  totalFormulaTokens,
  totalUnitChoice,
  withTotalFilters,
} from './total-formula-ui'

/** A refusal or null, now or once saved. */
export type TotalEditAnswer = string | null | Promise<string | null>

/** A total as the tab lists it. */
export type TakeoffTotalsEditorTotal = TakeoffTotal & {
  templateLink?: { bookId: string; templateId: string }
}

export interface TakeoffTotalsEditorProps {
  /** Who holds the list: what the Summary row says and the empty text. */
  level: 'book' | 'project'
  totals: readonly TakeoffTotalsEditorTotal[]
  /** Kept the same object while nothing changes: the formula's check hangs on it. */
  context: TotalFormulaContext
  system: TakeoffUnitSystem
  readOnly?: boolean
  add(total: { id: string; name: string; formula: string; shown: boolean }): TotalEditAnswer
  edit(id: string, edit: TakeoffTotalEdit, label: string): TotalEditAnswer
  remove(id: string): TotalEditAnswer
  move(id: string, toIndex: number): TotalEditAnswer
  /** A linked copy's book, by name. */
  bookNameOf?(bookId: string): string | undefined
  /** The pane header's end: a project's Undo and Redo. */
  actions?: ReactNode
  /** Where a refusal shows; absent: the tab's own line. */
  onMessage?(message: string | null): void
  resizeId: string
  className?: string
}

/** A row of the filter picker: its control starts at the label's end, as the Takeoff Filter's. */
const PICKER_ROW = '[&_[data-slot=field-row-content]]:ps-0'
const DEFAULT_UNIT = '__default'
/** What a filter's search says it looks through. */
const noun = (option: TotalFilterOption) =>
  option.kind === 'family' ? 'families' : option.kind === 'tab' ? 'tabs' : 'values'

export function TakeoffTotalsEditor({
  level,
  totals,
  context,
  system,
  readOnly,
  add,
  edit,
  remove,
  move,
  bookNameOf,
  actions,
  onMessage,
  resizeId,
  className,
}: TakeoffTotalsEditorProps) {
  const [chosen, setChosen] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [listQuery, setListQuery] = useState('')
  const total = totals.find((entry) => entry.id === chosen) ?? totals[0]
  const show = (next: string | null) => {
    setMessage(next)
    onMessage?.(next)
    return next
  }
  /** Settles an edit into the message line; a refusal now also answers the caller. */
  const act = (answer: TotalEditAnswer): string | null => {
    if (typeof answer === 'object' && answer) {
      void answer.then(show)
      return null
    }
    return show(answer)
  }
  const rename = useRowRename((id, name) => act(edit(id, { name }, 'Rename total')))
  const items: DialogSidebarItem<string>[] = totals.map((entry) => ({
    value: entry.id,
    label: entry.name,
    icon: <Sigma />,
    ...(entry.shown ? {} : { secondary: 'Hidden' }),
    data: { 'data-testid': `takeoff-total-${entry.id}` },
    ...(readOnly
      ? {}
      : {
          menu: {
            label: `Total actions ${entry.name}`,
            entries: [
              {
                label: 'Rename',
                icon: <TextCursorInput />,
                onSelect: () => {
                  setChosen(entry.id)
                  rename.start(entry.id, entry.name)
                },
              },
              {
                label: 'Delete total',
                icon: <Trash2 />,
                destructive: true,
                onSelect: () => void act(remove(entry.id)),
              },
            ],
          },
        }),
  }))
  const narrowedTo = listQuery.trim().toLowerCase()
  const renaming = total ? rename.row(total.id, `Rename ${total.name}`) : null
  const newTotal = () => {
    const id = crypto.randomUUID()
    // The new total is on the list whatever it was narrowed to.
    setListQuery('')
    const answer = add({ id, name: newTotalName(totals), formula: '', shown: true })
    setChosen(id)
    act(answer)
  }
  const addAction: DialogSidebarProps<string>['addAction'] = {
    label: 'New total',
    data: { 'data-testid': 'takeoff-totals-add' },
    onClick: newTotal,
  }
  return (
    <div className="flex min-w-0 flex-col" data-takeoff-totals-pane={level}>
      <DialogSidebarPane
        resizeId={resizeId}
        className={className}
        sidebar={
          <>
            <DialogSidebarSearch
              label="Search totals"
              placeholder="Search totals…"
              value={listQuery}
              testId="takeoff-totals-search"
              onChange={setListQuery}
            />
            <DialogSidebar
              aria-label="Totals"
              items={items.filter((item) => item.label.toLowerCase().includes(narrowedTo))}
              value={total?.id ?? ''}
              onValueChange={setChosen}
              {...(readOnly
                ? {}
                : {
                    addAction,
                  })}
              // A place is the whole list's, so no moves while it is narrowed.
              {...(readOnly || narrowedTo
                ? {}
                : {
                    reorder: {
                      onMove: ([id]: readonly string[], toIndex: number) =>
                        void act(move(id, toIndex)),
                    },
                  })}
            />
          </>
        }
        narrowSidebar={
          <DialogSidebarNarrow
            aria-label="Total"
            items={items}
            value={total?.id ?? ''}
            onValueChange={setChosen}
            {...(readOnly ? {} : { addAction })}
          />
        }
        header={
          total ? (
            (renaming?.titleContent ?? (
              <span className="truncate font-medium" data-testid="takeoff-total-name">
                {total.name}
              </span>
            ))
          ) : (
            <span className="muted">No totals</span>
          )
        }
        actions={renaming?.actions ?? actions}
        contentClassName="px-3 py-2"
      >
        {total ? (
          <TotalSettings
            key={total.id}
            level={level}
            total={total}
            context={context}
            system={system}
            readOnly={!!readOnly}
            edit={(change, label) => act(edit(total.id, change, label))}
            editAnswer={(change, label) => edit(total.id, change, label)}
            bookNameOf={bookNameOf}
          />
        ) : (
          <p className="muted p-2 text-sm" data-testid="takeoff-totals-empty">
            {level === 'book'
              ? 'No totals yet. A total adds up a measure or field across the job, such as the area of one family, and a project takes a linked copy.'
              : 'No totals yet. A total adds up a measure or field across the takeoff, such as the area of one family, and shows on the workbook’s Summary.'}
          </p>
        )}
      </DialogSidebarPane>
      {!onMessage && message ? (
        <p className="px-3 py-1 text-xs text-destructive" data-testid="takeoff-totals-message">
          {message}
        </p>
      ) : null}
    </div>
  )
}

/** One total's settings, in one panel as a field's. */
function TotalSettings({
  level,
  total,
  context,
  system,
  readOnly,
  edit,
  editAnswer,
  bookNameOf,
}: {
  level: 'book' | 'project'
  total: TakeoffTotalsEditorTotal
  context: TotalFormulaContext
  system: TakeoffUnitSystem
  readOnly: boolean
  edit(change: TakeoffTotalEdit, label: string): string | null
  /** The same edit, whose answer the formula field keeps open on. */
  editAnswer(change: TakeoffTotalEdit, label: string): TotalEditAnswer
  bookNameOf?: ((bookId: string) => string | undefined) | undefined
}) {
  const current = useMemo(() => totalWithCurrentNames(total, context), [total, context])
  const [draft, setDraft] = useState(current.formula)
  useEffect(() => setDraft(current.formula), [current.formula])
  const tokens = useMemo(
    () => totalFormulaTokens(context, total.id, draft),
    [context, total.id, draft],
  )
  const check = useMemo(
    () => totalFormulaProblems(context, total.id, current.refs),
    [context, total.id, current.refs],
  )
  // What was saved: the unit stays steady while a formula is half typed.
  const unit = useMemo(
    () => totalUnitChoice(current.formula, context, system, total.id),
    [current.formula, context, system, total.id],
  )
  const writeFormula = (next: string, label: string) =>
    editAnswer(totalFormulaEdit(next, total.unit, context, system, total.id), label)
  const link = total.templateLink
  return (
    <div className="mb-3 flex flex-col gap-2" data-total-settings={total.id}>
      <FieldPanel {...typeDialogFieldPanel}>
        <FieldPanelRow
          title="Formula"
          description="Adds up a measure or field across the takeoff: [Area], or [Volume | Phase = First, Second]. It may read other totals."
        >
          <div className="w-full min-w-0 flex-1" data-total-formula="">
            <FormulaField
              aria-label={`${total.name} formula`}
              value={current.formula}
              syntax={FIELD_FORMULA_SYNTAX}
              functions="core"
              tokens={tokens}
              check={check}
              look="row"
              showUses={false}
              disabled={readOnly}
              placeholder="[Area | Phase = First]"
              onChange={setDraft}
              // A pasted `=[Area]`: the mark only says it is a formula.
              onCommit={(next) => writeFormula(next.trim().replace(/^=\s*/, ''), 'Edit total')}
            />
          </div>
        </FieldPanelRow>
        {readOnly ? null : (
          <FieldPanelRow
            title="Filter"
            description="Narrows a read by family, tab or a choice field. Pick several values for either of them."
          >
            <TotalFilterPicker
              text={draft}
              context={context}
              onApply={(next) => writeFormula(next, 'Filter total')}
            />
          </FieldPanelRow>
        )}
        <FieldPanelRow
          title="Unit"
          description="The default follows the result's kind and the project's unit system. Only units that fit are offered."
        >
          {unit.options.length > 1 ? (
            <div className="w-full min-w-0" data-total-unit="">
              <FieldInputAdapter
                kind="select"
                aria-label="Unit"
                disabled={readOnly}
                value={
                  unit.options.some((option) => option.code === total.unit)
                    ? total.unit!
                    : DEFAULT_UNIT
                }
                onValueChange={(value) =>
                  void edit({ unit: value === DEFAULT_UNIT ? undefined : value }, 'Set total unit')
                }
              >
                <option value={DEFAULT_UNIT}>{`Default (${unit.defaultCode ?? ''})`}</option>
                {unit.options.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.name}
                  </option>
                ))}
              </FieldInputAdapter>
            </div>
          ) : (
            <output className="px-2 text-xs" data-total-unit-text="">
              {unit.compound ||
                unit.defaultCode ||
                (unit.kind === 'plain' ? 'None: a plain number' : 'Follows the formula')}
            </output>
          )}
        </FieldPanelRow>
        <FieldPanelRow
          title="Show on Summary"
          description={
            level === 'book'
              ? 'Whether a project’s Summary lists it. A project may change this for itself.'
              : 'Whether the workbook’s Summary lists it.'
          }
        >
          <Checkbox
            aria-label="Show on Summary"
            data-total-shown=""
            disabled={readOnly}
            checked={total.shown}
            onCheckedChange={(checked) =>
              void edit({ shown: checked === true }, 'Show total on Summary')
            }
          />
        </FieldPanelRow>
        {link ? (
          <FieldPanelRow
            title="From cost book"
            description="A linked copy. An edit here is this project's own and stays until you take a change of the same thing from the book."
          >
            <output className="px-2 text-xs" data-total-book-link={link.bookId}>
              {bookNameOf?.(link.bookId) ?? 'Linked to its book'}
            </output>
          </FieldPanelRow>
        ) : null}
      </FieldPanel>
    </div>
  )
}

/**
 * The filter picker (PO18), the Takeoff section's Filter popover in a field's place: what it filters in
 * its header, in plain words under that, then Filter by directly over its searchable values. A formula
 * with one read just edits it; several ask which, and none asks what to add up. Ticks are a draft across
 * every filter, several in one filter meaning either of them: Apply writes them as one edit, closing or
 * Escape drops them. A draft because a project's edit is an awaited save and each tick would be a step of
 * its history. Remove filter writes at once, and leaves any other filter's ticks for Apply.
 */
function TotalFilterPicker({
  text,
  context,
  onApply,
}: {
  text: string
  context: TotalFormulaContext
  onApply(next: string): TotalEditAnswer
}) {
  const [open, setOpen] = useState(false)
  const reads = totalFormulaReads(text)
  const measures = useMemo(
    () => totalFormulaTokens(context).filter((token) => token.group !== 'Totals'),
    [context],
  )
  const [readAt, setReadAt] = useState(0)
  const [measure, setMeasure] = useState('Area')
  // OP42: a read of a Rows field's total filters by its own variables, not the object's fields.
  const pickedMeasure = reads[readAt]?.read.measure ?? measure
  const options = useMemo(
    () => totalFilterOptions(context, pickedMeasure),
    [context, pickedMeasure],
  )
  const [optionName, setOptionName] = useState(options[0]?.name ?? '')
  const [draft, setDraft] = useState<TotalFilterDraft>({})
  const [refusal, setRefusal] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  /** A pick in Filter by moves on to its values when the list closes. */
  const toValues = useRef(false)
  const focusSearch = () => panel.current?.querySelector('input')?.focus()
  const read = reads[readAt]?.read
  const option = options.find((entry) => entry.name === optionName) ?? options[0]
  const picked = option ? pickedTotalFilterValues(read, draft, option.name) : []
  const writes = totalFilterWrites(read, options, draft)
  const held = !!option && heldTotalFilterValues(read, option.name).length > 0
  const place = read ? { at: readAt } : { measure }
  /** The read's first filter that the list offers: opens where it has something to show. */
  const startOn = (at: number) => {
    const first = foldTotalName(reads[at]?.read.filters[0]?.name ?? '')
    setOptionName(
      (options.find((entry) => foldTotalName(entry.name) === first) ?? options[0])?.name ?? '',
    )
    setDraft({})
    setRefusal(null)
  }
  const start = () => {
    const at = Math.max(reads.length - 1, 0)
    setReadAt(at)
    setMeasure('Area')
    startOn(at)
  }
  const write = async (next: string) => {
    const answer = await onApply(next)
    setRefusal(answer)
    return !answer
  }
  const apply = async () => {
    if (writes.length && (await write(withTotalFilters(text, place, writes)))) setOpen(false)
  }
  const removeFilter = async () => {
    if (!option) return
    const off = { kind: option.kind, name: option.name, values: [] }
    if (!(await write(withTotalFilters(text, place, [off])))) return
    const { [foldTotalName(option.name)]: _dropped, ...rest } = draft
    setDraft(rest)
    focusSearch()
  }
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) start()
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="xs"
          className="w-full justify-start"
          data-testid="takeoff-total-filter"
        >
          Filter…
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label="Filter"
        className={cn(anchoredPopoverClassName, 'w-80')}
        data-total-filter-picker=""
        // Radix would focus Close, the first control; the values are what opening it is for.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          focusSearch()
        }}
      >
        <AnchoredCardHeader className="h-7.5 pr-1 pl-2.5">
          <strong
            className="min-w-0 flex-1 truncate text-[13px] font-semibold"
            data-total-filter-title=""
          >
            {`Filter ${read?.measure ?? measure}`}
          </strong>
          <PopoverClose asChild>
            <IconButton size="icon-2xs" label="Close">
              <X />
            </IconButton>
          </PopoverClose>
        </AnchoredCardHeader>
        <p
          className="m-0 px-2.5 pb-1.5 text-[11px] text-muted-foreground"
          data-total-filter-summary=""
        >
          {totalFilterSentence(read, options, draft, read?.measure ?? measure)}
        </p>
        <FieldPanel
          appearance="plain"
          density="compact"
          orientation="horizontal"
          defaultLabelWidth={72}
          className="border-t py-1 pr-1.5"
        >
          {reads.length > 1 ? (
            <FieldPanelRow title="Read" className={PICKER_ROW}>
              <Select
                value={String(readAt)}
                onValueChange={(value) => {
                  setReadAt(Number(value))
                  startOn(Number(value))
                }}
              >
                <SelectTrigger size="xs" aria-label="Read" className="w-full min-w-0 rounded-md">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {reads.map((entry, at) => (
                    <SelectItem key={entry.from} value={String(at)}>
                      {entry.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldPanelRow>
          ) : null}
          {read ? null : (
            <FieldPanelRow title="Adds up" className={PICKER_ROW}>
              <Select value={measure} onValueChange={setMeasure}>
                <SelectTrigger size="xs" aria-label="Adds up" className="w-full min-w-0 rounded-md">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {measures.map((token) => (
                    <SelectItem key={token.id} value={token.name}>
                      {token.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldPanelRow>
          )}
          <FieldPanelRow title="Filter by" className={PICKER_ROW}>
            <Select
              value={option?.name ?? ''}
              onValueChange={(value) => {
                toValues.current = true
                setOptionName(value)
              }}
            >
              <SelectTrigger size="xs" aria-label="Filter by" className="w-full min-w-0 rounded-md">
                <SelectValue />
              </SelectTrigger>
              <SelectContent
                position="popper"
                onCloseAutoFocus={(event) => {
                  if (!toValues.current) return
                  toValues.current = false
                  event.preventDefault()
                  focusSearch()
                }}
              >
                {options.map((entry) => (
                  <SelectItem key={entry.name} value={entry.name}>
                    {entry.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FieldPanelRow>
        </FieldPanel>
        <div ref={panel} className="border-t">
          {option ? (
            <ChecklistPanel
              // Each filter's list starts with its own empty search.
              key={option.name}
              label={`${option.name} values`}
              noun={noun(option)}
              emptyText={`${option.name} has no values yet.`}
              options={totalFilterChecklist(option, picked)}
              onToggle={(value, checked) => {
                setRefusal(null)
                setDraft({
                  ...draft,
                  [foldTotalName(option.name)]: toggledTotalFilterValue(picked, value, checked),
                })
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
                event.preventDefault()
                event.stopPropagation()
                void apply()
              }}
            />
          ) : null}
        </div>
        {refusal ? (
          <div data-total-filter-refusal="">
            <Notice tone="error">{refusal}</Notice>
          </div>
        ) : null}
        <AnchoredCardFooter>
          {held && option ? (
            <Button
              variant="ghost"
              size="xs"
              className="min-w-0"
              data-testid="takeoff-total-filter-remove"
              onClick={() => void removeFilter()}
            >
              <span className="truncate">{`Remove ${option.name} filter`}</span>
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="xs"
            className="ms-auto shrink-0"
            data-testid="takeoff-total-filter-apply"
            disabled={!writes.length}
            onClick={() => void apply()}
          >
            Apply
          </Button>
        </AnchoredCardFooter>
      </PopoverContent>
    </Popover>
  )
}
