/**
 * The Inspector's Text section of text boxes and callouts ("Editing" → "Inspector"; RT-f): the
 * style row (Bold, Italic, Underline, Strikethrough, color, size; Underline and Strikethrough
 * joined it in pdf-selection-bar.md), Family, Alignment (with Justify), Line spacing, then the
 * box's Fit, Vertical alignment and Padding.
 *
 * - **Only selected:** the character and paragraph fields write the whole-markup font
 *   (`style.font`), one undoable command over every selected markup; Font, size, Bold, Italic,
 *   Underline and Strikethrough on the whole markup also clear those run values and a Grow box is
 *   refit (`applyMarkupFont`).
 * - **While its text is being edited** (`editor`): they show the values at the cursor or over the
 *   selected characters (Mixed where they differ) and apply to them through the editor's handle;
 *   the section is a format region, so using it keeps the edit open.
 *
 * The box fields always write the markup (they are not character formatting).
 */
import type { PdfMarkupPatch } from '../commands/markups'
import { fontBoldUnavailableReason } from '../../geometry/font-family-options'
import type { RichTextEditorHandle } from '../../ui/rich-text-editor'
import { RichTextFormatScope, useRichTextFormat } from '../../ui/rich-text-field'
import { InspectorSection } from '../../ui/inspector-section'
import { FontFamilyField } from '../../ui/font-family-select'
import { PDF_TEXT_ALIGNMENTS, PDF_TEXT_VERTICAL_ALIGNMENTS } from '../model/markup'
import { picturedOptions } from './pictured-options'
import {
  type PdfFieldOption,
  PdfNumberField,
  type PdfRowOverride,
  PdfSelectField,
  PdfTextStyleField,
} from './fields'
import { PdfPointsField } from './paper-length-field'
import {
  MAX_FONT_SIZE_PT,
  type PdfFieldState,
  type PdfMarkupFieldStates,
  paddingPatch,
  paddingPt,
  TEXT_ALIGN_LABELS,
} from './markup-fields'
import {
  formatState,
  LINE_SPACING_LIMITS,
  MAX_TEXT_PADDING_PT,
  TEXT_FIT_OPTIONS,
  VERTICAL_ALIGN_LABELS,
} from './text-format'

/** The Alignment choices (also on a text box or callout type's page). */
export const TEXT_ALIGN_OPTIONS: PdfFieldOption<(typeof PDF_TEXT_ALIGNMENTS)[number]>[] =
  picturedOptions(PDF_TEXT_ALIGNMENTS, TEXT_ALIGN_LABELS, 'text-align')
/** The Vertical alignment choices with their tiles (also on a text box or callout type's page). */
export const VERTICAL_ALIGN_GALLERY_OPTIONS = picturedOptions(
  PDF_TEXT_VERTICAL_ALIGNMENTS,
  VERTICAL_ALIGN_LABELS,
  'text-vertical-align',
)

const mapped = <V, W>(state: PdfFieldState<V>, map: (value: V) => W): PdfFieldState<W> =>
  state.mixed || state.value === undefined
    ? { value: undefined, mixed: state.mixed }
    : { value: map(state.value), mixed: false }

export interface PdfTextSectionProps {
  fields: PdfMarkupFieldStates
  readOnly: boolean
  /** Writes one patch over the selected markups (one undoable command); returns the refusal. */
  write: (patch: PdfMarkupPatch) => string | null
  /** The open editor of the one selected markup's text, or null. */
  editor: RichTextEditorHandle | null
  /** The Text row's override mark while a selected markup follows a markup type (MT3). */
  override?: PdfRowOverride
  /** The Vertical alignment and Padding rows' marks (type fields). */
  verticalAlignOverride?: PdfRowOverride
  paddingOverride?: PdfRowOverride
}

/** Whether the selection has text fields (a text box or callout). */
export const hasTextFields = (fields: PdfMarkupFieldStates): boolean => !!fields.fontSizePt

export function PdfTextSection({
  fields,
  readOnly,
  write,
  editor,
  override,
  verticalAlignOverride,
  paddingOverride,
}: PdfTextSectionProps) {
  const format = useRichTextFormat(editor)
  const editing = editor && format ? { editor, format } : null
  // A select hands the focus back to its trigger as it closes: the editor takes it after that.
  const refocus = () => {
    if (editing) setTimeout(() => editing.editor.focus(), 0)
  }
  const font = <K extends string, V>(key: K, value: V) =>
    write({ style: { font: { [key]: value } } } as PdfMarkupPatch)
  const state = {
    family: editing ? formatState(editing.format.family) : fields.family,
    sizePt: editing ? formatState(editing.format.sizePt) : fields.fontSizePt,
    bold: editing ? formatState(editing.format.bold) : fields.bold,
    italic: editing ? formatState(editing.format.italic) : fields.italic,
    underline: editing ? formatState(editing.format.underline) : fields.underline,
    strike: editing ? formatState(editing.format.strike) : fields.strike,
    color: editing ? formatState(editing.format.color) : fields.fontColor,
    align: editing ? formatState(editing.format.align) : fields.align,
    lineSpacing: editing ? formatState(editing.format.lineSpacing) : fields.lineSpacing,
  }
  const body = (
    <InspectorSection title="Text">
      <PdfTextStyleField
        disabled={readOnly}
        {...(override ? { override } : {})}
        sizePt={state.sizePt}
        bold={state.bold}
        boldUnavailableReason={
          state.family && !state.family.mixed ? fontBoldUnavailableReason(state.family.value) : null
        }
        italic={state.italic}
        underline={state.underline}
        strike={state.strike}
        color={state.color}
        maxSizePt={MAX_FONT_SIZE_PT}
        onCommitSize={(sizePt) =>
          editing ? (editing.editor.setRunValue('sizePt', sizePt), null) : font('sizePt', sizePt)
        }
        onCommitBold={(bold) =>
          editing ? (editing.editor.setRunValue('bold', bold), null) : font('bold', bold)
        }
        onCommitItalic={(italic) =>
          editing ? (editing.editor.setRunValue('italic', italic), null) : font('italic', italic)
        }
        onCommitUnderline={(underline) =>
          editing
            ? (editing.editor.setRunValue('underline', underline), null)
            : font('underline', underline)
        }
        onCommitStrike={(strike) =>
          editing ? (editing.editor.setRunValue('strike', strike), null) : font('strike', strike)
        }
        onCommitColor={(color) =>
          editing ? (editing.editor.setRunValue('color', color), null) : font('color', color)
        }
      />
      {state.family && (
        <FontFamilyField
          label="Font"
          state={state.family}
          disabled={readOnly}
          onCommit={(family) => {
            if (!editing) return font('family', family)
            editing.editor.setRunValue('family', family)
            refocus()
            return null
          }}
        />
      )}
      {state.align && (
        <PdfSelectField
          label="Alignment"
          state={state.align}
          options={TEXT_ALIGN_OPTIONS}
          gallery={{ columns: 2 }}
          disabled={readOnly}
          onCommit={(align) => {
            if (!editing) return font('align', align)
            editing.editor.setParagraph({ align })
            refocus()
            return null
          }}
        />
      )}
      {state.lineSpacing && (
        <PdfNumberField
          label="Line spacing"
          description="A multiple of the font's line height."
          state={state.lineSpacing}
          unit="×"
          min={LINE_SPACING_LIMITS.min}
          max={LINE_SPACING_LIMITS.max}
          step={LINE_SPACING_LIMITS.step}
          disabled={readOnly}
          onCommit={(lineSpacing) =>
            editing
              ? (editing.editor.setParagraph({ lineSpacing }), null)
              : font('lineSpacing', lineSpacing)
          }
        />
      )}
      {fields.fit && (
        <PdfSelectField
          label="Fit"
          description="Grow to fit: the box grows with its text. Fixed: the box keeps its height and text past its bottom is cut off."
          state={fields.fit}
          options={TEXT_FIT_OPTIONS}
          disabled={readOnly}
          onCommit={(fit) => write({ geometry: { fit } })}
        />
      )}
      {fields.verticalAlign && (
        <PdfSelectField
          label="Vertical alignment"
          description="Where the text sits in a box taller than it."
          state={fields.verticalAlign}
          {...(verticalAlignOverride ? { override: verticalAlignOverride } : {})}
          options={VERTICAL_ALIGN_GALLERY_OPTIONS}
          gallery={{ columns: 3 }}
          disabled={readOnly}
          onCommit={(verticalAlign) => write({ geometry: { verticalAlign } })}
        />
      )}
      {fields.paddingMm && (
        <PdfPointsField
          label="Padding"
          description="Space between the box's edge and its text."
          state={mapped(fields.paddingMm, paddingPt)}
          {...(paddingOverride ? { override: paddingOverride } : {})}
          min={0}
          max={MAX_TEXT_PADDING_PT}
          disabled={readOnly}
          onCommit={(pt) => write(paddingPatch(pt))}
        />
      )}
    </InspectorSection>
  )
  return editing ? (
    <RichTextFormatScope handle={editing.editor} className="contents">
      {body}
    </RichTextFormatScope>
  ) : (
    body
  )
}
