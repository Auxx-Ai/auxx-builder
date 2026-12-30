/**
 * The condition dialog's Fields section (F5 levels 5 and 6; stream H): one row per field the
 * condition's family uses (F44, `condition-field-rows.ts` decides which, in Choices, Sizes, Numbers
 * and Extras), its default a constant or a formula. On a condition, a family's default shows as
 * what the row follows ("From Walls: 3 m"), and a value of its own carries the override dot with
 * Reset to family. Two columns after the value: Zones, the zone opt-out ("Use zones" or "Always
 * default", F9), once the field has a default; and Bar on number and length fields, a pin showing
 * the field as a row in the action bar and the measure tools' bar (F19). Until the condition or a
 * family above sets a list, the bar shows the fields given a constant default; the one list's Reset
 * is a dot beside the column's name. On a family, the same rows set the family's defaults, under
 * the defaults of the families above it, and a row above the list of the fields that name the
 * family ("Fields: Phase, Height") edits each field's one Used by list from this side (U1).
 *
 * The ƒ button of a row, or `=` at the start of its value, switches it to a formula (F24), which at
 * rest shows what it gives over the condition's or the family's objects, a family's inherited one
 * read only. **New field** in the section's header (F31) opens a menu of the kinds: the new field
 * is used by the condition's family (F16) and its row starts with ƒ on, with a Name row until the
 * dialog closes.
 *
 * A calculated field, one following a formula default with no value of the draft's own, is a read-only
 * row: its formula's value at rest, the formula on a click, "Calculated" in its `?` (WE23). Nothing
 * here reads a cost book or an assembly: a blank field takes only its own defaults.
 *
 * The defaults edit the dialog's draft (OK writes them with the rest); a choice created from a row
 * (F16), a new field and the family's Fields row go into the document at once, as a category made
 * from the old Categories section did.
 *
 * Finishing an edit redraws only the rows it changes: a row is memoized, what it reads of the
 * document is computed once per document, what it reads of the draft is its own default and two
 * yes/no values, and its actions are one stable object.
 */
import { ChevronDown, Pin, Plus, SquareDashed, SquareSlash, TrendingDown } from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { COUNTS_AS_FIELD_ID, fieldCanVary } from '../../project-records/fixed-fields'
import { countsAsFieldOf, requiredSizeBlank } from '../model/condition-inputs'
import { defaultOffersVaries } from '../measure/varying-read'
import { folderChain } from '../model/condition-family'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import {
  Command,
  CommandDetailItem,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList,
} from '../../ui/components/command'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { OverrideDot } from '../../ui/components/override-dot'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { PressedButtons } from '../../ui/components/pressed-buttons'
import { SearchInput } from '../../ui/components/search-clear'
import { Section } from '../../ui/components/section'
import { FieldNote, FieldPanel, type FieldPanelColumn, FieldPanelRow } from '../../ui/field-panel'
import { FieldPanelGroup } from '../../ui/field-panel-group'
import { typeDialogFieldPanel } from '../../ui/field-panel-presets'
import { cn } from '../../ui/lib/utils'
import { RECORD_PICKER_LOOK_CLASS, recordMatches } from '../../ui/record-picker'
import {
  addFieldChoiceMutation,
  addFieldMutation,
  editFieldMutation,
  setFieldUsedByFamilyMutation,
} from '../commands/field-list'
import { PdfPickerField, PdfSelectField, PdfTextField } from '../inspector/fields'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import {
  fieldFormulaBlock,
  type PdfField,
  type PdfFieldDefault,
  type PdfFieldDefaults,
  type PdfFieldKind,
  isMeasureFieldId,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
  isHoleField,
} from '../model/field'
import {
  type ConditionFieldShow,
  conditionFieldList,
  calculatedFieldText,
  fieldsBroughtInContext,
  hiddenConditionFieldsNote,
} from './condition-field-rows'
import { measureLengthFormat } from '../measure/format'
import { documentFormat } from './field-values'
import { defaultRowsActions, rowsTableOfDefault } from '../inspector/rows-table'
import { PdfRowsFieldBlock } from '../inspector/rows-table-view'
import { setFolderHiddenFieldsMutation } from './workbook-writes'
import {
  barFieldIdsOf,
  familyBarFields,
  familyFieldDefault,
  familyFieldOptOut,
  FIELD_KIND_LABELS,
  type FieldLengthText,
  fieldDefaultText,
  FORMULA_MARK,
  newFieldName,
  parseFieldDefaultText,
} from './field-defaults'
import {
  choicesInContext,
  fieldsInContext,
  projectFieldsOf,
  usedByReachesFolder,
} from './field-list'
import {
  FIELD_KIND_ICONS,
  FieldFormulaRow,
  type FieldFormulaScope,
  FieldFormulaToggle,
  useFormulaStartKey,
} from './field-value-row'

const known = <V,>(value: V) => ({ value, mixed: false })

/** The picker's entry for no default. */
const NO_DEFAULT = '__none'
/** VF28: a length field of a new area starts on Varies. */
const VARIES_COLUMN: FieldPanelColumn = {
  name: 'Varies',
  width: 42,
  tooltip: 'A new object starts with this field varying across it',
}
/** The widths of the Zones and Bar columns. */
const ZONES_COLUMN: FieldPanelColumn = {
  name: 'Zones',
  width: 42,
  tooltip: 'Zones can set this field',
}
const BAR_COLUMN_WIDTH = 34
const BAR_COLUMN_TOOLTIP = 'Shown as a row in the action bar and while drawing'
/** A cell's toggle: the color says its state. */
const COLUMN_TOGGLE_CLASS = 'size-5 rounded-[5px] [&_svg]:size-3.5'
/** The Name row of a new field: no cells, lined up with the rest. */
const NO_CELLS = [null, null, null]

export interface FieldDefaultsSectionProps {
  document: PdfDocument
  run: PdfRunCommand
  /** The family the rows are for: the condition's folder, or the family itself; null: none. */
  folderId: string | null
  /** A family's own rows (`folderId` is the family); else a condition's. */
  familyMode: boolean
  /** The condition's kind (U3: no area-only fields on a count); absent for a family. */
  kind?: string
  /** The draft's own defaults and opt-outs. */
  defaults: PdfFieldDefaults | undefined
  optOut: readonly string[] | undefined
  /** Sets (null: clears) the draft's own default of a field; a refusal, else null. */
  onDefault: (fieldId: string, value: PdfFieldDefault | null) => string | null
  /** Sets the draft's own opt-out of a field. */
  onOptOut: (fieldId: string, optOut: boolean) => string | null
  /** VF28: the length fields a new object starts on Varies; absent: not offered (no area). */
  varies?: readonly string[]
  /** Sets one field's starting on Varies. */
  onVaries?: (fieldId: string, on: boolean) => string | null
  /** The draft's own "Show in the bar" list (F19); absent: it follows its family or the rule. */
  bar?: readonly string[]
  /** Sets the draft's own bar list; null: follow the family or the rule again. */
  onBar?: (ids: string[] | null) => string | null
  length: FieldLengthText
  /** Opens the Fields dialog on a field ("Edit fields…"); absent: not offered. */
  onEditFields?: (fieldId: string) => void
  /** The saved condition the draft edits: its defaults decide a formula's cycles. */
  typeId?: string
}

export function FieldDefaultsSection({
  document,
  run,
  folderId,
  familyMode,
  kind,
  defaults,
  optOut,
  onDefault,
  onOptOut,
  varies,
  onVaries,
  bar,
  onBar,
  length,
  onEditFields,
  typeId,
}: FieldDefaultsSectionProps) {
  const [fresh, setFresh] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [show, setShow] = useState<ConditionFieldShow>('all')
  const records = document.records
  const folders = records.takeoffFolders
  const context = useMemo(
    () => ({
      familyIds: folderId ? [folderId] : [],
      kinds: kind ? [kind] : [],
      target: 'objects' as const,
    }),
    [folderId, kind],
  )
  // F18: Repeat takes a default like any number field (a condition counted ×N).
  const fields = useMemo(() => {
    // OP33: a Rows field stands in its block, not among the rows.
    const listed = fieldsInContext(document, context).filter((field) => field.kind !== 'rows')
    // HF7, HF8: a family or condition sets what its holes default to, here. An area's only.
    const holes =
      !kind || kind === 'measure-area'
        ? fieldsInContext(document, { ...context, target: 'holes' })
        : []
    // VF3: a system setting always exists, so it can be a default before anything set it.
    const countsAs =
      kind !== 'measure-perimeter' && !listed.some((field) => field.id === COUNTS_AS_FIELD_ID)
        ? [countsAsFieldOf(records.fields)]
        : []
    return [{ ...REPEAT_FIELD } as PdfField, ...listed, ...holes, ...countsAs]
  }, [records, context, kind])
  // The defaults it follows: a condition's family's; a family's, those of the families above it.
  const above = familyMode
    ? (folders.find((folder) => folder.id === folderId)?.parentId ?? null)
    : folderId
  // What each row reads of the document, the same objects until the document changes.
  const followed = useMemo(
    () =>
      new Map(
        fields.map((field) => {
          const inherited = familyFieldDefault(folders, above, field.id)
          return [
            field.id,
            {
              choices: choicesInContext(document, field, context).map((choice) => choice.name),
              inherited: inherited && { from: inherited.folder.name, value: inherited.value },
              optOutFrom: familyFieldOptOut(folders, above, field.id)?.name,
            },
          ]
        }),
      ),
    [records, fields, context, above],
  )
  const formulaScope: FieldFormulaScope = useMemo(
    () => ({
      document,
      context,
      ...(typeId ? { typeId } : {}),
      ...(familyMode && folderId
        ? { reach: { kind: 'family' as const, folderId } }
        : !familyMode && typeId
          ? { reach: { kind: 'condition' as const, typeId } }
          : {}),
    }),
    [document, context, typeId, familyMode, folderId],
  )
  // HF9: a hole's formula reads the hole, and is offered the hole's names.
  const holeFormulaScope: FieldFormulaScope = useMemo(
    () => ({ ...formulaScope, context: { ...context, target: 'holes' as const } }),
    [formulaScope, context],
  )
  const hiddenColumnFields = useMemo(
    // A hole's value is no column of an object's row.
    () => fields.filter((field) => field.id !== REPEAT_FIELD_ID && !isHoleField(field)),
    [fields],
  )
  // F19: what the bar shows, and what it follows when the draft has no list of its own.
  const barIds = barFieldIdsOf(
    folders,
    { ...(bar ? { barFields: [...bar] } : {}), fieldDefaults: defaults },
    above,
  )
  const barOwn = !!bar
  const barOffered = !!onBar
  const barStatus = useMemo(() => {
    if (!barOffered) return null
    const family = familyBarFields(folders, above)
    return {
      own: barOwn,
      follows: family
        ? `Set on ${family.folder.name}`
        : 'Shown while it has a value as its default',
      resetTo: family ? 'family' : 'default',
    }
  }, [barOffered, barOwn, folders, above])
  // The rows' actions: one object for the section's life, reading the latest props when called.
  const latest = useRef({ run, onDefault, onOptOut, onVaries, onBar, onEditFields, barIds })
  latest.current = { run, onDefault, onOptOut, onVaries, onBar, onEditFields, barIds }
  const [actions] = useState<FieldRowActions>(() => ({
    run: (mutation) => latest.current.run(mutation),
    setDefault: (fieldId, value) => latest.current.onDefault(fieldId, value),
    setOptOut: (fieldId, on) => latest.current.onOptOut(fieldId, on),
    setVaries: (fieldId, on) => latest.current.onVaries?.(fieldId, on) ?? null,
    setBar: (fieldId, on) => {
      const rest = latest.current.barIds.filter((id) => id !== fieldId)
      return latest.current.onBar?.(on ? [...rest, fieldId] : rest) ?? null
    },
    resetBar: () => void latest.current.onBar?.(null),
    editFields: (fieldId) => latest.current.onEditFields?.(fieldId),
  }))
  const brought = useMemo(() => fieldsBroughtInContext(document, context), [records, context])
  const list = useMemo(
    () =>
      conditionFieldList({
        fields,
        own: defaults,
        optOut,
        inheritedOf: (fieldId) => followed.get(fieldId)?.inherited?.value,
        brought,
        fresh,
        query,
        show,
      }),
    [fields, defaults, optOut, followed, brought, fresh, query, show],
  )
  // OP33: the same block as the Inspector's, on the draft's default; what it reads of the object is a
  // default's constant, this draft's or what it follows, since no object stands behind it.
  const rowsFields = useMemo(
    () =>
      fieldsInContext(document, context).filter((field) => {
        if (field.kind !== 'rows') return false
        if (query.trim() && !field.name.toLowerCase().includes(query.trim().toLowerCase()))
          return false
        return show !== 'with-value' || !!defaults?.[field.id]
      }),
    [records, context, query, show, defaults],
  )
  const constantOf = (name: string) => {
    const key = name.trim().toLowerCase()
    const field = (records.fields ?? []).find((each) => each.name.trim().toLowerCase() === key)
    if (!field) return null
    const held =
      defaults?.[field.id] ?? familyFieldDefault(folders, above, field.id)?.value ?? field.default
    return held?.kind === 'constant' &&
      (typeof held.value === 'number' ||
        typeof held.value === 'string' ||
        typeof held.value === 'boolean')
      ? held.value
      : null
  }
  const rowsBlocks = rowsFields.map((field) => {
    const held = familyFieldDefault(folders, above, field.id)
    const table = rowsTableOfDefault({
      field,
      own: defaults?.[field.id],
      inherited: held && { from: held.folder.name, value: held.value },
      sourceName: familyMode ? 'this family' : 'this condition',
      constantOf,
      length: measureLengthFormat(documentFormat(document)),
      format: documentFormat(document),
    })
    return (
      <PdfRowsFieldBlock
        key={field.id}
        table={table}
        actions={defaultRowsActions(table, (rows) =>
          onDefault(field.id, rows && { kind: 'constant', value: [...rows] }),
        )}
        stateId={`condition-fields/rows/${field.id}`}
        {...(onEditFields ? { onEditField: () => onEditFields(field.id) } : {})}
      />
    )
  })
  const blocksAfter = list.groups.reduce(
    (last, group, at) =>
      group.id === 'choices' || group.id === 'sizes' || group.id === 'numbers' ? at : last,
    -1,
  )
  const offersVaries = !!varies
  const columns = useMemo<readonly FieldPanelColumn[]>(
    () => [
      ...(barStatus
        ? [
            ZONES_COLUMN,
            {
              name: 'Bar',
              width: BAR_COLUMN_WIDTH,
              tooltip: BAR_COLUMN_TOOLTIP,
              // One list per condition or family, so one Reset, on the column.
              ...(barStatus.own
                ? {
                    after: (
                      <OverrideDot
                        state="all"
                        label="the bar list"
                        from={barStatus.resetTo}
                        data-testid="field-bar-reset"
                        onReset={actions.resetBar}
                      />
                    ),
                  }
                : {}),
            },
          ]
        : [ZONES_COLUMN]),
      ...(offersVaries ? [VARIES_COLUMN] : []),
    ],
    [barStatus, actions, offersVaries],
  )
  if (!fields.length && !familyMode) return null
  // F31, F16: at once, used by the family the rows are for, its row starting with ƒ on.
  const addField = (fieldKind: PdfFieldKind) => {
    let added: string | null = null
    const refusal = run(
      addFieldMutation(
        {
          name: newFieldName(document, fieldKind),
          kind: fieldKind,
          ...(fieldKind === 'choice' ? { choices: [], splitRows: true as const } : {}),
          ...(folderId ? { usedBy: [folderId] } : {}),
        },
        { onAdded: (id) => (added = id) },
      ),
    )
    setError(refusal)
    if (!refusal) setFresh(added)
  }
  const note = hiddenConditionFieldsNote(list.hidden)
  const searching = !!query.trim()
  const firstHidden = list.hidden.first
  // F35: no family, every group starts closed; a family, all but Extras.
  const familyKey = folderId ? 'family' : 'none'
  return (
    <Section
      title="Fields"
      collapsible={false}
      actions={
        <>
          <SearchInput
            size="sm"
            wrapperClassName="w-40"
            aria-label="Find a field"
            placeholder="Find a field…"
            data-testid="condition-fields-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <PressedButtons
            label="Fields shown"
            className="text-xs font-normal"
            options={[
              { value: 'all', label: `All ${list.all}` },
              { value: 'with-value', label: `With a value ${list.withValue}` },
            ]}
            value={show}
            onValueChange={setShow}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="transparent" size="sm" data-testid="condition-new-field">
                <Plus aria-hidden="true" />
                New field
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {(Object.keys(FIELD_KIND_LABELS) as PdfFieldKind[]).map((fieldKind) => (
                <DropdownMenuItem key={fieldKind} onSelect={() => addField(fieldKind)}>
                  {FIELD_KIND_ICONS[fieldKind]}
                  {FIELD_KIND_LABELS[fieldKind]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    >
      <div data-condition-fields="">
        {error && <p className="px-1 pb-1 text-xs text-destructive">{error}</p>}
        {familyMode && folderId && (
          <FieldPanel {...typeDialogFieldPanel} className="mb-2">
            <FamilyFieldsRow document={document} run={actions.run} folderId={folderId} />
            <HiddenColumnsRow
              document={document}
              run={actions.run}
              folderId={folderId}
              fields={hiddenColumnFields}
            />
          </FieldPanel>
        )}
        <FieldPanel {...typeDialogFieldPanel} columns={columns}>
          {blocksAfter < 0 && rowsBlocks}
          {list.groups.flatMap((group, at) => [
            <FieldPanelGroup
              key={`${familyKey}/${group.id}`}
              title={group.title}
              count={group.fields.length}
              stateId={`condition-fields/${familyKey}/${group.id}`}
              defaultOpen={!!folderId && group.id !== 'extras'}
              reveal={group.reveal}
              forceOpen={searching}
            >
              {group.fields.map((field) => (
                <FieldDefaultRows
                  key={field.id}
                  {...followed.get(field.id)!}
                  actions={actions}
                  field={field}
                  fresh={field.id === fresh}
                  formulaScope={isHoleField(field) ? holeFormulaScope : formulaScope}
                  calculated={list.calculated.get(field.id)}
                  own={defaults?.[field.id]}
                  optedOut={!!optOut?.includes(field.id)}
                  {...(varies
                    ? {
                        varies: varies.includes(field.id),
                        canVary: fieldCanVary(records.fields, field),
                        variesFrom: folderChain(folders, above ?? undefined).find((folder) =>
                          folder.family?.fieldVaryingDefaults?.includes(field.id),
                        )?.name,
                      }
                    : {})}
                  length={length}
                  barStatus={barStatus}
                  barOn={barIds.includes(field.id)}
                  canEditFields={!!onEditFields}
                />
              ))}
            </FieldPanelGroup>,
            ...(at === blocksAfter ? rowsBlocks : []),
          ])}
          {!list.groups.length && !rowsBlocks.length && (
            <FieldNote className="text-center">No field matches</FieldNote>
          )}
        </FieldPanel>
        {note && (
          <FieldNote data-testid="condition-fields-note">
            {note}
            {onEditFields && firstHidden && (
              <>
                {' '}
                <button
                  type="button"
                  className="text-info hover:underline"
                  onClick={() => actions.editFields(firstHidden)}
                >
                  Open in Fields…
                </button>
              </>
            )}
          </FieldNote>
        )}
      </div>
    </Section>
  )
}

/** What a row does; `FieldDefaultsSection` keeps one object of these. */
interface FieldRowActions {
  run: PdfRunCommand
  setDefault: (fieldId: string, value: PdfFieldDefault | null) => string | null
  setOptOut: (fieldId: string, on: boolean) => string | null
  setVaries: (fieldId: string, on: boolean) => string | null
  setBar: (fieldId: string, on: boolean) => string | null
  resetBar: () => void
  editFields: (fieldId: string) => void
}

/** A field the bar can show as a row (F19): a number or length the user can type, not a measure. */
const isBarField = (field: Pick<PdfField, 'id' | 'kind'>) =>
  (field.kind === 'number' || field.kind === 'length') && !isMeasureFieldId(field.id)

/**
 * One field's row: its default, then its cells: the zone opt-out when it has a default, and for a
 * number or a length the pin that shows it in the bar. A new field has a Name row too.
 */
const FieldDefaultRows = memo(function FieldDefaultRows({
  actions,
  field,
  fresh,
  formulaScope,
  choices,
  own,
  calculated,
  inherited,
  optOutFrom,
  optedOut,
  varies,
  canVary,
  variesFrom,
  barStatus,
  barOn,
  length,
  canEditFields,
}: {
  /** VF28: offered, and whether it is on here; absent: not offered. */
  varies?: boolean
  /** VF1: the field is set up to vary (`fieldCanVary`). */
  canVary?: boolean
  /** The family above that starts it on Varies. */
  variesFrom?: string | undefined
  /** WE23: the formula it is calculated by, so a read-only row; absent: a row to type in. */
  calculated: string | undefined
  actions: FieldRowActions
  field: PdfField
  /** Just made by New field (F31): ƒ on, and a Name row. */
  fresh: boolean
  formulaScope: FieldFormulaScope
  /** The choices offered here (U2). */
  choices: readonly string[]
  own: PdfFieldDefault | undefined
  inherited: { from: string; value: PdfFieldDefault } | undefined
  /** A family above opts out, so the opt-out row is that family's. */
  optOutFrom: string | undefined
  /** The draft's own opt-out. */
  optedOut: boolean
  /**
   * null: no switches; `own`: the draft has a bar list of its own (the dot, Reset); `follows`: what
   * a switch reads without one.
   */
  barStatus: { own: boolean; follows: string; resetTo: string } | null
  barOn: boolean
  length: FieldLengthText
  canEditFields: boolean
}) {
  const { run } = actions
  const onDefault = (value: PdfFieldDefault | null) => actions.setDefault(field.id, value)
  // F8: zones never set a field the drawing reads, nor a hole's (HF7): nothing to opt out of.
  const optOut =
    field.drawingReads || isHoleField(field) || !(own || inherited)
      ? null
      : optOutFrom !== undefined
        ? { on: true, from: optOutFrom }
        : { on: optedOut }
  const bar = barStatus && isBarField(field) ? barStatus : null
  // Asked for with ƒ (`formula`) or against an inherited formula (`plain`); else it follows the value.
  const [mode, setMode] = useState<'follow' | 'formula' | 'plain'>(fresh ? 'formula' : 'follow')
  useEffect(() => {
    if (fresh) setMode('formula')
  }, [fresh])
  const shown = own ?? inherited?.value
  const byFormula = mode === 'formula' || (mode === 'follow' && shown?.kind === 'formula')
  // What the plain control shows: never an inherited formula's text.
  const constant = shown?.kind === 'constant' ? shown : undefined
  const inheritedText = inherited
    ? `From ${inherited.from}: ${fieldDefaultText(field, inherited.value, length) || '(No value)'}`
    : undefined
  const override = inherited
    ? {
        active: !!own,
        label: field.name,
        from: 'family',
        onReset: () => {
          setMode('follow')
          onDefault(null)
        },
      }
    : undefined
  const icon = FIELD_KIND_ICONS[field.kind]
  // A value wanted and none anywhere (WB77), in the warning color like the workbook's blank.
  const wanted = !!field.required && requiredSizeBlank(shown ?? field.default)
  const valueTone = wanted ? ('warning' as const) : undefined
  const noneLabel = wanted ? 'Required' : 'None'
  const followedConstant = field.default?.kind === 'constant' ? field.default : undefined
  const zonesCell = optOut && (
    <IconButton
      size="icon-xs"
      wrap
      className={cn(
        COLUMN_TOGGLE_CLASS,
        optOut.on ? 'text-(--severity-warning-fg)' : 'text-info hover:text-info',
      )}
      label={`${field.name} zones`}
      aria-pressed={!optOut.on}
      data-field-zones={optOut.on ? 'default' : 'zones'}
      tooltip={
        optOut.on
          ? 'Always default: every object takes the default, whatever zones it crosses. Click to use zones.'
          : `Use zones: ${field.name} by hand, zone, view, then the default. Click for always default.`
      }
      {...(optOut.from ? { disabledReason: `Always default, set on ${optOut.from}.` } : {})}
      onClick={() => actions.setOptOut(field.id, !optOut.on)}
    >
      {optOut.on ? <SquareSlash aria-hidden="true" /> : <SquareDashed aria-hidden="true" />}
    </IconButton>
  )
  const barCell = bar && (
    <IconButton
      size="icon-xs"
      className={cn(
        COLUMN_TOGGLE_CLASS,
        !barOn
          ? 'text-muted-foreground/40 hover:text-foreground'
          : bar.own
            ? 'text-info hover:text-info'
            : 'text-info/60 hover:text-info',
      )}
      label={`${field.name} in the bar`}
      aria-pressed={barOn}
      data-field-bar={bar.own ? 'own' : 'follows'}
      tooltip={`Show ${field.name} as a row in the action bar and while drawing. ${bar.own ? 'Set here.' : `${bar.follows}.`}`}
      onClick={() => actions.setBar(field.id, !barOn)}
    >
      <Pin aria-hidden="true" />
    </IconButton>
  )
  const variesCell = varies !== undefined &&
    defaultOffersVaries(field, !!canVary, varies || !!variesFrom) && (
      <IconButton
        size="icon-xs"
        className={cn(
          COLUMN_TOGGLE_CLASS,
          varies || variesFrom
            ? 'text-info hover:text-info'
            : 'text-muted-foreground/40 hover:text-foreground',
        )}
        label={`${field.name} varies`}
        aria-pressed={varies || !!variesFrom}
        data-field-varies={varies || variesFrom ? 'varies' : 'constant'}
        tooltip={
          !canVary
            ? `${field.name} is not set up to vary, so a new object starts with one ${field.name}. Click to clear this.`
            : varies
              ? `A new object starts with ${field.name} varying across it. Click for constant.`
              : `A new object starts with one ${field.name}. Click to start it varying.`
        }
        {...(variesFrom ? { disabledReason: `Starts on Varies, set on ${variesFrom}.` } : {})}
        onClick={() => actions.setVaries(field.id, !varies)}
      >
        <TrendingDown aria-hidden="true" />
      </IconButton>
    )
  const trailing = [
    zonesCell || null,
    ...(barStatus ? [barCell || null] : []),
    ...(varies !== undefined ? [variesCell || null] : []),
  ]
  const block = fieldFormulaBlock(field)
  const description = [
    inheritedText ??
      (isHoleField(field)
        ? `The ${field.name} of holes that hold none of their own. A value, or with ƒ a formula over the hole's measures.`
        : field.kind === 'choice'
          ? `The ${field.name} of objects that get none by hand, from a zone or a view.`
          : block
            ? 'A value.'
            : 'A value, or with ƒ a formula over the measures and fields.'),
    block,
  ]
    .filter(Boolean)
    .join(' ')
  const formulaStart = useFormulaStartKey(field, () => setMode('formula'))
  // Off with a formula still inherited: the plain control, for a value of its own (F31).
  const plainMode = inherited?.value.kind === 'formula' ? ('plain' as const) : ('follow' as const)
  const toggle = (
    <FieldFormulaToggle
      field={field}
      on={byFormula}
      holds={byFormula && shown?.kind === 'formula'}
      onToggle={() => {
        if (!byFormula) return setMode('formula')
        if (own?.kind === 'formula') onDefault(null)
        setMode(plainMode)
      }}
    />
  )
  const valueCell = {
    action: toggle,
    notice: formulaStart.notice,
    contentProps: formulaStart.contentProps,
  }
  if (calculated !== undefined)
    return (
      <FieldFormulaRow
        field={field}
        label={field.name}
        description={calculatedFieldText(field.name, calculated, inherited?.from)}
        icon={icon}
        trailing={trailing}
        scope={formulaScope}
        text={calculated}
        readOnly
        onCommit={() => null}
      />
    )
  return (
    <>
      {fresh && (
        <PdfTextField
          label="Name"
          description="The new field's name. Rename it later in the Fields dialog."
          state={known(field.name)}
          trailing={NO_CELLS.slice(0, trailing.length)}
          onCommit={(name) => run(editFieldMutation(field.id, { name }))}
        />
      )}
      {byFormula ? (
        <FieldFormulaRow
          field={field}
          label={field.name}
          description={description}
          override={override}
          toggle={toggle}
          icon={icon}
          trailing={trailing}
          scope={formulaScope}
          text={shown?.kind === 'formula' ? shown.text : ''}
          // An inherited formula is the family's: ƒ off and on again starts one from it (F31).
          readOnly={!own && mode === 'follow'}
          autoFocus={mode === 'formula' && own?.kind !== 'formula'}
          onCancel={() => {
            formulaStart.refocusPlain()
            setMode(plainMode)
          }}
          // An inherited formula's text only starts this one: Escape leaves it as it was.
          cancelOnEscape={mode === 'formula' && own?.kind !== 'formula'}
          // A new field's row keeps ƒ on (F31), since its Name row takes the focus from it.
          {...(fresh ? {} : { onLeaveEmpty: () => setMode(plainMode) })}
          onCommit={(formula) => {
            // A blank box leaves a value it was asked over as it is.
            if (!formula && own?.kind !== 'formula') return null
            return onDefault(formula)
          }}
        />
      ) : field.kind === 'choice' && !field.several ? (
        <PdfPickerField
          label={field.name}
          description={description}
          override={override}
          valueCell={valueCell}
          icon={icon}
          trailing={trailing}
          valueTone={valueTone}
          state={known(typeof constant?.value === 'string' ? constant.value : NO_DEFAULT)}
          options={[
            { value: NO_DEFAULT, label: noneLabel },
            ...choices.map((name) => ({ value: name, label: name })),
          ]}
          create={{
            noun: 'choice',
            // F16: the choice goes into the document now, with no Used by; the default waits for OK.
            onCreate: (name) => {
              let added = ''
              const refusal = run(
                addFieldChoiceMutation(field.id, name, { onAdded: (n) => (added = n) }),
              )
              return refusal ?? onDefault({ kind: 'constant', value: added })
            },
          }}
          manage={
            canEditFields
              ? { label: 'Edit fields…', onManage: () => actions.editFields(field.id) }
              : undefined
          }
          onCommit={(value) => onDefault(value === NO_DEFAULT ? null : { kind: 'constant', value })}
        />
      ) : field.kind === 'boolean' ? (
        <PdfSelectField
          label={field.name}
          description={description}
          override={override}
          valueCell={valueCell}
          icon={icon}
          trailing={trailing}
          valueTone={valueTone}
          state={known(constant ? (constant.value === true ? 'yes' : 'no') : NO_DEFAULT)}
          options={[
            { value: NO_DEFAULT, label: noneLabel },
            { value: 'yes', label: 'Yes' },
            { value: 'no', label: 'No' },
          ]}
          onCommit={(value) =>
            onDefault(value === NO_DEFAULT ? null : { kind: 'constant', value: value === 'yes' })
          }
        />
      ) : (
        <PdfTextField
          label={field.name}
          description={description}
          override={override}
          valueCell={valueCell}
          icon={icon}
          trailing={trailing}
          valueTone={valueTone}
          placeholder={
            wanted
              ? 'Required'
              : fieldDefaultText(field, followedConstant, length) ||
                (field.kind === 'choice' ? noneLabel : '')
          }
          state={known(fieldDefaultText(field, constant, length))}
          onCommit={(text) => {
            const tidy = text.trim()
            // A number row may still switch to a formula by a typed `=`, where the field takes one.
            if (tidy.startsWith(FORMULA_MARK)) {
              const block = fieldFormulaBlock(field)
              if (block) return block
              if (tidy === FORMULA_MARK) {
                setMode('formula')
                return null
              }
            }
            const parsed = parseFieldDefaultText(field, text, length)
            if (!parsed.ok) return parsed.error
            if (parsed.value?.kind === 'formula') setMode('formula')
            return onDefault(parsed.value)
          }}
        />
      )}
    </>
  )
})

/**
 * U1 from the family's side: "Fields: Phase, Height", each field ticked when it reaches the family
 * by naming it (or a family above it); ticking edits the field's one list at once.
 */
function FamilyFieldsRow({
  document,
  run,
  folderId,
}: {
  document: PdfDocument
  run: PdfRunCommand
  folderId: string
}) {
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const folders = document.records.takeoffFolders
  const fields = projectFieldsOf(document)
  const rows = useMemo(
    () =>
      fields.map((field) => ({
        field,
        every: !field.usedBy?.length,
        used: usedByReachesFolder(field.usedBy, folders, folderId),
      })),
    [fields, folders, folderId],
  )
  const named = rows.filter((row) => row.used && !row.every).map((row) => row.field.name)
  const summary = named.length ? named.join(', ') : 'Only fields of every family'
  const shown = rows.filter((row) => recordMatches(query, [row.field.name]))
  return (
    <FieldPanelRow
      title="Fields"
      description="The fields this family uses. A field of every family reaches it always; Used by is one list per field, edited here or in the Fields dialog."
      error={error}
    >
      <Popover onOpenChange={(open) => !open && setQuery('')}>
        <PopoverTrigger asChild>
          <Button
            variant="transparent"
            size="sm"
            aria-label={`Fields: ${summary}`}
            data-testid="family-fields"
            className={cn(
              'justify-start gap-2 text-xs font-normal',
              RECORD_PICKER_LOOK_CLASS.field,
            )}
          >
            <span className="min-w-0 flex-1 truncate text-left">{summary}</span>
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-0">
          <Command shouldFilter={false}>
            <CommandInput
              aria-label="Search fields"
              placeholder="Find a field…"
              value={query}
              onValueChange={setQuery}
            />
            <CommandList label="Fields">
              <CommandEmpty>No field matches</CommandEmpty>
              <CommandGroup>
                {shown.map(({ field, used, every }) => (
                  <CommandDetailItem
                    key={field.id}
                    value={field.id}
                    data-family-field={field.id}
                    title={field.name}
                    description={every ? 'Every family' : undefined}
                    trailing={<Checkbox checked={used} className="pointer-events-none" />}
                    onSelect={() =>
                      setError(run(setFieldUsedByFamilyMutation(field.id, folderId, !used)))
                    }
                  />
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </FieldPanelRow>
  )
}

/**
 * F20 on a family: Hide column. The workbook tab shows a column for every field the family uses;
 * the ones ticked here are hidden (`PdfTakeoffFolder.hiddenFields`, written at once by stream J's
 * `setFolderHiddenFieldsMutation`).
 */
function HiddenColumnsRow({
  document,
  run,
  folderId,
  fields,
}: {
  document: PdfDocument
  run: PdfRunCommand
  folderId: string
  fields: readonly PdfField[]
}) {
  const [error, setError] = useState<string | null>(null)
  const hidden =
    document.records.takeoffFolders.find((folder) => folder.id === folderId)?.hiddenFields ?? []
  const names = fields.filter((field) => hidden.includes(field.id)).map((field) => field.name)
  const summary = names.length ? names.join(', ') : 'None'
  const toggle = (fieldId: string) => {
    const next = hidden.includes(fieldId)
      ? hidden.filter((id) => id !== fieldId)
      : [...hidden, fieldId]
    setError(run(setFolderHiddenFieldsMutation(folderId, next)))
  }
  return (
    <FieldPanelRow
      title="Hidden columns"
      description="The fields whose column the workbook tab hides. A new field shows its column."
      error={error}
    >
      <Popover>
        <PopoverTrigger asChild>
          <Button
            variant="transparent"
            size="sm"
            aria-label={`Hidden columns: ${summary}`}
            data-testid="family-hidden-columns"
            className={cn(
              'justify-start gap-2 text-xs font-normal',
              RECORD_PICKER_LOOK_CLASS.field,
            )}
          >
            <span className="min-w-0 flex-1 truncate text-left">{summary}</span>
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72 p-0">
          <Command shouldFilter={false}>
            <CommandList label="Hidden columns">
              <CommandEmpty>No fields</CommandEmpty>
              <CommandGroup>
                {fields.map((field) => (
                  <CommandDetailItem
                    key={field.id}
                    value={field.id}
                    data-hidden-column={field.id}
                    title={`Hide ${field.name}`}
                    trailing={
                      <Checkbox
                        checked={hidden.includes(field.id)}
                        className="pointer-events-none"
                      />
                    }
                    onSelect={() => toggle(field.id)}
                  />
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </FieldPanelRow>
  )
}
