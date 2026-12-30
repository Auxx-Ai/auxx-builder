/**
 * Hide category and Isolate category (wired by `SG-16` of docs/tasks/project-sheets-limits): the
 * Categories section's commands on a value of a set, and how the page view reads a takeoff object's
 * values (`HideIsolateInputs.markupValuesOf`); a zone goes by its name (`resolveMarkup`). The
 * counts over every sheet are `view/hide-isolate-set.ts`'s (`query.categoryUse`, `query.zones`).
 */
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import {
  hideCategory,
  type HideIsolateInputs,
  type HideIsolateState,
  type HideMode,
  isolateCategory,
} from '../view/hide-isolate'
import { objectFieldNames } from './category-panel'
import { NO_ZONE_LABEL } from './zone-split'

const fieldReaders = new WeakMap<PdfDocument, MarkupValuesOfField>()

/** (markup, field id) → its choices, null for (No value). */
type MarkupValuesOfField = (markup: PdfMarkup, fieldId: string) => readonly (string | null)[]

/**
 * `HideIsolateInputs.markupValuesOf` over choice fields (stream H): every choice a takeoff object
 * has in a field (`objectFieldNames`), keyed by field id in place of set id; null for (No value).
 * TODO(takeoff-fields:H→K) the page view (`view/hide-isolate.ts`) keys hidden values by field id
 * and reads this one.
 */
export function fieldValueReader(document: PdfDocument): MarkupValuesOfField {
  let reader = fieldReaders.get(document)
  if (!reader) {
    const read = new Map<string, WeakMap<PdfMarkup, readonly (string | null)[]>>()
    reader = (markup, fieldId) => {
      let byMarkup = read.get(fieldId)
      if (!byMarkup) read.set(fieldId, (byMarkup = new WeakMap()))
      let values = byMarkup.get(markup)
      if (!values) {
        values = objectFieldNames(document, markup, fieldId)
        byMarkup.set(markup, values)
      }
      return values
    }
    fieldReaders.set(document, reader)
  }
  return reader
}

type MarkupValuesOf = NonNullable<HideIsolateInputs['markupValuesOf']>

/**
 * `HideIsolateInputs.markupValuesOf` over `document`: every choice a takeoff object has in a field
 * (`objectFieldNames`, what the sidebar counts it under; a category set is the choice field of its
 * id), named as the field spells it so a category entry matches it by `===`; null for (No value).
 * One reader per document, each object's answer kept.
 */
export function categoryValueReader(document: PdfDocument): MarkupValuesOf {
  return fieldValueReader(document)
}

/** Hide category or Isolate category on a value of a set (the Categories section). */
export interface CategoryHideIsolateRequest {
  command: 'hide' | 'isolate'
  setId: string
  setName: string
  /** The value, as the set names it; null: (No value). */
  value: string | null
  /** Every value of the set, (No value) as null: Isolate dims the others. */
  values: readonly (string | null)[]
}

/** What a value's row offers (its menu's Hide, Isolate and Show category). */
export type CategoryValueCommand = 'hide' | 'isolate' | 'show'

/**
 * The commands of a value in `mode` (null: shown). A dimmed value can be isolated directly, the
 * way from one value to another; a hidden one is shown first.
 */
export const categoryValueCommands = (mode: HideMode | null): readonly CategoryValueCommand[] =>
  mode === 'hide' ? ['show'] : mode === 'dim' ? ['show', 'isolate'] : ['hide', 'isolate']

/** The hidden set after `request` (`hideCategory`, `isolateCategory`). */
export const categoryHideIsolate = (
  state: HideIsolateState,
  request: CategoryHideIsolateRequest,
): HideIsolateState =>
  request.command === 'hide'
    ? hideCategory(state, request.setId, request.value)
    : isolateCategory(state, request.setId, request.value, request.values)

/** The toast after `request`: "Concrete hidden", "Other values of Phases dimmed". */
export const categoryHideIsolateText = (request: CategoryHideIsolateRequest): string =>
  request.command === 'hide'
    ? `${request.value ?? NO_ZONE_LABEL} hidden`
    : `Other values of ${request.setName} dimmed`
