/**
 * Save as template… and Update template…: what the dialog shows for each section of the PDF (a
 * count), which sections it ticks first, the sections it saves and the confirmation of an update.
 * The dialog (`save-template-dialog.tsx`) renders these; the template store writes them.
 *
 * Two templates may share a name: saving never replaces a template by its name (the `TO-4` rule
 * is retired); Update template… names the template it replaces sections of.
 */
import type { PdfDocument } from '../model/document'
import { conditionSetOf } from '../model/takeoff-set'
import type { PdfToolSet } from '../tool-chest/model'
import {
  type PdfTemplateDocument,
  TEMPLATE_SECTION_LABELS,
  TEMPLATE_SECTIONS,
  type TemplateSectionName,
  type TemplateSectionsTaken,
  templateSectionsFromPdf,
} from './model'

type TemplateSource = Pick<PdfDocument, 'records' | 'layers' | 'markupStatuses'>

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

/** The folder a Save folder as template… request saves (absent: the whole list). */
export interface TemplateSaveScope {
  folderId?: string | null
}

/** One section's line in the dialog: how much the PDF has of it. */
export interface TemplateSectionSummary {
  name: TemplateSectionName
  label: string
  /** How many items the section would hold (0: nothing to save). */
  count: number
  /** "14 conditions in 3 families". */
  detail: string
}

/**
 * The count of each section in `document` (and the browser's `toolSets`); with `folderId` the
 * Conditions line counts that folder only, Default conditions included (T4).
 */
export function templateSectionSummaries(
  document: TemplateSource,
  toolSets: readonly PdfToolSet[],
  scope: TemplateSaveScope = {},
): TemplateSectionSummary[] {
  const records = document.records
  const set = conditionSetOf(records, scope.folderId ?? null, { defaults: true })
  const counts: Record<TemplateSectionName, [number, string]> = {
    conditions: [
      set.conditions.length + set.folders.length,
      `${plural(set.conditions.length, 'condition')} in ${plural(set.folders.length, 'family', 'families')}`,
    ],
    // Converted to `fields` by the template step (version 15): never saved, never offered.
    zoneSets: [0, ''],
    // The Fields.
    fields: [
      records.fields?.length ?? 0,
      `${plural(records.fields?.length ?? 0, 'field')}, without zones or values`,
    ],
    takeoffSummary: [
      1 + records.takeoffViews.length,
      `The Summary setup and ${plural(records.takeoffViews.length, 'view')}`,
    ],
    layers: [document.layers.length, plural(document.layers.length, 'layer')],
    statuses: [
      document.markupStatuses.length,
      plural(document.markupStatuses.length, 'status', 'statuses'),
    ],
    markupTypes: [
      records.markupTypes?.length ?? 0,
      plural(records.markupTypes?.length ?? 0, 'markup type'),
    ],
    markupsList: [
      1 + records.markupsList.customColumns.length,
      `Columns, sort and filters; ${plural(records.markupsList.customColumns.length, 'custom column')}`,
    ],
    headerFooters: [
      records.headerFooters.length,
      plural(records.headerFooters.length, 'header or footer', 'headers and footers'),
    ],
    scales: [records.savedScales.length, plural(records.savedScales.length, 'saved scale')],
    toolSets: [toolSets.length, `${plural(toolSets.length, 'set')} in this browser’s Tool Chest`],
  }
  return TEMPLATE_SECTIONS.filter((name) => name !== 'zoneSets').map((name) => ({
    name,
    label: TEMPLATE_SECTION_LABELS[name],
    count: counts[name][0],
    detail: counts[name][1],
  }))
}

/**
 * The sections ticked when the dialog opens: Conditions only for the Takeoff panel's shortcuts
 * (`conditionsOnly`); otherwise every section the PDF has something of, except the Tool Chest
 * sets (the browser's, chosen one by one).
 */
export function initialTemplateSections(
  summaries: readonly TemplateSectionSummary[],
  conditionsOnly = false,
): TemplateSectionName[] {
  if (conditionsOnly) return ['conditions']
  return summaries
    .filter((summary) => summary.name !== 'toolSets' && summary.count > 0)
    .map((summary) => summary.name)
}

/** What the dialog asks to save. */
export interface TemplateSaveChoice extends TemplateSaveScope {
  sections: readonly TemplateSectionName[]
  /** The Tool Chest sets ticked (the section is saved when it holds one). */
  toolSetIds?: readonly string[]
}

/**
 * The sections of `document` the dialog saves: those ticked, references outside the template
 * dropped and counted (`templateSectionsFromPdf`). Conditions hold the whole list with its
 * Defaults (T4), or the folder `folderId` with what it holds, at the top level.
 */
export function templateSectionsToSave(
  document: TemplateSource,
  toolSets: readonly PdfToolSet[],
  choice: TemplateSaveChoice,
): TemplateSectionsTaken {
  const chosenSets = toolSets.filter((set) => choice.toolSetIds?.includes(set.id))
  const names = choice.sections.filter((name) => name !== 'toolSets' || chosenSets.length > 0)
  return templateSectionsFromPdf(document, names, chosenSets, { folderId: choice.folderId })
}

/** The names of `sections`, joined for a sentence: "Conditions, Layers and Statuses". */
export function sectionList(sections: readonly TemplateSectionName[]): string {
  const labels = sections.map((name) => TEMPLATE_SECTION_LABELS[name])
  if (labels.length <= 1) return labels.join('')
  return `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`
}

/** The confirmation of Update template…: which of `template`'s sections are replaced or added. */
export function updateTemplateConfirmation(
  template: Pick<PdfTemplateDocument, 'name' | 'sections'>,
  sections: readonly TemplateSectionName[],
): { title: string; description: string } {
  const replaced = sections.filter((name) => template.sections[name] !== undefined)
  const added = sections.filter((name) => template.sections[name] === undefined)
  const parts = [
    replaced.length ? `${sectionList(replaced)} will be replaced with this PDF’s.` : '',
    added.length ? `${sectionList(added)} will be added.` : '',
    'The template’s other sections stay as they are.',
  ]
  return {
    title: `Update the template ${template.name}?`,
    description: parts.filter(Boolean).join(' '),
  }
}

/** `base`, else `base 2`…: a name no template has yet (a suggestion; names may repeat). */
export function suggestedTemplateName(taken: readonly { name: string }[], base: string): string {
  const names = new Set(taken.map((t) => t.name.trim().toLowerCase()))
  const trimmed = base.trim() || 'Template'
  if (!names.has(trimmed.toLowerCase())) return trimmed
  for (let n = 2; ; n++) if (!names.has(`${trimmed} ${n}`.toLowerCase())) return `${trimmed} ${n}`
}
