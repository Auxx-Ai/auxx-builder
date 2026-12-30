/**
 * The text of a drawing tool's Label: typed in the bar, it goes on every markup of the run
 * (`withNewMarkupLabel`) and lasts for the run alone. No markup exists yet to read a value from, so
 * the popover offers the kind's badges without samples and reads the text as typed; a value such as
 * a subject shows on the drawn markup. With a Type picked the field shows the Type's text, and
 * another text is the markups' own (`followMarkupType`). Emptying it writes nothing
 * (`withNewMarkupLabel`), so the Type's text comes back.
 */
import { labelTextPlain } from '../inspector/label-field'
import { toolLabelBadges } from '../measure/label-preview'
import type { PdfDocument } from '../model/document'
import { normalLabelFont } from '../model/label-font'
import type { PdfLabelFont, PdfMarkupKind, PdfMarkupStyle } from '../model/markup'
import type { PdfMarkupType } from '../model/markup-type'
import { MARKUP_TYPE_RESET_FIELD } from '../selection-bar/resolve'
import type { PdfLabelStatusField, PdfToolStatusField } from '../tools/common'
import { labelFontStatesOf, labelStatusField } from './label-font-fields'

/** A text typed in `tool`'s bar during a run ('' emptied it). */
export interface PdfRunLabelText {
  tool: string
  text: string
}

/**
 * The text the new markups of `tool` take: the one typed in this run, else what the run started
 * with (a Create Similar run's, `started`). Another tool's is another run's, and is ignored.
 */
export const runLabelTextOf = (
  typed: PdfRunLabelText | null,
  tool: string,
  started: string | undefined,
): string | undefined => (typed && typed.tool === tool ? typed.text : started)

/**
 * The text part of the Label of `kind`'s tool (`labelStatusField`): `text`, the run's
 * (`runLabelTextOf`), over the `type` its markups follow, marked where it differs from the type's.
 */
export function toolLabelText(
  document: PdfDocument,
  kind: PdfMarkupKind,
  text: string | undefined,
  type: PdfMarkupType | undefined,
): NonNullable<PdfLabelStatusField['text']> {
  const typeText = type?.labelText ?? ''
  const badges = toolLabelBadges(document, kind)
  const names = new Map(badges.map((badge) => [badge.key, badge.name]))
  return {
    state: { value: text || typeText, mixed: false },
    badges,
    result: (typed) => labelTextPlain(typed, (key) => names.get(key)),
    ...(type
      ? {
          override: {
            state: text && text !== typeText ? ('all' as const) : ('none' as const),
            label: 'Label',
            field: MARKUP_TYPE_RESET_FIELD,
            value: 'labelText',
          },
        }
      : {}),
  }
}

/** What a run gives `toolLabelStatusField`. */
export interface PdfToolLabelRun {
  /** The label font shown: the new markups' own, else their type's. */
  font: PdfLabelFont | undefined
  /** The font set in the bar during the run, or null. */
  setFont: { font: PdfLabelFont | undefined } | null
  /** The run's text (`runLabelTextOf`). */
  text: string | undefined
  /** The type the new markups follow. */
  followed: PdfMarkupType | undefined
  /** The run brings its own style (Create Similar): the font is no type's to reset to. */
  runStyled: boolean
  /** The style the run draws with: the label's color follows its line. */
  style: PdfMarkupStyle | undefined
}

/**
 * The Label button of `kind`'s tool: the font shown, marked while a picked type's run sets a font
 * of its own, and the run's text over the type it follows (BP8). No rotation: that is a selection's
 * alone.
 */
export function toolLabelStatusField(
  document: PdfDocument | null,
  kind: PdfMarkupKind,
  run: PdfToolLabelRun,
): PdfToolStatusField {
  const type = run.runStyled ? undefined : run.followed
  const own =
    !!type &&
    !!run.setFont &&
    JSON.stringify(normalLabelFont(run.setFont.font) ?? null) !==
      JSON.stringify(normalLabelFont(type.labelFont) ?? null)
  return labelStatusField(labelFontStatesOf(run.font), {
    lineColor: run.style?.strokeColor ?? run.style?.fillColor ?? null,
    ...(document ? { text: toolLabelText(document, kind, run.text, run.followed) } : {}),
    ...(type
      ? {
          override: {
            state: own ? 'all' : 'none',
            label: 'Label font',
            field: MARKUP_TYPE_RESET_FIELD,
            value: 'labelFont',
          },
        }
      : {}),
  })
}
