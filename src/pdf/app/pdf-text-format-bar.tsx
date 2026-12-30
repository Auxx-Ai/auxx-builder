/**
 * The PDF app's format bar ("Editing" → "Format bar"; RT-f): the shared rich text format bar
 * (`src/ui/rich-text-format-bar.tsx`) with the PDF's own controls in its slots: family and size
 * before the Character group, text colour and highlight in it after Strikethrough, and the format
 * painter after the symbol picker.
 */
import { Highlighter, Paintbrush } from 'lucide-react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { ActionBarField } from '../../shell/ui/action-bar-field'
import { ActionBarButton } from '../../shell/ui/editor-action-status'
import { FontFamilySelect } from '../../ui/font-family-select'
import type { RichTextFormat } from '../../ui/rich-text-commands'
import type { RichTextEditorHandle } from '../../ui/rich-text-editor'
import {
  RICH_TEXT_FORMAT_NUMBER_CLASS,
  RichTextFormatBar,
  RichTextFormatBarOr,
  RichTextFormatControls,
  RichTextSwatchIcon,
} from '../../ui/rich-text-format-bar'
import { usePdfFormatPainter, pdfFormatPainter } from '../edit/format-painter'
import { PdfColorPopover, swatchBackground } from '../inspector/fields'
import { MAX_FONT_SIZE_PT } from '../inspector/markup-fields'
import { PdfPointsInput } from '../inspector/paper-length-field'
import { matchSampleOfText } from '../selection-bar'
import { formatSampleOfEditor, formatState, paintEditorSelection } from '../inspector/text-format'

/** The controls of row 2 over `format`, applied through `editor`: the shared ones and the PDF's. */
export function PdfTextFormatControls({
  editor,
  format,
}: {
  editor: RichTextEditorHandle
  format: RichTextFormat
}) {
  const painter = usePdfFormatPainter()
  const [error, setError] = useState<string | null>(null)
  // A select hands the focus back to its trigger after it closes: the editor takes it after that.
  const refocus = () => setTimeout(() => editor.focus(), 0)
  const family = formatState(format.family)
  const size = formatState(format.sizePt)
  return (
    <RichTextFormatControls
      editor={editor}
      format={format}
      leading={
        <>
          <ActionBarField label="Font" width="select">
            <FontFamilySelect
              aria-label="Font"
              value={family.value}
              mixed={family.mixed}
              onValueChange={(value) => {
                editor.setRunValue('family', value)
                refocus()
              }}
            />
          </ActionBarField>
          <ActionBarField label="Size" width="count" className={RICH_TEXT_FORMAT_NUMBER_CLASS}>
            <PdfPointsInput
              label="Size"
              state={size}
              min={1}
              max={MAX_FONT_SIZE_PT}
              onCommit={(next) => {
                editor.setRunValue('sizePt', next)
                return null
              }}
            />
          </ActionBarField>
        </>
      }
      character={
        <>
          <PdfColorPopover
            label="Text color"
            state={formatState(format.color)}
            triggerClassName="size-6 shrink-0 p-0"
            onCommit={(next) => {
              if (next) editor.setRunValue('color', next)
              return null
            }}
            onError={setError}
          >
            {() => (
              <RichTextSwatchIcon
                icon={<span className="text-xs leading-none font-semibold">A</span>}
                background={swatchBackground(formatState(format.color))}
              />
            )}
          </PdfColorPopover>
          <PdfColorPopover
            label="Highlight"
            state={formatState(format.highlight)}
            allowNone
            triggerClassName="size-6 shrink-0 p-0"
            onCommit={(next) => {
              editor.setRunValue('highlight', next ?? undefined)
              return null
            }}
            onError={setError}
          >
            {() => (
              <RichTextSwatchIcon
                icon={<Highlighter className="size-3.5" />}
                background={swatchBackground(formatState(format.highlight))}
              />
            )}
          </PdfColorPopover>
        </>
      }
      trailing={
        <>
          <ActionBarButton
            iconOnly
            label="Format painter"
            tooltip={
              painter.sample?.text
                ? 'Format painter: apply the picked-up format to the selection (MP)'
                : 'Format painter: pick up the format at the cursor (MP)'
            }
            icon={<Paintbrush />}
            pressed={!!painter.sample?.text}
            onClick={() => {
              if (painter.sample?.text) paintEditorSelection(editor, painter.sample.text)
              else pdfFormatPainter().pick(matchSampleOfText(formatSampleOfEditor(editor.format())))
            }}
          />
          {error && (
            <span role="alert" className="editor-action-status-error">
              {error}
            </span>
          )}
        </>
      }
    />
  )
}

/**
 * The format bar of the open text editor in place of `children` (the bar otherwise shown). Only
 * this slot follows the editor opening and closing, so focusing a text field does not render the
 * whole app.
 */
export function PdfTextFormatBarOr({ children }: { children: ReactNode }) {
  return (
    <RichTextFormatBarOr bar={(editor) => <PdfTextFormatBar editor={editor} />}>
      {children}
    </RichTextFormatBarOr>
  )
}

/** The format bar of the open text editor (`useActiveRichTextEditor`). */
export function PdfTextFormatBar({ editor }: { editor: RichTextEditorHandle }) {
  return (
    <RichTextFormatBar
      editor={editor}
      className="pdf-text-format-bar"
      renderControls={(format) => <PdfTextFormatControls editor={editor} format={format} />}
    />
  )
}
