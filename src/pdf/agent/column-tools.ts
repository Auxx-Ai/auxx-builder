/**
 * Custom columns of the Markups List as one agent tool: `manage_columns` creates, edits and deletes
 * text, number, choice, formula and rule columns through the list's own commands
 * (`../list/commands.ts`), so a formula or a band's condition that does not parse is refused with
 * the parser's message. Its result evaluates the column over the markups (`dryRun` shows it without
 * committing): the first values and, for a rule column, how many markups have a part in no band.
 */
import { capList } from '../../agent/core/paging'
import { z } from 'zod'
import type { HistoryMutation } from '../../shell/history/document-history'
import { newPdfId, type PdfDocument } from '../model/document'
import {
  PDF_CUSTOM_COLUMN_KINDS,
  PDF_CUSTOM_NUMBER_SPLITS,
  type PdfCustomColumn,
  type PdfRuleBand,
} from '../model/markups-list'
import { formulaNameKey } from '../list/custom-columns'
import {
  addCustomColumnMutation,
  deleteCustomColumnMutation,
  editCustomColumnMutation,
  type PdfCustomColumnDraft,
} from '../list/commands'
import { fileSheetQuery } from '../store/file-query'
import { betweenFormula, RULE_BETWEEN_ENDS } from '../list/rule-bands'
import { definePdfEditTool, type PdfEditTool } from './define'
import { actionFieldRefusal } from './kind-fields'

/** How many markups' values a result lists. */
const PREVIEW_LIMIT = 20

const betweenInput = z.strictObject({
  of: z.string().min(1).describe('The value compared, such as "Clear height" (no brackets)'),
  from: z.string().optional().describe("The lower limit as a formula literal: 10', 3m, 2.5"),
  to: z.string().optional().describe('The upper limit, as from'),
  ends: z
    .enum(RULE_BETWEEN_ENDS)
    .default('(]')
    .describe('"(]" over from, up to to (default); "[]" both included; "[)"; "()"'),
})

const bandInput = z.strictObject({
  label: z.string().min(1).max(200),
  value: z
    .number()
    .finite()
    .optional()
    .describe('A number per band (a rate), read as [Column.value]'),
  when: z.string().min(1).optional().describe("A formula giving yes or no: [Clear height] <= 10'"),
  between: betweenInput.optional().describe('Instead of when: a value between two limits'),
})

const columnInput = z.strictObject({
  name: z.string().min(1).max(200).optional(),
  kind: z.enum(PDF_CUSTOM_COLUMN_KINDS).optional(),
  choices: z.array(z.string().max(200)).max(200).optional().describe('choice only'),
  expression: z
    .string()
    .optional()
    .describe('formula only: over [Quantities], number and formula columns, zone properties'),
  decimals: z.number().int().min(0).max(8).nullable().optional(),
  split: z
    .enum(PDF_CUSTOM_NUMBER_SPLITS)
    .nullable()
    .optional()
    .describe('number only: share divides a typed value over zone parts (default); whole: a rate'),
  bands: z.array(bandInput).min(1).max(50).optional().describe('rule only: first that holds wins'),
  otherwise: z
    .strictObject({ label: z.string().min(1).max(200), value: z.number().finite().optional() })
    .nullable()
    .optional()
    .describe('rule only: when no band holds; null removes it'),
})

type ColumnInput = z.output<typeof columnInput>

/** The bands of the input, a between written out as its formula; or the refusal. */
function bandsOf(bands: ColumnInput['bands']): PdfRuleBand[] | string | undefined {
  if (!bands) return undefined
  const out: PdfRuleBand[] = []
  for (const [index, band] of bands.entries()) {
    if ((band.when === undefined) === (band.between === undefined))
      return `Band ${index + 1}: give when or between.`
    const when = band.between
      ? betweenFormula({
          name: band.between.of,
          from: band.between.from ?? '',
          to: band.between.to ?? '',
          ends: band.between.ends,
        })
      : band.when!
    if (!when) return `Band ${index + 1}: a between needs from or to.`
    out.push({
      when,
      label: band.label,
      ...(band.value !== undefined ? { value: band.value } : {}),
    })
  }
  return out
}

/** The column draft fields the input gives (a patch); or the refusal. */
function patchOf(input: ColumnInput): Partial<PdfCustomColumnDraft> | string {
  const bands = bandsOf(input.bands)
  if (typeof bands === 'string') return bands
  const patch: Partial<PdfCustomColumnDraft> = {}
  if (input.name !== undefined) patch.name = input.name
  if (input.kind !== undefined) patch.kind = input.kind
  if (input.choices !== undefined) patch.choices = input.choices
  if (input.expression !== undefined) patch.expression = input.expression
  if (input.decimals !== undefined) patch.decimals = input.decimals ?? undefined
  if (input.split !== undefined) patch.split = input.split ?? undefined
  if (bands) patch.bands = bands
  if (input.otherwise !== undefined) patch.otherwise = input.otherwise ?? undefined
  return patch
}

/** The custom column `ref` names (id, else name), or null. */
const columnOf = (document: PdfDocument, ref: string): PdfCustomColumn | null => {
  const columns = document.records.markupsList.customColumns
  return (
    columns.find((column) => column.id === ref) ??
    columns.find((column) => formulaNameKey(column.name) === formulaNameKey(ref)) ??
    null
  )
}

/** A column as a result lists it, with its values over the markups. */
function columnResult(document: PdfDocument, id: string) {
  const column = document.records.markupsList.customColumns.find((item) => item.id === id)
  if (!column) return { id }
  // The edited document's list entries (a result, a dry run's preview: the file store's).
  const entries = fileSheetQuery(document).listEntries()
  const valued = entries.filter((entry) => entry.custom[id]?.text)
  const ruled = column.kind === 'rule'
  // A rule's whole row lists its parts' bands; a markup with a part in no band is counted.
  const withoutBand = ruled
    ? entries.filter(
        (entry) =>
          entry.value !== null &&
          (!entry.custom[id]?.text || entry.parts?.some((part) => !part.custom[id]?.text)),
      )
    : []
  return {
    column,
    evaluated: {
      markups: entries.length,
      withValue: valued.length,
      ...(ruled ? { withoutBand: withoutBand.length } : {}),
      values: capList(valued, PREVIEW_LIMIT).rows.map((entry) => ({
        markupId: entry.markup.id,
        value: entry.custom[id]?.number ?? entry.custom[id]?.text,
        ...(entry.parts
          ? {
              parts: entry.parts.map((part) => ({
                zone: part.name,
                value: part.custom[id]?.number ?? part.custom[id]?.text ?? null,
              })),
            }
          : {}),
      })),
    },
  }
}

const manageColumns = definePdfEditTool({
  name: 'manage_columns',
  title: 'Manage custom columns',
  description:
    'Custom columns of the Markups List. action "create" (column: name, kind text | number | choice | formula | rule and its fields), "edit" (columnId: the column id or name; column: the fields to change, null clears decimals, split or otherwise), "delete" (columnId). Formulas use [Name] for quantities ([Area], [Length], [Count]…), number and formula columns, zone properties ([Clear height], or [Clear height:Set name]; a text or choice one only compared with text in quotes: [Use] = "Parking") and a rule’s band value ([Shoring band.value]); comparisons, and, or, not, if, min, max, round, ceil and unit literals (10\', 3m). A rule column holds bands in order, each with a label, an optional value and a condition (when: a formula, or between: { of, from, to, ends }); otherwise is optional, and a part in no band counts as "without a band". Rule and formula values are computed per zone part. A formula that does not parse is refused with the reason. The result evaluates the column over the markups (dryRun previews it).',
  aliases: { id: 'columnId' },
  input: z.strictObject({
    action: z.enum(['create', 'edit', 'delete']),
    columnId: z.string().optional().describe('edit, delete: the column id or name'),
    column: columnInput.optional(),
  }),
  plan(host, input) {
    // C8: delete takes no column fields, create no columnId.
    const misfit = actionFieldRefusal(input, {
      create: ['column'],
      edit: ['columnId', 'column'],
      delete: ['columnId'],
    })
    if (misfit) return misfit
    const document = host.document()
    if (input.action === 'create') {
      if (!input.column?.name || !input.column.kind)
        return 'Give the column with at least its name and kind.'
      const patch = patchOf(input.column)
      if (typeof patch === 'string') return patch
      const made = newPdfId()
      const mutate: HistoryMutation<PdfDocument> = addCustomColumnMutation(
        patch as PdfCustomColumnDraft,
        { newId: () => made },
      )
      return {
        label: `New column ${input.column.name}`,
        mutate,
        result: (after) => columnResult(after, made),
      }
    }
    if (!input.columnId) return 'Give the column id or name (columnId).'
    const column = columnOf(document, input.columnId)
    if (!column) return `There is no custom column "${input.columnId}".`
    if (input.action === 'delete')
      return {
        label: `Delete column ${column.name}`,
        mutate: deleteCustomColumnMutation(column.id),
        result: () => ({ deletedColumn: column.id }),
      }
    if (!input.column) return 'Give the column fields to change.'
    const patch = patchOf(input.column)
    if (typeof patch === 'string') return patch
    if (!Object.keys(patch).length) return 'Name at least one field to change.'
    return {
      label: `Edit column ${column.name}`,
      mutate: editCustomColumnMutation(column.id, patch),
      result: (after) => columnResult(after, column.id),
    }
  },
})

/** The custom column tools, run by `apply_batch`. */
export const PDF_COLUMN_EDIT_TOOLS: readonly PdfEditTool[] = [
  manageColumns,
] as unknown as PdfEditTool[]
