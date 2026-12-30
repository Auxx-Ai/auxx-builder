/**
 * The field tools of the Edit form session (`FA-d`): one row per tool with the PDF kind it makes,
 * its chord, its fallback name stem and, for Date and Number, the format preset (they are text
 * fields with a format, not PDF kinds).
 */
import type { FormAuthoringTool } from '../../../config/form-authoring-policy'
import type { PdfFieldFormat, PdfFormFieldKind } from '../../model/owned-form'

export type { FormAuthoringTool } from '../../../config/form-authoring-policy'

export interface FormToolRow {
  tool: FormAuthoringTool
  /** The PDF kind the tool makes. */
  kind: PdfFormFieldKind
  label: string
  /** Two letters (FA41). */
  chord: string
  /** The help row's text. */
  help: string
  /** The fallback name's stem (`Text1`, `Date1` …, FA7). */
  stem: string
  /** Date and Number: the format the text field starts with (FA27). */
  format?: PdfFieldFormat
}

/** The Date tool's preset format. */
export const DATE_TOOL_FORMAT: PdfFieldFormat = Object.freeze({
  kind: 'date',
  pattern: 'mm/dd/yyyy',
}) as PdfFieldFormat

/** The Number tool's preset format. */
export const NUMBER_TOOL_FORMAT: PdfFieldFormat = Object.freeze({
  kind: 'number',
  decimals: 2,
  separator: 'comma-dot',
  negative: 'minus',
}) as PdfFieldFormat

/** The tools in the Form toolbar's order (plan, "The Form toolbar"). */
export const FORM_TOOL_ROWS: readonly FormToolRow[] = Object.freeze([
  {
    tool: 'text',
    kind: 'text',
    label: 'Text field',
    chord: 'ft',
    stem: 'Text',
    help: 'Place a text field',
  },
  {
    tool: 'checkbox',
    kind: 'checkbox',
    label: 'Checkbox',
    chord: 'fc',
    stem: 'Check',
    help: 'Place a checkbox',
  },
  {
    tool: 'radio',
    kind: 'radio',
    label: 'Radio button',
    chord: 'fr',
    stem: 'Group',
    help: 'Place radio buttons of one group (Enter or Escape ends the group)',
  },
  {
    tool: 'dropdown',
    kind: 'dropdown',
    label: 'Dropdown',
    chord: 'fd',
    stem: 'Dropdown',
    help: 'Place a dropdown',
  },
  {
    tool: 'listbox',
    kind: 'listbox',
    label: 'List box',
    chord: 'fl',
    stem: 'List',
    help: 'Place a list box',
  },
  {
    tool: 'date',
    kind: 'text',
    label: 'Date field',
    chord: 'fa',
    stem: 'Date',
    help: 'Place a text field with a date format',
    format: DATE_TOOL_FORMAT,
  },
  {
    tool: 'number',
    kind: 'text',
    label: 'Number field',
    chord: 'fn',
    stem: 'Number',
    help: 'Place a text field with a number format',
    format: NUMBER_TOOL_FORMAT,
  },
  {
    tool: 'signature',
    kind: 'signature',
    label: 'Signature field',
    chord: 'fs',
    stem: 'Signature',
    help: 'Place a digital signature field',
  },
  {
    tool: 'button',
    kind: 'button',
    label: 'Button',
    chord: 'fb',
    stem: 'Button',
    help: 'Place a push button',
  },
] satisfies FormToolRow[])

const BY_TOOL = new Map(FORM_TOOL_ROWS.map((row) => [row.tool, row]))

/** The row of `tool`. */
export function formToolRow(tool: FormAuthoringTool): FormToolRow {
  const row = BY_TOOL.get(tool)
  if (!row) throw new Error(`Unknown form tool ${tool}`)
  return row
}

export const isFormAuthoringTool = (value: unknown): value is FormAuthoringTool =>
  typeof value === 'string' && BY_TOOL.has(value as FormAuthoringTool)

/** The tool a chord arms, or null. */
export const formToolOfChord = (chord: string): FormAuthoringTool | null =>
  FORM_TOOL_ROWS.find((row) => row.chord === chord)?.tool ?? null

/** Whether the tool's boxes are squares placed by their centre (checkbox, radio). */
export const formToolIsMark = (tool: FormAuthoringTool): boolean =>
  tool === 'checkbox' || tool === 'radio'
