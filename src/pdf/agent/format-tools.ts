/**
 * Text formatting, Match properties and Convert of the PDF agent: `format_text`, `match_properties`
 * and `convert_markups`, each one undo step through the app's own commands
 * (`paintTextFormatMutation`, `formatTextRangeMutation`, `matchPropertiesMutation`,
 * `convertMarkupsMutation`). Rich text and style fields on `create_markup` and
 * `set_markup_properties` are in `./edit-tools.ts`.
 */
import { z } from 'zod'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { type PdfConvertSettings, convertMarkupsMutation } from '../commands/convert'
import { LOCKED_MARKUP_MESSAGE, refuse, updateMarkupsMutation } from '../commands/markups'
import {
  DEFAULT_PDF_MATCH_OPTIONS,
  PDF_MATCH_GROUPS,
  type PdfMatchOptions,
  type PdfMatchOutcome,
} from '../commands/match-properties'
import {
  isTextFrameMarkup,
  NOT_A_TEXT_FRAME_MESSAGE,
  type PdfTextFormatSample,
  paintTextFormatMutation,
} from '../commands/text-format'
import { formatTextRangeMutation, type PdfTextFormat } from '../commands/text-range'
import { PDF_CONVERT_TARGETS } from '../edit/convert'
import type { PdfDocument } from '../model/document'
import { defaultMarkupStyle, PDF_TEXT_FITS } from '../model/markup'
import { matchPropertiesMutation, matchSampleOfMarkup } from '../selection-bar/match-properties'
import type { HistoryMutation } from '../../shell/history/document-history'
import { definePdfEditTool, type PdfEditTool } from './define'
import { editIdsInput } from './tool-helpers'
import { markupSummary } from './summaries'
import { textFormatInput } from './text-input'

const ids = editIdsInput

/** The summaries of the markups `ids` still in `document`. */
export function markupSummaries(document: PdfDocument, wanted: readonly string[]) {
  return wanted.flatMap((id) => {
    const markup = document.records.markups.find((item) => item.id === id)
    return markup ? [markupSummary(document, markup)] : []
  })
}

/** Why some of `wanted` are not markups of `document`, or null. */
export function missingMarkup(document: PdfDocument, wanted: readonly string[]): string | null {
  const present = new Set(document.records.markups.map((markup) => markup.id))
  const missing = wanted.find((id) => !present.has(id))
  return missing ? `There is no markup "${missing}". List them with list_markups.` : null
}

const sequence =
  (steps: readonly HistoryMutation<PdfDocument>[]): HistoryMutation<PdfDocument> =>
  (candidate, base) => {
    for (const step of steps) step(candidate, base)
  }

// ── format_text ────────────────────────────────────────────────────────────────────────────────

const CHARACTER_KEYS = [
  'family',
  'sizePt',
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
] as const
const PARAGRAPH_KEYS = ['align', 'lineSpacing', 'spaceBeforePt', 'spaceAfterPt'] as const

/** The format painter's sample of `format` (character and paragraph parts, no box). */
function sampleOf(format: PdfTextFormat): PdfTextFormatSample | null {
  const character: PdfTextFormatSample['character'] = {}
  const paragraph: PdfTextFormatSample['paragraph'] = {}
  for (const key of CHARACTER_KEYS)
    if (format[key] !== undefined) (character as Record<string, unknown>)[key] = format[key]
  if (format.highlight !== undefined) character.highlight = format.highlight
  for (const key of PARAGRAPH_KEYS)
    if (format[key] !== undefined) (paragraph as Record<string, unknown>)[key] = format[key]
  return Object.keys(character).length || Object.keys(paragraph).length
    ? { character, paragraph }
    : null
}

const formatText = definePdfEditTool({
  name: 'format_text',
  title: 'Format text',
  description:
    'Formats the text of text boxes and callouts. Without range the whole text takes the format (as the format painter: it becomes the whole-text font). range { from, to } formats only those characters (offsets in the plain text, paragraphs joined by one line break, to excluded); paragraph values (align, lineSpacing, spaceBeforePt, spaceAfterPt, list) go to every paragraph the range touches. box: grow (the box fits its text) or fixed. Locked markups refuse.',
  input: z.strictObject({
    ids,
    range: z
      .strictObject({ from: z.number().int().min(0), to: z.number().int().min(0) })
      .optional(),
    format: textFormatInput.default({}),
    box: z.enum(PDF_TEXT_FITS).optional(),
  }),
  plan(host, input) {
    const document = host.document()
    const missing = missingMarkup(document, input.ids)
    if (missing) return missing
    if (!document.records.markups.filter((m) => input.ids.includes(m.id)).every(isTextFrameMarkup))
      return NOT_A_TEXT_FRAME_MESSAGE
    const format: PdfTextFormat = input.format
    const steps: HistoryMutation<PdfDocument>[] = []
    if (input.range) {
      if (Object.keys(format).length)
        steps.push(formatTextRangeMutation(input.ids, input.range, format))
    } else {
      const sample = sampleOf(format)
      if (sample) steps.push(paintTextFormatMutation(input.ids, sample))
      if (format.list !== undefined)
        steps.push(formatTextRangeMutation(input.ids, null, { list: format.list }))
    }
    if (input.box) steps.push(updateMarkupsMutation(input.ids, { geometry: { fit: input.box } }))
    if (!steps.length) return 'Name a format or a box to change.'
    return {
      label: input.ids.length === 1 ? 'Format text' : `Format ${input.ids.length} texts`,
      mutate: sequence(steps),
      result: (after) => ({ markups: markupSummaries(after, input.ids) }),
    }
  },
})

// ── match_properties ───────────────────────────────────────────────────────────────────────────

const matchProperties = definePdfEditTool({
  name: 'match_properties',
  title: 'Match properties',
  description: `Paints one markup's properties (from) onto others (ids), as Match properties (MP): groups ${PDF_MATCH_GROUPS.join(', ')} (default: all but measurement, fields and layer-status; measurement also paints the source's quantities, and fields the answers the source shows, inherited ones and rows too but no zone's, view's or formula's, written only where a target reads differently, so both can change quantities). matchType also sets the source's measurement type on measurements of its kind. Each target takes only the values it has. Locked targets are skipped; refused when every target is locked.`,
  aliases: { to: 'ids' },
  input: z.strictObject({
    from: z.string().describe('The source markup'),
    ids: ids.describe(`The markups to paint (at most ${AGENT_LIMITS.maxRecordsPerEdit} per call)`),
    groups: z.array(z.enum(PDF_MATCH_GROUPS)).optional(),
    matchType: z.boolean().optional(),
  }),
  plan(host, input) {
    const missing = missingMarkup(host.document(), [input.from, ...input.ids])
    if (missing) return missing
    const options: PdfMatchOptions = {
      groups: input.groups
        ? (Object.fromEntries(
            PDF_MATCH_GROUPS.map((group) => [group, input.groups!.includes(group)]),
          ) as PdfMatchOptions['groups'])
        : DEFAULT_PDF_MATCH_OPTIONS.groups,
      matchType: input.matchType ?? DEFAULT_PDF_MATCH_OPTIONS.matchType,
    }
    let outcome: PdfMatchOutcome = { changed: 0, locked: 0 }
    return {
      label: 'Match properties',
      mutate: (candidate, base) => {
        const source = candidate.records.markups.find((markup) => markup.id === input.from)
        if (!source) refuse('The source markup no longer exists.')
        matchPropertiesMutation(input.ids, matchSampleOfMarkup(candidate, source), options, {
          onDone: (done) => (outcome = done),
        })(candidate, base)
        if (!outcome.changed && outcome.locked) refuse(LOCKED_MARKUP_MESSAGE)
      },
      result: (after) => ({
        changedCount: outcome.changed,
        ...(outcome.locked ? { lockedSkipped: outcome.locked } : {}),
        markups: markupSummaries(after, input.ids),
      }),
    }
  },
})

// ── convert_markups ────────────────────────────────────────────────────────────────────────────

/** The agent's settings: each kind's first default style, each measurement kind's Default type. */
const AGENT_CONVERT_SETTINGS: PdfConvertSettings = {
  style: (kind) => defaultMarkupStyle(kind),
  typeId: () => null,
}

const convertMarkups = definePdfEditTool({
  name: 'convert_markups',
  title: 'Convert markups',
  description: `Converts markups to another kind with the same geometry, as Convert to (or, with duplicate: true, adds copies as that kind, as Duplicate as): ${PDF_CONVERT_TARGETS.join(', ')}. Not every kind can become every other (a rectangle becomes a polygon, cloud or area; a line a polyline or length; a text box a callout and back, leaders and style kept). The new kind takes its default style, a measurement its kind's Default type. Convert skips locked markups. Returns the converted markups or the copies.`,
  input: z.strictObject({
    ids,
    to: z.enum(PDF_CONVERT_TARGETS),
    duplicate: z.boolean().optional(),
  }),
  plan(host, input) {
    const missing = missingMarkup(host.document(), input.ids)
    if (missing) return missing
    let made: string[] = []
    let skipped = 0
    return {
      label: input.duplicate ? `Duplicate as ${input.to}` : `Convert to ${input.to}`,
      mutate: convertMarkupsMutation(
        input.ids,
        input.to,
        input.duplicate ? 'duplicate' : 'convert',
        AGENT_CONVERT_SETTINGS,
        {
          onDone: (outcome) => {
            made = outcome.ids
            skipped = outcome.skippedLocked
          },
        },
      ),
      result: (after) => ({
        ids: made,
        ...(skipped ? { lockedSkipped: skipped } : {}),
        markups: markupSummaries(after, made),
      }),
    }
  },
})

/** AG2-P1 edit tools, batchable. */
export const PDF_FORMAT_TOOLS: readonly PdfEditTool[] = [
  formatText,
  matchProperties,
  convertMarkups,
] as unknown as PdfEditTool[]
