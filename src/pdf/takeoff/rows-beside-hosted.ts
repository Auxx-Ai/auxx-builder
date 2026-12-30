/**
 * Both ways of taking something off one object: objects of a condition holding rows, while objects
 * of other conditions belong to that condition (WB51). Both are kept and they add up on one line,
 * so one item entered both ways counts twice. A warning, never a refusal: it says so with the names
 * in the data and changes nothing. Pure.
 */
import { pageGridsVersion } from '../measure/page-grids'
import { hostConditionIdOf } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import { isFieldRowsValue, type PdfField } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasurementType } from '../model/measurement-type'
import { rowsFieldsOf } from '../model/rows-field'
import { fieldValue } from './field-values'

/** One condition that hosts others while its objects hold rows of one field. */
export interface RowsBesideHosted {
  condition: PdfMeasurementType
  field: PdfField
  /** The conditions whose objects belong to it, each once. */
  hosted: readonly PdfMeasurementType[]
  /** Its objects that hold the rows. */
  markupIds: readonly string[]
}

const typeIdOf = (markup: PdfMarkup): string | undefined =>
  'typeId' in markup ? markup.typeId : undefined

/** Whether `markup` takes rows of `field`, its own or what it inherits (OP33). */
const holdsRows = (
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  field: PdfField,
): boolean => {
  const { value, notUsed } = fieldValue(document, markup, field.id)
  return !notUsed && isFieldRowsValue(value) && value.length > 0
}

/** What `rowsBesideHosted` asked of one `records` and one `markups`, with the rest of its key. */
interface KnownAnswer {
  pages: unknown
  gridsVersion: number
  found: readonly RowsBesideHosted[]
}

const knownAnswers = new WeakMap<object, WeakMap<readonly PdfMarkup[], KnownAnswer>>()

/**
 * Every such condition among `markups`, in the list's order. `markups` is what can be seen: a document's
 * own, or a whole set's objects (`SheetQuery.objects`). No hosted condition, no scan of the objects.
 *
 * A selection asks this up to four times, and each scan reads every object of a host, so the answer
 * is kept while nothing it reads can have changed. The key is the whole of what it reads:
 * `markups`, then `records` and not only its fields, since a Rows value can come from a choice
 * whose formula reads a measure, and so any list of the records and `pages`; and the page grids a
 * measure is rounded to, the one thing outside the document. Only frozen objects are kept: a
 * command's candidate, or a list built for one call (`check_takeoff`'s), is scanned each time.
 */
export function rowsBesideHosted(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markups: readonly PdfMarkup[],
): readonly RowsBesideHosted[] {
  const { records, pages } = document
  if (!Object.isFrozen(records) || !Object.isFrozen(markups) || !Object.isFrozen(pages))
    return scanRowsBesideHosted(document, markups)
  const gridsVersion = pageGridsVersion()
  let byMarkups = knownAnswers.get(records)
  if (!byMarkups) knownAnswers.set(records, (byMarkups = new WeakMap()))
  const known = byMarkups.get(markups)
  if (known?.pages === pages && known.gridsVersion === gridsVersion) return known.found
  const found = scanRowsBesideHosted(document, markups)
  byMarkups.set(markups, { pages, gridsVersion, found })
  return found
}

function scanRowsBesideHosted(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markups: readonly PdfMarkup[],
): RowsBesideHosted[] {
  const types = document.records.measurementTypes
  const rowsFields = rowsFieldsOf(document.records.fields)
  if (!rowsFields.length || !types.some((type) => type.hostConditionId)) return []
  const byId = new Map(types.map((type) => [type.id, type]))
  const hostedOf = new Map<string, Set<string>>()
  for (const markup of markups) {
    const type = byId.get(typeIdOf(markup) ?? '')
    const host = hostConditionIdOf(types, type, markup as { hostConditionId?: string })
    if (type && host) hostedOf.set(host, (hostedOf.get(host) ?? new Set()).add(type.id))
  }
  const out: RowsBesideHosted[] = []
  for (const [hostId, hosted] of hostedOf) {
    const condition = byId.get(hostId)
    if (!condition) continue
    for (const field of rowsFields) {
      const ids = markups
        .filter((markup) => typeIdOf(markup) === hostId && holdsRows(document, markup, field))
        .map((markup) => markup.id)
      if (ids.length)
        out.push({
          condition,
          field,
          hosted: [...hosted].map((id) => byId.get(id)!),
          markupIds: [...new Set(ids)],
        })
    }
  }
  return out
}

/** The warning's words, by the data's names (OP2). */
export const rowsBesideHostedWords = ({ condition, field, hosted }: RowsBesideHosted): string =>
  `${hosted.map((type) => type.name).join(', ')} ${hosted.length === 1 ? 'belongs' : 'belong'} to ${condition.name}, whose objects also hold ${field.name}. Both count, so one item entered both ways counts twice.`
