/**
 * Rich text, text formats and style fields as the PDF agent tools take them: paragraphs of runs in
 * the shared run model (`PdfRichText`), the whole-text font, and line pattern, line ends and cloud
 * scallops. Shared by `create_markup`, `set_markup_properties` and `format_text`.
 */
import { z } from 'zod'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { PDF_LINE_PATTERNS } from '../../model/sketch'
import { RICH_TEXT_LIMITS, type RichList } from '../../model/rich-text'
import { DRAFTING_FILL_PATTERNS, type DraftingFillPattern } from '../../model/fill-patterns'
import {
  PDF_END_SIZE_LIMITS_MM,
  PDF_FILL_PATTERN_LIMITS,
  PDF_FONT_FAMILIES,
  PDF_LINE_ENDS,
  PDF_TEXT_ALIGNMENTS,
  type PdfMarkupFont,
  type PdfParagraph,
  type PdfRichText,
} from '../model/markup'

export const colorInput = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Write a color as #rrggbb.')
  .transform((value) => value.toLowerCase())

const sizePt = z.number().min(RICH_TEXT_LIMITS.minSizePt).max(RICH_TEXT_LIMITS.maxSizePt)
const lineSpacing = z
  .number()
  .min(RICH_TEXT_LIMITS.minLineSpacing)
  .max(RICH_TEXT_LIMITS.maxLineSpacing)
  .describe('Multiple of the line height')
const spacePt = z.number().min(0).max(RICH_TEXT_LIMITS.maxSpacePt)

/** Character values of a run (and of `format_text`). */
const characterFields = {
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strike: z.boolean().optional(),
  family: z.enum(PDF_FONT_FAMILIES).optional(),
  sizePt: sizePt.optional().describe('Font size in points'),
  color: colorInput.optional().describe('#rrggbb'),
}

const runInput = z.strictObject({
  text: z
    .string()
    .refine((text) => !text.includes('\n'), 'A run holds no line break: start a new paragraph.'),
  ...characterFields,
  highlight: colorInput.optional().describe('Highlight color #rrggbb'),
})

const listInput = z.union([
  z.enum(['bullet', 'number']),
  z.strictObject({
    kind: z.enum(['bullet', 'number']),
    level: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
    start: z.number().int().min(0).optional().describe('First number of a numbered list'),
  }),
])

const paragraphInput = z.strictObject({
  runs: z.array(runInput).max(AGENT_LIMITS.maxRecordsPerEdit).describe('Empty: a blank line'),
  align: z.enum(PDF_TEXT_ALIGNMENTS).optional(),
  list: listInput.optional().describe('"bullet", "number", or { kind, level 0-2, start }'),
  lineSpacing: lineSpacing.optional(),
  spaceBeforePt: spacePt.optional(),
  spaceAfterPt: spacePt.optional(),
})

/** Rich text: paragraphs of runs; a run's absent values follow the markup's font. */
export const richTextInput = z
  .strictObject({
    paragraphs: z.array(paragraphInput).min(1).max(AGENT_LIMITS.maxRecordsPerEdit),
  })
  .describe(
    'Formatted text: { paragraphs: [{ runs: [{ text, bold?, italic?, underline?, strike?, family?, sizePt?, color?, highlight? }], align?, list?, lineSpacing?, spaceBeforePt?, spaceAfterPt? }] }',
  )

export type RichTextInput = z.output<typeof richTextInput>

/** The saved rich text of `input` (normalized later against the markup's font). */
export function richTextOf(input: RichTextInput): PdfRichText {
  return {
    paragraphs: input.paragraphs.map((paragraph): PdfParagraph => {
      const { list, ...rest } = paragraph
      const out: PdfParagraph = { ...rest, runs: paragraph.runs.map((run) => ({ ...run })) }
      if (list !== undefined) {
        const saved: RichList =
          typeof list === 'string'
            ? { kind: list, level: 0 }
            : {
                kind: list.kind,
                level: list.level ?? 0,
                ...(list.start !== undefined ? { start: list.start } : {}),
              }
        out.list = saved
      }
      return out
    }),
  }
}

/** The whole-text font of a text box or callout, every field optional. */
export const fontInput = z
  .strictObject({
    ...characterFields,
    align: z.enum(PDF_TEXT_ALIGNMENTS).optional(),
    lineSpacing: lineSpacing.optional(),
  })
  .describe('Text boxes and callouts: the whole-text font (what runs without their own value show)')

export type FontInput = z.output<typeof fontInput>

export const fontPatchOf = (font: FontInput | undefined): Partial<PdfMarkupFont> =>
  Object.fromEntries(Object.entries(font ?? {}).filter(([, value]) => value !== undefined))

/** `format_text`'s format. */
export const textFormatInput = z.strictObject({
  ...characterFields,
  highlight: colorInput.nullable().optional().describe('#rrggbb, or null to clear'),
  align: z.enum(PDF_TEXT_ALIGNMENTS).optional(),
  lineSpacing: lineSpacing.optional(),
  spaceBeforePt: spacePt.optional(),
  spaceAfterPt: spacePt.optional(),
  list: z.enum(['bullet', 'number']).nullable().optional().describe('null: no list'),
})

/**
 * An end's size in paper mm (ES1, ES8): an arrow's length, a circle's, square's or diamond's width;
 * null is Auto, which follows the line width.
 */
export const endSizeInput = z
  .number()
  .min(PDF_END_SIZE_LIMITS_MM.min)
  .max(PDF_END_SIZE_LIMITS_MM.max)
  .nullable()
  .describe(
    `Paper mm, ${PDF_END_SIZE_LIMITS_MM.min} to ${PDF_END_SIZE_LIMITS_MM.max} (an arrow's length, a circle's, square's or diamond's width); null: Auto, which grows with the line width`,
  )

/** Line style fields beyond color and width: pattern, line ends, cloud scallops. */
export const lineStyleFields = {
  dash: z
    .enum(PDF_LINE_PATTERNS)
    .optional()
    .describe('Line pattern: solid, dashed, dotted, dash-dot, hidden'),
  lineEnds: z
    .strictObject({
      start: z.enum(PDF_LINE_ENDS).optional(),
      end: z.enum(PDF_LINE_ENDS).optional(),
      startSizeMm: endSizeInput.optional(),
      endSizeMm: endSizeInput.optional(),
    })
    .optional()
    .describe(
      'Lines and arrows: end shapes (none, open = open arrow, closed = arrow, circle, square, diamond, slash) and each end’s size (startSizeMm, endSizeMm)',
    ),
  cloudy: z.boolean().optional().describe('Rectangles and ellipses: draw the outline as a cloud'),
  cloudArc: z
    .number()
    .positive()
    .max(500)
    .optional()
    .describe('Clouds and cloudy shapes: scallop chord length in points'),
}

/**
 * A fill pattern edit: a hatch drawn over the fill of closed shapes (rectangle, ellipse, polygon,
 * cloud), Areas, zones and sized counts. `null` clears it; given parts change the pattern in force,
 * so `{ color }` recolors an existing hatch only and a new pattern takes 3 mm spacing (45° for
 * diagonal and cross-hatch) unless given.
 */
export const fillPatternInput = z
  .strictObject({
    pattern: z
      .enum(DRAFTING_FILL_PATTERNS as unknown as [DraftingFillPattern, ...DraftingFillPattern[]])
      .nullable()
      .optional()
      .describe(`The drafting pattern (${DRAFTING_FILL_PATTERNS.join(', ')}); null: none`),
    color: colorInput.optional().describe('The hatch color, #rrggbb (default black)'),
    spacingMm: z
      .number()
      .positive()
      .max(PDF_FILL_PATTERN_LIMITS.maxSpacingMm)
      .optional()
      .describe('Spacing between the lines on the page (paper mm)'),
    angleDeg: z.number().min(-360).max(360).optional().describe('Degrees, counterclockwise'),
  })
  .nullable()
  .describe(
    'Hatch over the fill of closed shapes, Areas, zones and sized counts: pattern, color, spacingMm, angleDeg; parts given change the pattern in force; null removes it',
  )
