/**
 * Apply template…: File › Apply template… and the Takeoff panel's New from template ▸ (only
 * Conditions ticked). Choose the template, tick its sections (all it holds by default), then one
 * clash list for every section with Keep existing, Replace or Rename per row and a "for all"
 * choice; Keep existing is the default. Apply is one undo step of the PDF; the Tool Chest sets go
 * to this browser's chest and are not undone with it.
 */
import { useMemo, useState } from 'react'
import { Checkbox } from '../../ui/components/checkbox'
import { Section } from '../../ui/components/section'
import { TreeRow } from '../../ui/components/tree-row'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../ui/components/select'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { FieldPanel, FieldPanelRow } from '../../ui/field-panel'
import { useCheckRange } from '../../ui/row-selection'
import type { PdfRunCommand } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import { fileSheetQuery } from '../store/file-query'
import { coverageText } from '../store/coverage-text'
import type { SheetQuery, SheetStoreCapabilities } from '../store/types'
import { type ToolChestStore, useToolChest } from '../tool-chest/store'
import {
  applyTemplateMutation,
  conditionObjectsOf,
  applyTemplateToolSets,
  clashReplaceNote,
  TEMPLATE_CLASH_ALL_LABELS,
  TEMPLATE_CLASH_CHOICE_LABELS,
  type TemplateApplyResult,
  type TemplateClashChoice,
  templateApplySummary,
  templateClashes,
  templateSectionsFor,
  templateSectionsPresent,
} from './apply'
import {
  type PdfTemplateSections,
  TEMPLATE_SECTION_LABELS,
  type TemplateSectionName,
} from './model'
import { type PdfTemplateStore, usePdfTemplates } from './store'

/** What opens the dialog: a template chosen and the sections ticked (absent: all it holds). */
export interface ApplyTemplateRequest {
  templateId?: string
  sections?: readonly TemplateSectionName[]
}

export interface ApplyTemplateDialogProps {
  request: ApplyTemplateRequest | null
  onClose: () => void
  /** The active tab's document. */
  document: PdfDocument | null
  /**
   * What the active tab's store can do: sections it cannot take are left out with its reason.
   * Absent or null: every section.
   */
  capabilities?: SheetStoreCapabilities | null
  /**
   * The active tab's whole-set query: a condition's restyle count is every sheet's, with the
   * partial note while it covers some only. Absent or null: the document's own (a single PDF).
   */
  query?: SheetQuery | null
  run: PdfRunCommand
  templates: PdfTemplateStore
  toolChest: ToolChestStore
  /** The message after the apply (a toast). */
  onDone: (message: string) => void
}

export function ApplyTemplateDialog(props: ApplyTemplateDialogProps) {
  if (!props.request || !props.document) return null
  return (
    <ApplyTemplateContents
      key={props.request.templateId ?? ''}
      {...props}
      request={props.request}
      document={props.document}
    />
  )
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** A section's line in the list of ticks ("Conditions — 14 in 3 families"). */
export function templateSectionCount(
  sections: PdfTemplateSections,
  name: TemplateSectionName,
): string {
  switch (name) {
    case 'conditions': {
      const section = sections.conditions!
      return `${plural(section.conditions.length, 'condition', 'conditions')} in ${plural(section.folders.length, 'family', 'families')}`
    }
    case 'zoneSets':
      // Converted to `fields` by the template step (version 15): a template read holds none.
      return ''
    case 'fields':
      return plural(sections.fields!.length, 'field', 'fields')
    case 'takeoffSummary':
      return `the setup and ${plural(sections.takeoffSummary!.views.length, 'view', 'views')}`
    case 'layers':
      return plural(sections.layers!.length, 'layer', 'layers')
    case 'statuses':
      return plural(sections.statuses!.length, 'status', 'statuses')
    case 'markupTypes':
      return plural(sections.markupTypes!.length, 'markup type', 'markup types')
    case 'markupsList':
      return `the layout and ${plural(sections.markupsList!.customColumns.length, 'custom column', 'custom columns')}`
    case 'headerFooters':
      return plural(sections.headerFooters!.length, 'setup', 'setups')
    case 'scales':
      return plural(sections.scales!.length, 'scale', 'scales')
    case 'toolSets':
      return plural(sections.toolSets!.length, 'set', 'sets')
  }
}

const FOR_ALL = 'for-all'
/** A `Section`'s `className` as the last of the dialog: no rule above the footer's. */
const LAST_SECTION = '[&>[data-slot=section]]:border-b-0'

function ApplyTemplateContents({
  request,
  onClose,
  document,
  capabilities,
  query,
  run,
  templates,
  toolChest,
  onDone,
}: ApplyTemplateDialogProps & { request: ApplyTemplateRequest; document: PdfDocument }) {
  const list = usePdfTemplates(templates)
  const chest = useToolChest(toolChest)
  // The chosen template; until one is chosen, the request's, the default or the first.
  const [chosen, setTemplateId] = useState<string | null>(request.templateId ?? null)
  // The library's templates, then the built-in starters.
  const offered = [...list.templates, ...list.starters]
  const templateId = chosen ?? list.defaultId ?? offered[0]?.documentId ?? ''
  const template = offered.find((t) => t.documentId === templateId) ?? null
  // The sections the store can take; the others are named with its reason below the list.
  const { taken: present, left } = useMemo(
    () =>
      templateSectionsFor(template ? templateSectionsPresent(template.sections) : [], capabilities),
    [template, capabilities],
  )
  const [ticked, setTicked] = useState<ReadonlySet<TemplateSectionName> | null>(
    request.sections ? new Set(request.sections) : null,
  )
  const names = present.filter((name) => (ticked ? ticked.has(name) : true))
  // The store's query counts every sheet's objects; a document alone, its own.
  const counted = useMemo(() => query ?? fileSheetQuery(document), [query, document])
  const clashes = useMemo(
    () =>
      template
        ? templateClashes(document, conditionObjectsOf(counted), template.sections, names, chest)
        : [],
    // `names` is derived from `present` and `ticked`.
    [document, counted, template, chest, names.join(',')],
  )
  const partial = coverageText(counted.coverage)
  const [choices, setChoices] = useState<ReadonlyMap<string, TemplateClashChoice>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const choiceOf = (key: string): TemplateClashChoice => choices.get(key) ?? 'skip'
  const setChoice = (key: string, choice: TemplateClashChoice) =>
    setChoices(new Map(choices).set(key, choice))
  const setAll = (choice: TemplateClashChoice) => {
    const next = new Map(choices)
    // A row that does not offer the choice keeps its own.
    for (const clash of clashes) if (clash.choices.includes(choice)) next.set(clash.key, choice)
    setChoices(next)
  }
  const allChoices = (['skip', 'replace', 'rename'] as const).filter((choice) =>
    clashes.some((clash) => clash.choices.includes(choice)),
  )
  const uniform = clashes.length
    ? clashes.every((clash) => choiceOf(clash.key) === choiceOf(clashes[0].key))
      ? choiceOf(clashes[0].key)
      : FOR_ALL
    : 'skip'

  const checkRange = useCheckRange(present)
  const toggle = (sections: readonly string[], on: boolean) => {
    const next = new Set(ticked ?? present)
    for (const name of sections as TemplateSectionName[]) {
      if (on) next.add(name)
      else next.delete(name)
    }
    setTicked(next)
  }

  const toggleAll = (on: boolean) => setTicked(new Set(on ? present : []))

  const submit = () => {
    if (!template) return
    const pdfNames = names.filter((name) => name !== 'toolSets')
    let result: TemplateApplyResult | null = null
    if (pdfNames.length) {
      const refusal = run(
        applyTemplateMutation(template.sections, {
          sections: pdfNames,
          choices,
          onResult: (done) => (result = done),
        }),
      )
      if (refusal) {
        setError(refusal)
        return
      }
    }
    let toolSets: ReturnType<typeof applyTemplateToolSets> | null = null
    if (names.includes('toolSets') && template.sections.toolSets) {
      toolSets = applyTemplateToolSets(toolChest.get(), template.sections.toolSets, choices)
      toolChest.set(toolSets.chest)
    }
    const counts: TemplateApplyResult = result ?? {
      added: 0,
      replaced: 0,
      renamed: 0,
      skipped: toolSets?.skipped ?? 0,
      restyled: 0,
      dropped: 0,
    }
    onDone(templateApplySummary(template.name, counts, toolSets))
    onClose()
  }

  return (
    <PdfDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Apply template"
      description="Copy the setup a template holds into this PDF. Nothing of the PDF is deleted."
      size="sm"
    >
      <PdfDialogBody className="gap-0 p-0">
        <Section
          title="Template"
          collapsible={false}
          className={template ? undefined : LAST_SECTION}
        >
          <FieldPanel orientation="horizontal" defaultLabelWidth={90} className="px-1.5 py-0.5">
            <FieldPanelRow title="Template">
              <FieldInputAdapter
                kind="select"
                aria-label="Template"
                value={templateId}
                disabled={!offered.length}
                onValueChange={(id) => {
                  setTemplateId(id)
                  setTicked(null)
                  setChoices(new Map())
                  setError(null)
                }}
              >
                {list.templates.map((t) => (
                  <option key={t.documentId} value={t.documentId}>
                    {t.name}
                    {t.documentId === list.defaultId ? ' (default for new PDFs)' : ''}
                  </option>
                ))}
                {list.starters.map((t) => (
                  <option key={t.documentId} value={t.documentId}>
                    {`${t.name} (starter)`}
                  </option>
                ))}
              </FieldInputAdapter>
            </FieldPanelRow>
          </FieldPanel>
          {!offered.length && list.loaded && (
            <p className="panel-empty">There are no templates in the library.</p>
          )}
          {template?.description && <p className="muted mt-2 text-xs">{template.description}</p>}
        </Section>
        {template && (
          <Section
            title="Sections"
            icon={
              <Checkbox
                className="ml-2 block"
                aria-label="Include every section"
                disabled={!present.length}
                checked={
                  names.length === 0
                    ? false
                    : names.length === present.length
                      ? true
                      : 'indeterminate'
                }
                onCheckedChange={(value) => toggleAll(value === true)}
              />
            }
            secondary={`${names.length} of ${present.length}`}
            collapsible={false}
            className={clashes.length ? undefined : LAST_SECTION}
          >
            <div role="list" aria-label="Sections">
              {present.map((name) => (
                <TreeRow
                  key={name}
                  compact
                  title={TEMPLATE_SECTION_LABELS[name]}
                  secondary={templateSectionCount(template.sections, name)}
                  secondaryPlacement="title"
                  rowProps={{ 'data-template-section': name }}
                  selectable
                  selecting
                  selected={names.includes(name)}
                  active={false}
                  selectionLabel={TEMPLATE_SECTION_LABELS[name]}
                  toggleSelectionOnRowClick
                  onSelectChange={(on, modifiers) =>
                    toggle(checkRange.rows(name, on, modifiers), on)
                  }
                >
                  {name === 'toolSets' &&
                    template.sections.toolSets?.map((set) => (
                      <TreeRow key={set.id} compact depth={1} title={set.name} active={false} />
                    ))}
                </TreeRow>
              ))}
            </div>
            <p className="muted mt-2 text-xs">
              What this PDF already has stays; only what it lacks is added.
            </p>
            {left.map(({ section, reason }) => (
              <p key={section} className="muted mt-2 text-xs" data-template-section-left={section}>
                {reason}
              </p>
            ))}
            {names.includes('toolSets') && (
              <p className="muted mt-2 text-xs">
                Tool Chest sets go to this browser’s Tool Chest; Undo does not take them back.
              </p>
            )}
          </Section>
        )}
        {clashes.length > 0 && (
          <Section
            title="Already in this PDF"
            secondary={plural(clashes.length, 'item', 'items')}
            collapsible={false}
            className={LAST_SECTION}
            actions={
              <Select
                value={uniform}
                onValueChange={(value) => value !== FOR_ALL && setAll(value as TemplateClashChoice)}
              >
                <SelectTrigger size="sm" aria-label="For all" className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {uniform === FOR_ALL && <SelectItem value={FOR_ALL}>Mixed</SelectItem>}
                  {allChoices.map((choice) => (
                    <SelectItem key={choice} value={choice}>
                      {TEMPLATE_CLASH_ALL_LABELS[choice]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          >
            {partial && (
              <p className="muted pb-1 text-xs" data-partial-totals="">
                {partial}
              </p>
            )}
            <ul className="flex flex-col gap-1" aria-label="Clashes">
              {clashes.map((clash) => {
                const note = choiceOf(clash.key) === 'replace' ? clashReplaceNote(clash) : null
                return (
                  <li
                    key={clash.key}
                    className="flex items-center gap-2 text-sm"
                    data-clash-row={clash.name}
                  >
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">
                        <span className="muted">{clash.what}</span> {clash.name}
                      </span>
                      <span className="muted text-xs">
                        {clash.by === 'setup'
                          ? 'Differs from this PDF’s'
                          : clash.by === 'id'
                            ? 'Already in this PDF'
                            : 'Name already used'}
                        {clash.objects ? ` · ${plural(clash.objects, 'object', 'objects')}` : ''}
                        {note ? ` · ${note}` : ''}
                      </span>
                    </div>
                    <Select
                      value={choiceOf(clash.key)}
                      onValueChange={(value) => setChoice(clash.key, value as TemplateClashChoice)}
                    >
                      <SelectTrigger
                        size="sm"
                        aria-label={`${clash.what} ${clash.name}`}
                        className="w-32"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {clash.choices.map((choice) => (
                          <SelectItem key={choice} value={choice}>
                            {TEMPLATE_CLASH_CHOICE_LABELS[choice]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </li>
                )
              })}
            </ul>
          </Section>
        )}
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={onClose}
        submitLabel="Apply"
        submitDisabled={!template || !names.length}
        onSubmit={submit}
      />
    </PdfDialog>
  )
}
