/**
 * What the guide editor's parts (`guide-inspector.tsx`, `guide-entry-view.tsx`) write through: one
 * layer of a guide over the layers below it. The Estimator's guide editor writes the company guide
 * over its starter; the project's view of a guide writes the project's changes over the workspace
 * guide. Each write is one undo step of its document and answers with the refusal, or null.
 */
import { LIBRARY_GUIDE_LABEL } from '../../config/app-edition'
import { renameFormulaReference, unitFormulaSyntax } from '../../formula/formula'
import type {
  GuideEditLayer,
  GuideEntry,
  GuideEntryField,
  GuideEntryKind,
  GuideEntryPatch,
  MergedGuideEntry,
} from '../../guides'

export interface GuideLayerEditor {
  /** The layer written: `company` over the starter, `project` over the workspace guide. */
  layer: GuideEditLayer
  /** The layer below, as Reset to … names it ("starter", "workspace guide"). */
  from: string
  /** Why nothing can be written (a viewer, a reviewer), or null. */
  readOnly: string | null
  /** Whether this layer added entry `id` (its kind changes; it is removed, not switched off). */
  owns(id: string): boolean
  edit(id: string, patch: GuideEntryPatch, label: string): string | null
  /** Takes the lower layer's value back for `fields` of entry `id`. */
  reset(id: string, fields: readonly GuideEntryField[], label: string): string | null
  /** The kind of an entry this layer added. */
  setKind(id: string, kind: GuideEntryKind, label: string): string | null
  /** Renames an allowance input of entry `id`, its formula rewritten in the same step. */
  renameInput(id: string, from: string, to: string, label: string): string | null
}

/**
 * The formula syntax of allowances: the same as the PDF checklist's (`ALLOWANCE_FORMULA_SYNTAX`)
 * and the Estimator's (`GUIDE_ALLOWANCE_SYNTAX`): estimating text and units with the `takeoff`
 * functions.
 */
export const ALLOWANCE_SYNTAX = { ...unitFormulaSyntax().syntax, takeoffFunctions: true }

/**
 * The patch renaming allowance input `from` of `entry` to `to`, the formula's references rewritten
 * (UI11); throws for a name already used or not a name.
 */
export function renameInputPatch(entry: GuideEntry, from: string, to: string): GuideEntryPatch {
  const inputs = entry.inputs ?? []
  if (from === to) return {}
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(to))
    throw new Error('An input name is letters, digits and _ (not starting with a digit).')
  if (inputs.some((input) => input.name === to)) throw new Error(`An input is already named ${to}.`)
  return {
    inputs: inputs.map((input) => (input.name === from ? { ...input, name: to } : input)),
    ...(entry.allowance && {
      allowance: {
        ...entry.allowance,
        formula: renameFormulaReference(entry.allowance.formula, ALLOWANCE_SYNTAX, from, to),
      },
    }),
  }
}

/** Where an entry comes from, as its row's secondary text and the Inspector's Source row. */
export const SOURCE_LABELS: Record<MergedGuideEntry['source'], string> = {
  starter: 'Auxx starter',
  changed: 'Changed from starter',
  company: 'Company',
  project: 'Project',
}

/**
 * The source of `merged` as the editor of `layer` names it: the company editor's own words
 * (`SOURCE_LABELS`); for the project, its own entries, its changes, and the workspace guide's
 * entries (its starter's among them).
 */
export function entrySourceLabel(merged: MergedGuideEntry, layer: GuideEditLayer): string {
  if (layer === 'company') return SOURCE_LABELS[merged.source]
  if (merged.origin === 'project') return 'Project'
  if (merged.off === 'project' || Object.values(merged.fieldSources).includes('project'))
    return 'Changed for this project'
  return LIBRARY_GUIDE_LABEL
}
