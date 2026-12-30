/**
 * The rich text format bar shared by Auxx PDF and Auxx Builder (first built for the PDF app,
 * pdf-rich-text.md "Editing" → "Format bar", RT-f): while a rich text editor is open, the amber
 * action bar shows it in place of the tool's prompt. Row 1: the title, the session's Undo and Redo
 * (the editor's own history), Cancel (Escape) and Accept (⌘/Ctrl Enter). Row 2: the common
 * controls, Bold, Italic, Underline, Strikethrough, superscript, subscript, alignment (with
 * Justify), bullets, numbering, outdent, indent, line spacing and the symbol picker, with slots
 * where each app adds its own (`RichTextFormatSlots`): the PDF adds family, size, colour, highlight
 * and its format painter (`src/pdf/app/pdf-text-format-bar.tsx`).
 *
 * Every control applies to the selection, or to the typing format at the cursor, through the open
 * editor's handle, and shows the values there, Mixed where the selection differs. The bar is a
 * format region (`richTextFormatScopeProps`): pressing its buttons keeps the editor's focus and
 * selection, and only focus leaving for somewhere else commits the edit.
 */
import {
  Bold,
  Italic,
  List,
  ListIndentDecrease,
  ListIndentIncrease,
  ListOrdered,
  Omega,
  Strikethrough,
  Subscript,
  Superscript,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  Underline,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { RICH_TEXT_SYMBOLS } from '../geometry/text-fonts'
import { RICH_TEXT_LIMITS, type RichTextAlign } from '../model/rich-text'
import { ActionBarField } from '../shell/ui/action-bar-field'
import {
  ActionBarButton,
  EditorActionStatus,
  SESSION_ACCEPT_SHORTCUT,
} from '../shell/ui/editor-action-status'
import { Popover, PopoverContent, PopoverTrigger } from './components/popover'
import { FieldInputAdapter } from './field-input-adapter'
import { fontBoldUnavailableReason } from '../geometry/font-family-options'
import { MIXED_PLACEHOLDER } from './measurement-field'
import type { RichFlagKey, RichTextFormat } from './rich-text-commands'
import type { RichTextEditorHandle } from './rich-text-editor'
import {
  richTextFormatScopeProps,
  useActiveRichTextEditor,
  useRichTextFormat,
} from './rich-text-field'

/** Class of a number field in the bar (Size, Line spacing): room for a count and its unit. */
export const RICH_TEXT_FORMAT_NUMBER_CLASS = 'rich-text-format-number'

/** Line spacing as typed: a multiple of the font's line height. */
export const RICH_TEXT_LINE_SPACING_LIMITS = Object.freeze({
  min: RICH_TEXT_LIMITS.minLineSpacing,
  max: RICH_TEXT_LIMITS.maxLineSpacing,
  step: 0.05,
})

const FLAGS: readonly { key: RichFlagKey; label: string; keys: string; icon: ReactNode }[] = [
  { key: 'bold', label: 'Bold', keys: '⌘/Ctrl B', icon: <Bold /> },
  { key: 'italic', label: 'Italic', keys: '⌘/Ctrl I', icon: <Italic /> },
  { key: 'underline', label: 'Underline', keys: '⌘/Ctrl U', icon: <Underline /> },
  { key: 'strike', label: 'Strikethrough', keys: '⇧⌘/Ctrl X', icon: <Strikethrough /> },
]

const ALIGNMENTS: readonly { value: RichTextAlign; label: string; icon: ReactNode }[] = [
  { value: 'left', label: 'Align left', icon: <TextAlignStart /> },
  { value: 'center', label: 'Align center', icon: <TextAlignCenter /> },
  { value: 'right', label: 'Align right', icon: <TextAlignEnd /> },
  { value: 'justify', label: 'Justify', icon: <TextAlignJustify /> },
]

/** One value of the format at the selection: the value, or Mixed. */
const formatState = <T,>(value: T | 'mixed') =>
  value === 'mixed' ? { value: undefined, mixed: true } : { value, mixed: false }

/** `aria-pressed` of a toggle: on, off or Mixed (`ActionBarButton` props). */
export const richTextPressedOf = (value: boolean | 'mixed') =>
  value === 'mixed' ? ({ 'aria-pressed': 'mixed' } as const) : { pressed: value }

/** A small swatch under a bar icon (text colour, highlight). */
export function RichTextSwatchIcon({ icon, background }: { icon: ReactNode; background: string }) {
  return (
    <span className="relative flex size-4 items-center justify-center" aria-hidden="true">
      {icon}
      <span
        className="absolute inset-x-0 -bottom-1 h-1 rounded-sm border border-primary-300"
        style={{ background }}
      />
    </span>
  )
}

/** The symbols every bundled family draws (`RICH_TEXT_SYMBOLS` by default), typed at the cursor. */
export function RichTextSymbolPicker({
  onPick,
  symbols = RICH_TEXT_SYMBOLS,
}: {
  onPick: (symbol: string) => void
  symbols?: readonly string[]
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ActionBarButton iconOnly label="Insert symbol" icon={<Omega />} />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto p-2"
        aria-label="Symbols"
        data-rich-text-format="true"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <div role="group" aria-label="Symbols" className="grid grid-cols-6 gap-1">
          {symbols.map((symbol) => (
            <button
              key={symbol}
              type="button"
              aria-label={`Insert ${symbol}`}
              title={symbol}
              className="flex size-7 items-center justify-center rounded-md text-sm hover:bg-primary-200 focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-info"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setOpen(false)
                onPick(symbol)
              }}
            >
              {symbol}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * Where an app adds its own controls to row 2, in order:
 * `leading` · Character group [B I U S `character` x² x₂] · Alignment · Lists · Line spacing ·
 * `paragraph` · Symbols · `trailing`.
 */
export interface RichTextFormatSlots {
  /** Before the Character group (PDF: family and size). */
  leading?: ReactNode
  /** In the Character group after Strikethrough (PDF: text colour and highlight). */
  character?: ReactNode
  /** After Line spacing, before the symbol picker. */
  paragraph?: ReactNode
  /** After the symbol picker (PDF: the format painter and its error). */
  trailing?: ReactNode
}

export interface RichTextFormatControlsProps extends RichTextFormatSlots {
  editor: RichTextEditorHandle
  format: RichTextFormat
  /** The symbol picker's list; absent: `RICH_TEXT_SYMBOLS`. */
  symbols?: readonly string[]
}

/** The controls of row 2 over `format`, applied through `editor`, with the app's slots. */
export function RichTextFormatControls({
  editor,
  format,
  symbols,
  leading,
  character,
  paragraph,
  trailing,
}: RichTextFormatControlsProps) {
  const lineSpacing = formatState(format.lineSpacing)
  const list = format.list
  // A family without bold (FNTQ5): Bold says why it is unavailable; saved bold stays as it is.
  const noBold = fontBoldUnavailableReason(format.family)
  return (
    <>
      {leading}
      <div className="editor-action-status-group" role="group" aria-label="Character">
        {FLAGS.map((flag) => (
          <ActionBarButton
            key={flag.key}
            iconOnly
            label={flag.label}
            tooltip={`${flag.label} (${flag.keys})`}
            icon={flag.icon}
            {...richTextPressedOf(format[flag.key])}
            {...(flag.key === 'bold' && noBold ? { disabledReason: noBold } : {})}
            onClick={() => editor.toggle(flag.key)}
          />
        ))}
        {character}
        <ActionBarButton
          iconOnly
          label="Superscript"
          tooltip="Superscript (⇧⌘/Ctrl .)"
          icon={<Superscript />}
          {...richTextPressedOf(format.script === 'mixed' ? 'mixed' : format.script === 'super')}
          onClick={() => editor.toggleScript('super')}
        />
        <ActionBarButton
          iconOnly
          label="Subscript"
          tooltip="Subscript (⇧⌘/Ctrl ,)"
          icon={<Subscript />}
          {...richTextPressedOf(format.script === 'mixed' ? 'mixed' : format.script === 'sub')}
          onClick={() => editor.toggleScript('sub')}
        />
      </div>
      <div className="editor-action-status-group" role="group" aria-label="Alignment">
        {ALIGNMENTS.map((align) => (
          <ActionBarButton
            key={align.value}
            iconOnly
            label={align.label}
            icon={align.icon}
            pressed={format.align === align.value}
            onClick={() => editor.setParagraph({ align: align.value })}
          />
        ))}
      </div>
      <div className="editor-action-status-group" role="group" aria-label="Lists">
        <ActionBarButton
          iconOnly
          label="Bullets"
          tooltip="Bullets (⇧⌘/Ctrl 8)"
          icon={<List />}
          {...richTextPressedOf(list === 'mixed' ? 'mixed' : list?.kind === 'bullet')}
          onClick={() => editor.toggleList('bullet')}
        />
        <ActionBarButton
          iconOnly
          label="Numbering"
          tooltip="Numbering (⇧⌘/Ctrl 7)"
          icon={<ListOrdered />}
          {...richTextPressedOf(list === 'mixed' ? 'mixed' : list?.kind === 'number')}
          onClick={() => editor.toggleList('number')}
        />
        <ActionBarButton
          iconOnly
          label="Outdent"
          tooltip="Outdent (⇧Tab)"
          icon={<ListIndentDecrease />}
          disabled={list === null || (list !== 'mixed' && list.level === 0)}
          onClick={() => editor.shiftListLevel(-1)}
        />
        <ActionBarButton
          iconOnly
          label="Indent"
          tooltip="Indent (Tab)"
          icon={<ListIndentIncrease />}
          disabled={list === null || (list !== 'mixed' && list.level === 2)}
          onClick={() => editor.shiftListLevel(1)}
        />
      </div>
      <ActionBarField label="Line spacing" width="count" className={RICH_TEXT_FORMAT_NUMBER_CLASS}>
        <FieldInputAdapter
          kind="number"
          aria-label="Line spacing"
          value={lineSpacing.mixed ? undefined : lineSpacing.value}
          {...(lineSpacing.mixed ? { placeholder: MIXED_PLACEHOLDER } : {})}
          min={RICH_TEXT_LINE_SPACING_LIMITS.min}
          max={RICH_TEXT_LINE_SPACING_LIMITS.max}
          step={RICH_TEXT_LINE_SPACING_LIMITS.step}
          unit="×"
          onValueChange={(next) => {
            if (next === undefined || (!lineSpacing.mixed && next === lineSpacing.value)) return
            editor.setParagraph({ lineSpacing: next })
          }}
        />
      </ActionBarField>
      {paragraph}
      <RichTextSymbolPicker
        onPick={(symbol) => editor.insertSymbol(symbol)}
        {...(symbols ? { symbols } : {})}
      />
      {trailing}
    </>
  )
}

export interface RichTextFormatBarProps {
  editor: RichTextEditorHandle
  /**
   * Row 2 for the current format. Absent: the common controls alone. An app passes a component
   * rendering `RichTextFormatControls` with its slots, or something else in their place (another
   * bar for a selected reference, say).
   */
  renderControls?: (format: RichTextFormat, editor: RichTextEditorHandle) => ReactNode
  /** The bar's class (styles and tests); default `rich-text-format-bar`. */
  className?: string
  /** Row 1's title; default "Edit text". */
  title?: string
  /** Row 1's description; default "Format the selected text". */
  description?: string
}

/** The format bar of an open rich text editor (`useActiveRichTextEditor`). */
export function RichTextFormatBar({
  editor,
  renderControls,
  className = 'rich-text-format-bar',
  title = 'Edit text',
  description = 'Format the selected text',
}: RichTextFormatBarProps) {
  const format = useRichTextFormat(editor)
  if (!format) return null
  return (
    <EditorActionStatus
      aria-label="Text format"
      className={className}
      rootProps={richTextFormatScopeProps(editor)}
      title={title}
      description={description}
      undo={{ label: 'Undo text edit', onClick: editor.undo, disabled: false }}
      redo={{ label: 'Redo text edit', onClick: editor.redo, disabled: false }}
      cancel={{ label: 'Cancel text edit', onClick: editor.cancel }}
      accept={{
        label: 'Accept text',
        onClick: editor.commit,
        shortcut: SESSION_ACCEPT_SHORTCUT,
      }}
      options={
        renderControls ? (
          renderControls(format, editor)
        ) : (
          <RichTextFormatControls editor={editor} format={format} />
        )
      }
    />
  )
}

/**
 * `bar(editor)` while a rich text editor is open, else `children` (the bar otherwise shown). Only
 * this slot follows the editor opening and closing, so focusing a text field does not render the
 * whole app.
 */
export function RichTextFormatBarOr({
  children,
  bar,
}: {
  children: ReactNode
  bar: (editor: RichTextEditorHandle) => ReactNode
}) {
  const editor = useActiveRichTextEditor()
  return editor ? bar(editor) : children
}
