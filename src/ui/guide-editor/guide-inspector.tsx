/**
 * The guide editor's Inspector (Entry properties, Starter/Changed/Company, Allowance formula,
 * Allowance inputs): the selected entry's properties in `InspectorSection`s of `FieldPanelRow`s, an
 * `OverrideDot` on every field the edited layer changed from the layer below (hover: Reset to
 * starter, or to workspace guide), the allowance in the shared `FormulaField` and its inputs in a
 * `DataTable`. Every write is one undo step through the layer's editor (`GuideLayerEditor`: the
 * Estimator's company guide, or a project's changes, PG14); a refusal shows in place. Moved from
 * the Estimator so the project's view of a guide uses the same Inspector.
 */
import { ChevronDown, Link2, X } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import {
  DRAWING_PHASE_LABELS,
  DRAWING_PHASES,
  type DrawingPhase,
  GUIDE_ENTRY_KIND_LABELS,
  GUIDE_ENTRY_KINDS,
  type GuideAppliesWhen,
  type GuideCategoryMatch,
  type GuideCategorySetAppliesTo,
  type GuideEntry,
  type GuideEntryField,
  type GuideEntryKind,
  type GuideEntryPatch,
  type GuideInput,
  type GuideSuggestion,
  type MergedGuide,
  type MergedGuideEntry,
} from '../../guides'
import { Button } from '../components/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '../components/dropdown-menu'
import { toast } from '../components/sonner'
import { Textarea } from '../components/textarea'
import { TreeRow } from '../components/tree-row'
import {
  DataTable,
  DataTableCell,
  type DataTableColumn,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from '../data-table'
import { NumberCell, TextCell } from '../data-table-cells'
import { FieldInputAdapter } from '../field-input-adapter'
import { FieldNote, FieldPanelRow } from '../field-panel'
import { FormulaField, type FormulaToken } from '../formula-field/formula-field'
import { InspectorSection } from '../inspector-section'
import { cn } from '../lib/utils'
import { RecordPicker } from '../record-picker'
import { RichTextView } from '../rich-text-view'
import { markdownToRichText } from '../../model/markdown-rich-text'
import { RowAction, TreeList } from '../tree-lists'
import { ALLOWANCE_SYNTAX, entrySourceLabel, type GuideLayerEditor } from './layer-editor'

/** A text field that commits on Enter or blur; the refusal shows under it. */
export function CommitField({
  label,
  value,
  onCommit,
  disabled,
  placeholder,
}: {
  label: string
  value: string
  onCommit(value: string): string | null
  disabled?: boolean
  placeholder?: string
}) {
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setDraft(value)
    setError(null)
  }, [value])
  const commit = () => {
    if (draft === value) return
    const refusal = onCommit(draft)
    setError(refusal)
    if (refusal) setDraft(value)
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <FieldInputAdapter
        aria-label={label}
        value={draft}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
          if (event.key === 'Escape') setDraft(value)
        }}
      />
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}

/** A multi-line text that commits when it loses the focus. */
function CommitArea({
  label,
  value,
  onCommit,
  disabled,
}: {
  label: string
  value: string
  onCommit(value: string): string | null
  disabled?: boolean
}) {
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setDraft(value)
    setError(null)
  }, [value])
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 py-1">
      <Textarea
        aria-label={label}
        value={draft}
        disabled={disabled}
        rows={3}
        className="min-h-16 text-xs"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft === value) return
          const refusal = onCommit(draft)
          setError(refusal)
          if (refusal) setDraft(value)
        }}
      />
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </div>
  )
}

/** Comma-separated words as a list (empty items dropped). */
export const listOf = (text: string): string[] =>
  text
    .split(',')
    .map((word) => word.trim())
    .filter(Boolean)

/** Category matches as text: `Edge type = Glazing system, Exterior other; Level`. */
export const categoriesText = (categories: readonly GuideCategoryMatch[] | undefined): string =>
  (categories ?? [])
    .map((match) =>
      match.values?.length ? `${match.set} = ${match.values.join(', ')}` : match.set,
    )
    .join('; ')

/** The text of `categoriesText` read back. */
export function parseCategories(text: string): GuideCategoryMatch[] {
  return text
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [set, values] = part.split('=', 2)
      const list = values === undefined ? [] : listOf(values)
      return { set: set!.trim(), ...(list.length && { values: list }) }
    })
    .filter((match) => match.set)
}

/** `appliesWhen` with `key` set to `value` (an empty list removes it; nothing left: undefined). */
function appliesWith<K extends keyof GuideAppliesWhen>(
  appliesWhen: GuideAppliesWhen | undefined,
  key: K,
  value: GuideAppliesWhen[K],
): GuideAppliesWhen | undefined {
  const next: GuideAppliesWhen = { ...appliesWhen }
  if (!value || (Array.isArray(value) && !value.length)) delete next[key]
  else next[key] = value
  return Object.keys(next).length ? next : undefined
}

/** The phases an entry applies at, as a select of checkable phases (UI8: more than four). */
function PhasesPicker({
  value,
  disabled,
  onChange,
}: {
  value: readonly DrawingPhase[]
  disabled?: boolean
  onChange(value: DrawingPhase[]): void
}) {
  const text = value.length
    ? DRAWING_PHASES.filter((phase) => value.includes(phase))
        .map((phase) => DRAWING_PHASE_LABELS[phase])
        .join(', ')
    : 'Every phase'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <Button
          variant="ghost"
          size="xs"
          aria-label="Phases"
          className="h-7 min-w-0 flex-1 justify-between px-1.5 font-normal"
        >
          <span className="truncate">{text}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {DRAWING_PHASES.map((phase) => (
          <DropdownMenuCheckboxItem
            key={phase}
            checked={value.includes(phase)}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) =>
              onChange(
                DRAWING_PHASES.filter((other) =>
                  other === phase ? checked : value.includes(other),
                ),
              )
            }
          >
            {DRAWING_PHASE_LABELS[phase]}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const INPUT_COLUMNS: readonly DataTableColumn[] = [
  { key: 'name', heading: 'Name', width: 112, minWidth: 72 },
  { key: 'value', heading: 'Value', width: 64, minWidth: 48 },
  { key: 'unit', heading: 'Unit', width: 56, minWidth: 40 },
]

/**
 * The allowance's named inputs (Visibility/Graphics look): Name as the sticky label (a rename
 * rewrites the formula, UI11), Value, Unit and Note.
 */
function InputsTable({
  entryId,
  inputs,
  disabled,
  editor,
}: {
  entryId: string
  inputs: readonly GuideInput[]
  disabled: boolean
  editor: GuideLayerEditor
}) {
  const write = (next: GuideInput[], label: string) => editor.edit(entryId, { inputs: next }, label)
  const patch = (index: number, change: Partial<GuideInput>) => {
    const next = inputs.map((input, at) => {
      if (at !== index) return input
      const merged = { ...input, ...change } as GuideInput & Record<string, unknown>
      for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key]
      return merged as GuideInput
    })
    return next
  }
  return (
    <DataTable
      label="Allowance inputs"
      columns={INPUT_COLUMNS}
      last={{ heading: 'Note', minWidth: 80 }}
      storageKey="auxx:estimator:guide-inputs:column-widths"
    >
      <tbody>
        {inputs.map((input, index) => (
          <DataTableRow key={input.name}>
            <DataTableRowLabel>
              <TextCell
                label={`Name of input ${input.name}`}
                value={input.name}
                disabled={disabled}
                onCommit={(text) =>
                  editor.renameInput(entryId, input.name, text.trim(), `Rename ${input.name}`)
                }
              />
            </DataTableRowLabel>
            <DataTableCell>
              <NumberCell
                label={`Value of ${input.name}`}
                value={input.value}
                placeholder="–"
                disabled={disabled}
                onValueChange={(value) =>
                  write(patch(index, { value }), `Edit ${input.name}`) ?? undefined
                }
              />
            </DataTableCell>
            <DataTableCell>
              <TextCell
                label={`Unit of ${input.name}`}
                value={input.unit ?? ''}
                disabled={disabled}
                onCommit={(text) =>
                  write(patch(index, { unit: text.trim() || undefined }), `Edit ${input.name}`)
                }
              />
            </DataTableCell>
            <DataTableLastCell>
              <TextCell
                label={`Note of ${input.name}`}
                value={input.note ?? ''}
                disabled={disabled}
                onCommit={(text) =>
                  write(patch(index, { note: text || undefined }), `Edit ${input.name}`)
                }
              />
            </DataTableLastCell>
          </DataTableRow>
        ))}
      </tbody>
    </DataTable>
  )
}

/**
 * The allowance formula's field setup: the `takeoff` dialect (`length`, `area`, `volume`, `count`
 * with category filters), the inputs as variables, the conditions the entry names (its allowance's
 * condition and its Applies to conditions) as `condition` tokens and the category sets it declares
 * as `category` tokens. The guide knows no takeoff, so nothing is evaluated here: the checklist
 * item's Inspector in the PDF app previews the result on the open takeoff.
 */
export function allowanceFormulaSetup(entry: GuideEntry): {
  tokens: FormulaToken[]
  functions: 'takeoff'
} {
  const conditions = [
    ...new Set(
      [entry.allowance?.condition, ...(entry.appliesWhen?.conditions ?? [])].filter(
        (name): name is string => !!name,
      ),
    ),
  ]
  return {
    tokens: [
      ...conditions.map((name) => ({
        kind: 'condition' as const,
        id: `condition:${name}`,
        name,
        group: 'Conditions',
      })),
      ...(entry.categorySets ?? []).map((set) => ({
        kind: 'category' as const,
        id: `category:${set.name}`,
        // By the name a filter writes (`EdgeType` for "Edge type"); the evaluator compares loosely.
        name: set.name.replace(/\s+/g, ''),
        group: 'Category sets',
        description: set.values.join(', '),
        aliases: [set.name],
      })),
      ...(entry.inputs ?? []).map((input) => ({
        kind: 'variable' as const,
        id: input.name,
        name: input.name,
        group: 'Inputs',
        ...(input.unit && { unit: input.unit }),
        ...(input.value !== undefined && { sample: String(input.value) }),
      })),
    ],
    functions: 'takeoff',
  }
}

export function GuideEntryInspector({
  guide,
  merged,
  editor,
  onSelect,
}: {
  guide: MergedGuide
  merged: MergedGuideEntry
  editor: GuideLayerEditor
  onSelect(id: string): void
}) {
  const { entry } = merged
  const { readOnly } = editor
  const disabled = !!readOnly
  /** Whether the edited layer added the entry (its kind changes; it follows nothing below). */
  const own = editor.owns(entry.id)
  const edit = (patch: GuideEntryPatch, label: string) => editor.edit(entry.id, patch, label)
  /** The override dot of a field: only on entries of a lower layer (own entries follow nothing). */
  const override = (field: GuideEntryField, label: string) =>
    own
      ? undefined
      : {
          active: merged.fieldSources[field] === editor.layer,
          label,
          from: editor.from,
          disabled,
          onReset: () => {
            editor.reset(entry.id, [field], `Reset ${label.toLowerCase()} to ${editor.from}`)
          },
        }
  const applies = entry.appliesWhen
  const linked = (entry.links?.entries ?? []).map(
    (id) => guide.entries.find((other) => other.entry.id === id) ?? null,
  )
  const linkOptions = GUIDE_ENTRY_KINDS.map((kind) => ({
    id: kind,
    heading: GUIDE_ENTRY_KIND_LABELS[kind].many,
    options: guide.entries
      .filter(
        (other) =>
          other.entry.kind === kind &&
          other.entry.id !== entry.id &&
          !entry.links?.entries?.includes(other.entry.id),
      )
      .map((other) => ({
        value: other.entry.id,
        title: other.entry.title,
        secondary: other.entry.id,
        keywords: [other.entry.summary],
      })),
  })).filter((group) => group.options.length)
  const setLinks = (entries: string[], label: string) =>
    edit(
      {
        links: (() => {
          const links = { ...entry.links }
          if (entries.length) links.entries = entries
          else delete links.entries
          return links
        })(),
      },
      label,
    )
  const formula = allowanceFormulaSetup(entry)
  return (
    <div data-testid="guide-inspector">
      {readOnly && (
        <p className="border-b px-3 py-2 text-xs text-muted-foreground" role="note">
          {readOnly}
        </p>
      )}
      <InspectorSection title="Entry">
        <FieldPanelRow title="Id">
          <output className="px-1.5 text-xs tabular-nums">{entry.id}</output>
        </FieldPanelRow>
        <FieldPanelRow title="Kind">
          <FieldInputAdapter
            kind="select"
            aria-label="Kind"
            value={entry.kind}
            disabled={disabled || !own}
            onValueChange={(value) => {
              const refusal = editor.setKind(entry.id, value as GuideEntryKind, 'Change kind')
              if (refusal) toast.error(refusal)
            }}
          >
            {GUIDE_ENTRY_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {GUIDE_ENTRY_KIND_LABELS[kind].one}
              </option>
            ))}
          </FieldInputAdapter>
        </FieldPanelRow>
        {!own && <FieldNote>An entry of the {editor.from} keeps its kind.</FieldNote>}
        <FieldPanelRow title="Source">
          <output className="px-1.5 text-xs">
            {entrySourceLabel(merged, editor.layer)}
            {merged.off ? ' · switched off' : ''}
          </output>
        </FieldPanelRow>
        <FieldPanelRow title="Summary" override={override('summary', 'Summary')}>
          <CommitField
            label="Summary"
            value={entry.summary}
            disabled={disabled}
            placeholder="One line the agent sees in the index"
            onCommit={(summary) => edit({ summary }, 'Edit summary')}
          />
        </FieldPanelRow>
      </InspectorSection>
      <InspectorSection title="Applies to">
        <FieldPanelRow title="Phases" override={override('appliesWhen', 'Applies to')}>
          <PhasesPicker
            value={applies?.phases ?? []}
            disabled={disabled}
            onChange={(phases) =>
              edit({ appliesWhen: appliesWith(applies, 'phases', phases) ?? {} }, 'Edit phases')
            }
          />
        </FieldPanelRow>
        <FieldPanelRow title="Elements">
          <CommitField
            label="Elements"
            value={(applies?.elements ?? []).join(', ')}
            disabled={disabled}
            placeholder="slab edge, depression"
            onCommit={(text) =>
              edit(
                { appliesWhen: appliesWith(applies, 'elements', listOf(text)) ?? {} },
                'Edit elements',
              )
            }
          />
        </FieldPanelRow>
        <FieldPanelRow title="Conditions">
          <CommitField
            label="Conditions"
            value={(applies?.conditions ?? []).join(', ')}
            disabled={disabled}
            placeholder="Slab edge"
            onCommit={(text) =>
              edit(
                { appliesWhen: appliesWith(applies, 'conditions', listOf(text)) ?? {} },
                'Edit conditions',
              )
            }
          />
        </FieldPanelRow>
        <FieldPanelRow title="Categories">
          <CommitField
            label="Categories"
            value={categoriesText(applies?.categories)}
            disabled={disabled}
            placeholder="Edge type = Glazing system; Level"
            onCommit={(text) =>
              edit(
                {
                  appliesWhen: appliesWith(applies, 'categories', parseCategories(text)) ?? {},
                },
                'Edit categories',
              )
            }
          />
        </FieldPanelRow>
        <FieldNote>
          Empty lists do not restrict: an entry without phases applies at every phase.
        </FieldNote>
      </InspectorSection>
      <InspectorSection title="Links" fieldPanel={false} initialOpen={!!entry.links}>
        <TreeList
          label="Linked entries"
          items={linked}
          getKey={(item, index) => item?.entry.id ?? `missing-${index}`}
          renderRow={(item, index) => {
            const id = entry.links!.entries![index]!
            return (
              <TreeRow
                compact
                icon={<Link2 />}
                label={item?.entry.title ?? `${id} (not in this guide)`}
                secondary={id}
                onRowClick={() => item && onSelect(id)}
                actions={
                  <RowAction
                    label={`Unlink ${item?.entry.title ?? id}`}
                    disabled={disabled}
                    onClick={() =>
                      setLinks(
                        (entry.links?.entries ?? []).filter((other) => other !== id),
                        'Unlink entry',
                      )
                    }
                  >
                    <X />
                  </RowAction>
                }
              />
            )
          }}
        />
        <div className="px-3 py-1.5">
          <RecordPicker
            aria-label="Link an entry"
            placeholder="Link an entry…"
            groups={linkOptions}
            value=""
            disabled={disabled || !linkOptions.length}
            onValueChange={(id) => setLinks([...(entry.links?.entries ?? []), id], 'Link entry')}
          />
        </div>
        {(entry.links?.assemblies?.length ?? 0) > 0 && (
          <TreeList
            label="Linked assemblies"
            items={entry.links!.assemblies!}
            getKey={(link) => `${link.costBookId ?? ''}:${link.assemblyCode}`}
            renderRow={(link) => <TreeRow compact label={link.assemblyCode} secondary="Assembly" />}
          />
        )}
      </InspectorSection>
      {entry.kind === 'assumption' && (
        <>
          <InspectorSection title="Allowance">
            <FieldPanelRow title="Formula" override={override('allowance', 'Allowance')}>
              <FormulaField
                aria-label="Allowance formula"
                value={entry.allowance?.formula ?? ''}
                syntax={ALLOWANCE_SYNTAX}
                tokens={formula.tokens}
                functions={formula.functions}
                disabled={disabled}
                multiline
                placeholder='length("Slab edge") * embedsPerLF'
                onCreateName={(name) =>
                  edit({ inputs: [...(entry.inputs ?? []), { name }] }, `Add input ${name}`)
                }
                onCommit={(text) => {
                  const formula = String(text).trim()
                  if (!formula)
                    return edit(entry.allowance ? { allowance: undefined } : {}, 'Remove allowance')
                  return edit(
                    { allowance: { ...entry.allowance, formula } },
                    'Edit allowance formula',
                  )
                }}
              />
            </FieldPanelRow>
            <FieldPanelRow title="Unit">
              <CommitField
                label="Allowance unit"
                value={entry.allowance?.unit ?? ''}
                disabled={disabled || !entry.allowance}
                placeholder="ea"
                onCommit={(unit) =>
                  edit(
                    {
                      allowance: {
                        ...entry.allowance!,
                        ...(unit.trim() ? { unit: unit.trim() } : { unit: undefined }),
                      },
                    },
                    'Edit allowance unit',
                  )
                }
              />
            </FieldPanelRow>
            <FieldPanelRow title="Condition">
              <CommitField
                label="Allowance condition"
                value={entry.allowance?.condition ?? ''}
                disabled={disabled || !entry.allowance}
                placeholder="Chosen when resolved"
                onCommit={(condition) =>
                  edit(
                    {
                      allowance: {
                        ...entry.allowance!,
                        ...(condition.trim()
                          ? { condition: condition.trim() }
                          : { condition: undefined }),
                      },
                    },
                    'Edit allowance condition',
                  )
                }
              />
            </FieldPanelRow>
          </InspectorSection>
          <InspectorSection
            title="Inputs"
            fieldPanel={false}
            secondary={
              override('inputs', 'Inputs')?.active ? `Changed from ${editor.from}` : undefined
            }
          >
            {entry.inputs?.length ? (
              <InputsTable
                entryId={entry.id}
                inputs={entry.inputs}
                disabled={disabled}
                editor={editor}
              />
            ) : (
              <p className="px-3 py-1 text-xs text-muted-foreground">
                No inputs. Type a new name in the formula and create it from the picker.
              </p>
            )}
          </InspectorSection>
          <InspectorSection title="Qualification">
            <FieldPanelRow title="Text" override={override('qualification', 'Qualification')}>
              <CommitArea
                label="Qualification text"
                value={entry.qualification?.text ?? ''}
                disabled={disabled}
                onCommit={(text) =>
                  edit(
                    {
                      qualification: { ...entry.qualification, text },
                    },
                    'Edit qualification',
                  )
                }
              />
            </FieldPanelRow>
            {entry.qualification?.variants?.map((variant, index) => (
              <FieldPanelRow
                key={index}
                title={
                  variant.when.setLacks?.length
                    ? `Without ${variant.when.setLacks.join(', ')}`
                    : `With ${variant.when.setHas?.join(', ') ?? ''}`
                }
              >
                <output className="px-1.5 text-xs">{variant.text}</output>
              </FieldPanelRow>
            ))}
          </InspectorSection>
          {(entry.categorySets?.length ?? 0) > 0 && (
            <InspectorSection title="Category sets" fieldPanel={false} initialOpen={false}>
              <TreeList
                label="Category sets"
                items={entry.categorySets!}
                getKey={(set) => set.name}
                renderRow={(set) => (
                  <TreeRow
                    compact
                    label={set.name}
                    secondary={set.values.join(', ')}
                    // What the set's values are given to in the takeoff (absent: objects).
                    description={[
                      `Applies to ${APPLIES_TO_WORDS[set.appliesTo ?? 'objects']}`,
                      set.note,
                    ]
                      .filter(Boolean)
                      .join('. ')}
                  />
                )}
              />
            </InspectorSection>
          )}
        </>
      )}
    </div>
  )
}

/** A declared category set's Applies to, in words (the PDF Categories dialog's). */
const APPLIES_TO_WORDS: Readonly<Record<GuideCategorySetAppliesTo, string>> = {
  objects: 'objects',
  edges: 'edges',
  both: 'objects and edges',
}

/** The selected suggestion in the Inspector: what it changes, why, and the proposed text. */
export function GuideSuggestionInspector({
  suggestion,
  guide,
}: {
  suggestion: GuideSuggestion
  guide: MergedGuide
}) {
  const target = suggestion.entryId
    ? guide.entries.find((merged) => merged.entry.id === suggestion.entryId)
    : undefined
  const proposed: Partial<GuideEntry> = suggestion.entry ?? suggestion.fields ?? {}
  return (
    <div data-testid="guide-suggestion-inspector">
      <InspectorSection title="Suggestion">
        <FieldPanelRow title="Change">
          <output className="px-1.5 text-xs">
            {suggestion.change === 'add'
              ? 'New entry'
              : suggestion.change === 'edit'
                ? `Change ${target?.entry.title ?? suggestion.entryId}`
                : `Switch off ${target?.entry.title ?? suggestion.entryId}`}
          </output>
        </FieldPanelRow>
        <FieldPanelRow title="Reason">
          <output className="px-1.5 text-xs">{suggestion.reason}</output>
        </FieldPanelRow>
        <FieldPanelRow title="From">
          <output className="px-1.5 text-xs">
            {suggestion.by ?? 'Agent'} · {new Date(suggestion.at).toLocaleString()}
          </output>
        </FieldPanelRow>
        {suggestion.example && (
          <FieldPanelRow title="Example">
            <output className="px-1.5 text-xs">
              {suggestion.example.markupIds?.length ?? 0} markups on a page
            </output>
          </FieldPanelRow>
        )}
      </InspectorSection>
      {suggestion.change !== 'off' && (
        <InspectorSection title="Proposed text" fieldPanel={false}>
          <div className="flex flex-col gap-2 px-3 pb-2 text-xs">
            {proposed.title !== undefined && <ProposedField label="Title" value={proposed.title} />}
            {proposed.summary !== undefined && (
              <ProposedField label="Summary" value={proposed.summary} />
            )}
            {proposed.body !== undefined && (
              <ProposedField
                label="Body"
                value={
                  <RichTextView value={markdownToRichText(proposed.body)} className="text-xs" />
                }
              />
            )}
            {Object.keys(proposed).some(
              (key) => !['title', 'summary', 'body', 'id', 'kind'].includes(key),
            ) && (
              <p className="text-muted-foreground">
                Also changes:{' '}
                {Object.keys(proposed)
                  .filter((key) => !['title', 'summary', 'body', 'id', 'kind'].includes(key))
                  .join(', ')}
              </p>
            )}
          </div>
        </InspectorSection>
      )}
    </div>
  )
}

function ProposedField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-primary-600">{label}</span>
      <div className={cn('rounded-md border px-2 py-1.5')}>{value}</div>
    </div>
  )
}
