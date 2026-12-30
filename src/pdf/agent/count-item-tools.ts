/**
 * `manage_count_items`: the agent's Height and field values on some points of a count, by point
 * index: `get` reports them, `set` writes them (field values through `setFieldValuesMutation`, the
 * strongest level of the one order) and `reset` gives the points back to the count. One undo step
 * per call; refusals as text.
 */
import { z } from 'zod'
import type { HistoryMutation } from '../../shell/history/document-history'
import { resetCountItemValuesMutation, setCountItemValuesMutation } from '../commands/count-points'
import { addFieldChoiceMutation } from '../commands/field-list'
import { setFieldValuesMutation } from '../commands/fields'
import type { PdfDocument } from '../model/document'
import type { PdfFieldValue } from '../model/field'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { definePdfEditTool, type PdfEditTool } from './define'
import {
  type AgentFieldInput,
  isFieldRefRefusal,
  newChoiceNames,
  pdfFieldOf,
  pdfFieldValueOf,
} from './field-refs'
import { countItemValuesSummary } from './summaries'

const valueName = z.string().min(1).max(200)

const manageCountItems = definePdfEditTool({
  name: 'manage_count_items',
  title: 'Manage count items',
  description:
    'Values of single points of one measure-count, by point index (as listed by list_markups include points), over the count’s own (the strongest level of the field order). `get` reports the points that hold their own values (`itemValues`: rows of `indexes` with their Height and own field values; `indexes` narrows them) and changes nothing. `set` writes `heightMm` (sized counts only, real mm) and `fields` (field id or name → value: a number, a length in real mm, a choice by name or id, true/false, a list for a field with several values such as Levels) on `indexes`; null gives that field back to the count. Measures and fields the drawing reads (W × L) stay per count. `reset` gives `indexes` (omitted: every point) all the count’s values back. Quantities, get_takeoff and bindings follow: points with their own values are their own row. To change every point, use set_takeoff_field on the count. One undo step per call.',
  input: z.strictObject({
    action: z.enum(['get', 'set', 'reset']),
    markupId: z.string().min(1),
    indexes: z
      .array(z.number().int().min(0))
      .min(1)
      .max(AGENT_LIMITS.maxListedRecords)
      .optional()
      .describe('Point indexes from 0; required for set'),
    heightMm: z.number().positive().nullable().optional(),
    fields: z
      .record(
        z.string().min(1),
        z.union([z.number(), valueName, z.boolean(), z.array(valueName).max(200)]).nullable(),
      )
      .optional(),
  }),
  plan(host, input) {
    const markup = host.document().records.markups.find((item) => item.id === input.markupId)
    if (!markup) return `There is no markup ${input.markupId}.`
    if (markup.kind !== 'measure-count') return 'Only the items of a count hold their own values.'
    const size = markup.geometry.points.length
    const wrong = input.indexes?.find((index) => index >= size)
    if (wrong !== undefined)
      return `The count has no point ${wrong}: its points are 0 to ${size - 1}.`
    const indexes = input.indexes
      ? [...new Set(input.indexes)]
      : Array.from({ length: size }, (_, index) => index)
    const named = input.heightMm !== undefined || !!input.fields
    if (input.action !== 'set' && named)
      return `${input.action} takes no values: heightMm and fields are for set.`
    const result = (after: PdfDocument) => {
      const count = after.records.markups.find((item) => item.id === markup.id)
      const rows = count ? countItemValuesSummary(after, count, input.indexes) : {}
      return { markupId: markup.id, pointCount: size, itemValues: [], ...rows }
    }
    if (input.action === 'get') return { label: 'Read count items', mutate: () => {}, result }
    if (input.action === 'reset')
      return {
        label: 'Reset count items',
        mutate: resetCountItemValuesMutation({ markupId: markup.id, indexes }),
        result,
      }
    if (!input.indexes) return 'Give the points to set as indexes.'
    if (!named) return 'Give heightMm or fields to set.'
    const mutations: HistoryMutation<PdfDocument>[] = []
    if (input.heightMm !== undefined)
      mutations.push(
        setCountItemValuesMutation({ markupId: markup.id, indexes }, { heightMm: input.heightMm }),
      )
    if (input.fields) {
      const document = host.document()
      const values: Record<string, PdfFieldValue | null> = {}
      for (const [ref, raw] of Object.entries(input.fields)) {
        const field = pdfFieldOf(document, ref, { writable: true })
        if (isFieldRefRefusal(field)) return field.refusal
        if (field.drawingReads)
          return `${field.name} is read from the drawing and stays per count (F17).`
        const value = raw === null ? null : pdfFieldValueOf(field, raw as AgentFieldInput)
        if (isFieldRefRefusal(value)) return value.refusal
        // F16: a new choice is added to the field first.
        for (const name of newChoiceNames(field, value))
          mutations.push(addFieldChoiceMutation(field.id, name))
        values[field.id] = value
      }
      mutations.push(
        setFieldValuesMutation(
          { kind: 'items', markupId: markup.id, pointIndexes: indexes },
          values,
        ),
      )
    }
    return {
      label: 'Set count items',
      mutate: (candidate, base) => {
        for (const mutate of mutations) mutate(candidate, base)
      },
      result,
    }
  },
})

/** The count item tools `apply_batch` runs. */
export const PDF_COUNT_ITEM_EDIT_TOOLS: readonly PdfEditTool[] = [
  manageCountItems,
] as unknown as PdfEditTool[]
