/**
 * The Inspector's Note section, under the header for notes and text markups that carry a note:
 *
 * - **Text** (one markup only): the note's formatted text; a click opens it in the rich text field
 *   (`RichTextField`), which commits on blur or ⌘/Ctrl Enter (a note's through
 *   `setMarkupContentMutation`, a text markup's note's through `setAttachedNoteContentMutation`)
 *   and cancels on Escape. While it is open the Text section and the format bar edit the selected
 *   characters through the editor's handle.
 *   It takes the section's whole width, without a label, on the popup's paper in the note's colors.
 * - **Icon** (notes only): the select with each icon drawn (`NoteIconSample`), then the markup's
 *   appearance rows (`children`: its color and opacity, which have no Appearance section here).
 * - **Popup:** Open, Color, and Width and Height in a closed Popup size group, edited together over
 *   every selected note, in the app's paper units.
 *
 * A text markup without a note shows Add note instead; one with a note ends with Remove note.
 */
import { Plus, Trash2 } from 'lucide-react'
import { TEXT_FONT_FILES } from '../../geometry/text-fonts'
import { type ReactNode, useState } from 'react'
import { Button } from '../../ui/components/button'
import { ScrollArea } from '../../ui/components/scroll-area'
import { Switch } from '../../ui/components/switch'
import { FieldPanelRow } from '../../ui/field-panel'
import { FieldPanelGroup } from '../../ui/field-panel-group'
import { InspectorSection } from '../../ui/inspector-section'
import { RichTextField } from '../../ui/rich-text-field'
import { setMarkupContentMutation, updateMarkupsMutation } from '../commands/markups'
import {
  addAttachedNoteMutation,
  MIN_NOTE_POPUP_MM,
  removeAttachedNoteMutation,
  setAttachedNoteContentMutation,
  setNotePopupsMutation,
} from '../commands/note-edits'
import { richTextPlain, PDF_NOTE_ICONS, type PdfNoteIcon } from '../model/note'
import type { PdfRichText } from '../model/markup'
import { NOTE_ICON_LABELS } from '../tools/note-bar-fields'
import { type PdfFieldOption, PdfColorField, PdfSelectField } from './fields'
import { PdfPaperLengthField } from './paper-length-field'
import { NoteIconSample } from './note-icon-sample'
import type { PdfNoteFieldStates } from './note-fields'
import type { PdfRunCommand } from './run-command'
import { setNotePopupsOpenMutation } from '../commands/note-popups'

/** The Icon select's options, each icon drawn beside its name (the Inspector, the Types dialog). */
export const NOTE_ICON_OPTIONS: PdfFieldOption<PdfNoteIcon>[] = PDF_NOTE_ICONS.map((icon) => ({
  value: icon,
  label: NOTE_ICON_LABELS[icon],
  sample: <NoteIconSample icon={icon} size={14} />,
}))

/** The largest popup side the Inspector takes, mm (an A0 sheet's long side). */
const MAX_POPUP_MM = 1189

/** The text field's type size, px (the Inspector's). */
const FIELD_PX = 12

export interface PdfNoteSectionProps {
  fields: PdfNoteFieldStates
  readOnly: boolean
  run: PdfRunCommand
  /**
   * A command without an undo step (`NOTE_POPUP_OPEN_COMMIT`): the Open switch; absent: `run`.
   */
  runWithoutUndo?: PdfRunCommand
  /** The text field opened or closed (the Inspector then hands its editor to the Text section). */
  onEditing?: (markupId: string | null) => void
  /** Rows after Icon: the markup's appearance (`markup-inspector.tsx`). */
  children?: ReactNode
}

function NoteTextField({
  text,
  popupColor,
  readOnly,
  run,
  onEditing,
}: {
  text: NonNullable<PdfNoteFieldStates['text']>
  /** The popup's paper, behind the text as on the page (undefined: Mixed or none). */
  popupColor: string | undefined
  readOnly: boolean
  run: PdfRunCommand
  onEditing?: (markupId: string | null) => void
}) {
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const close = () => {
    setEditing(false)
    onEditing?.(null)
  }
  const commit = (content: PdfRichText) => {
    close()
    if (JSON.stringify(content) === JSON.stringify(text.content)) return
    setError(
      run(
        text.kind === 'note'
          ? setMarkupContentMutation(text.markupId, content)
          : setAttachedNoteContentMutation(text.markupId, content),
      ),
    )
  }
  // The preview and the editor share one box (120 px, scrolling) and one face, so clicking in
  // doesn't move a line.
  const files = TEXT_FONT_FILES[text.font.family]
  const look = {
    fontSize: FIELD_PX,
    color: text.font.color,
    width: '100%',
    textAlign: text.font.align,
    lineHeight: text.font.lineSpacing,
    fontFamily: `"Auxx ${files.name}", ${files.generic}`,
    outline: 'none',
  } as const
  const plain = richTextPlain(text.content)
  return (
    <div className="flex w-full min-w-0 flex-col gap-1 px-1 py-1.5">
      <ScrollArea
        className="min-w-0 rounded border border-input focus-within:border-ring"
        viewportClassName="h-[120px]"
        scrollbarClassName="my-1 mr-0.5 w-1"
        noFade
      >
        <div
          data-pdf-note-text-field={editing ? '' : undefined}
          className="flex min-h-[118px] flex-1 flex-col p-1.5"
          style={{ background: popupColor }}
        >
          {editing ? (
            <RichTextField
              value={text.content}
              autoFocus
              label="Note text"
              style={look}
              defaults={text.font}
              onChange={() => {}}
              onCommit={commit}
              onCancel={close}
            />
          ) : (
            <button
              type="button"
              aria-label="Note text"
              data-pdf-note-text=""
              disabled={readOnly}
              title="Click to edit; ⌘/Ctrl Enter or a click outside keeps it, Escape discards."
              className="flex min-w-0 flex-1 cursor-text flex-col items-stretch justify-start self-stretch whitespace-pre-wrap disabled:cursor-default"
              style={look}
              onClick={() => {
                setEditing(true)
                onEditing?.(text.markupId)
              }}
            >
              {plain || <span className="opacity-50">No text</span>}
            </button>
          )}
        </div>
      </ScrollArea>
      {error && (
        <p role="alert" className="error text-xs">
          {error}
        </p>
      )}
    </div>
  )
}

export function PdfNoteSection(props: PdfNoteSectionProps) {
  const { fields, readOnly, run, onEditing } = props
  const [error, setError] = useState<string | null>(null)
  const { ids, text } = fields
  const style = (patch: { noteIcon?: PdfNoteIcon; popupColor?: string }) =>
    run(updateMarkupsMutation(ids, { style: patch }))
  return (
    <InspectorSection title="Note">
      {text && (
        <NoteTextField
          // A saved change (the page's editor, Undo) restarts the field from the saved text.
          key={`${text.markupId}:${text.modifiedAt}`}
          text={text}
          popupColor={fields.popupColor.mixed ? undefined : fields.popupColor.value}
          readOnly={readOnly}
          run={run}
          {...(onEditing ? { onEditing } : {})}
        />
      )}
      {fields.icon && (
        <PdfSelectField
          label="Icon"
          description="The icon the note draws on the page, in its color."
          state={fields.icon as { value: PdfNoteIcon | undefined; mixed: boolean }}
          options={NOTE_ICON_OPTIONS}
          disabled={readOnly}
          onCommit={(noteIcon) => style({ noteIcon })}
        />
      )}
      {props.children}
      <FieldPanelRow
        title="Open"
        description="Whether the note's popup shows on the page."
        error={error}
      >
        <div className="flex min-w-0 items-center px-1">
          <Switch
            aria-label="Popup open"
            disabled={readOnly}
            checked={!fields.open.mixed && !!fields.open.value}
            data-mixed={fields.open.mixed || undefined}
            onCheckedChange={(open) =>
              // Opening and closing is saved without an undo step.
              setError(
                (props.runWithoutUndo ?? run)(
                  setNotePopupsOpenMutation({ kind: 'markups', ids }, open),
                ),
              )
            }
          />
        </div>
      </FieldPanelRow>
      <PdfColorField
        label="Popup color"
        description="The paper of the popup; its title bar takes the note's color."
        state={fields.popupColor}
        disabled={readOnly}
        onCommit={(popupColor) => (popupColor ? style({ popupColor }) : null)}
      />
      <FieldPanelGroup title="Popup size" stateId="Note popup size">
        <PdfPaperLengthField
          label="Popup width"
          state={fields.widthMm}
          min={MIN_NOTE_POPUP_MM}
          max={MAX_POPUP_MM}
          disabled={readOnly}
          onCommit={(widthMm) => run(setNotePopupsMutation(ids, { widthMm }))}
        />
        <PdfPaperLengthField
          label="Popup height"
          state={fields.heightMm}
          min={MIN_NOTE_POPUP_MM}
          max={MAX_POPUP_MM}
          disabled={readOnly}
          onCommit={(heightMm) => run(setNotePopupsMutation(ids, { heightMm }))}
        />
      </FieldPanelGroup>
      {fields.removable && (
        <FieldPanelRow title="" description="Take the note away and keep the text markup.">
          <Button
            variant="ghost"
            size="xs"
            data-testid="pdf-remove-note"
            disabled={readOnly}
            onClick={() => run(removeAttachedNoteMutation(fields.removable!))}
          >
            <Trash2 />
            Remove note
          </Button>
        </FieldPanelRow>
      )}
    </InspectorSection>
  )
}

/** Add note for one text markup without a note (N17): an empty note, its popup open. */
export function PdfAddNoteSection({
  markupId,
  readOnly,
  run,
}: {
  markupId: string
  readOnly: boolean
  run: PdfRunCommand
}) {
  return (
    <InspectorSection title="Note">
      <FieldPanelRow title="" description="Give the text markup a note with its own popup.">
        <Button
          variant="ghost"
          size="xs"
          data-testid="pdf-add-note"
          disabled={readOnly}
          onClick={() => run(addAttachedNoteMutation(markupId, { open: true }))}
        >
          <Plus />
          Add note
        </Button>
      </FieldPanelRow>
    </InspectorSection>
  )
}
