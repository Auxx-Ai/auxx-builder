/**
 * The action bars' **Label** button (`PdfLabelStatusField`): the Label row's reading
 * (`PdfLabelPill`: the "A" in the label's color over its background, then the label as it reads) in
 * a bar field's box, as the bar's selects (LB31), with the type's override mark leading it, opening
 * the same editor as the Inspector's row (`PdfLabelEditor`: the text where the bar can write it,
 * then the look's toolbar), and a footer with Reset to type while a typed markup owns either.
 *
 * Each change commits on its own (`onCommitText`, `onCommitFont`), so a Mixed selection keeps the
 * other parts of each markup.
 */
import type React from 'react'
import { useState } from 'react'
import { ActionBarField } from '../../shell/ui/action-bar-field'
import { AnchoredCardFooter } from '../../ui/components/anchored-card'
import { Button } from '../../ui/components/button'
import { OverrideDot } from '../../ui/components/override-dot'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/components/popover'
import { MIXED_PLACEHOLDER } from '../../ui/measurement-field'
import { FOLLOW_LINE_LABEL, type PdfLabelFontFieldStates } from '../markup-types/label-font-fields'
import type { PdfLabelFontPatch } from '../model/label-font'
import type { PdfLabelFieldBadge } from '../measure/label-preview'
import type { PdfRowOverride } from './fields'
import {
  PDF_LABEL_POPOVER_CLASS,
  PdfLabelEditor,
  type PdfLabelLook,
  PdfLabelPill,
  type PdfLabelLeaderChoice,
  type PdfLabelRotation,
  keepForPicker,
  labelPopoverOpenFocus,
  useLabelDraft,
} from './label-row'

/** An override mark over the bar's Label (`PdfRowOverride` without its row). */
type Mark = NonNullable<PdfRowOverride>

export interface PdfLabelBarFieldProps {
  label?: string
  font: PdfLabelFontFieldStates
  /** The label text; absent where the bar can't write it. */
  text?: {
    state: { value: string | undefined; mixed: boolean }
    badges: readonly PdfLabelFieldBadge[]
    result(text: string): string
    override?: Mark
  }
  /** The mark of the chain field `labelFont`. */
  override?: Mark
  /** The color the "A" shows while the label follows the line. */
  lineColor?: string
  disabled?: boolean
  onCommitText(text: string): string | null
  onCommitFont(patch: PdfLabelFontPatch): string | null
  /** The label's own turn (a selection's; not a drawing tool's). */
  rotation?: PdfLabelRotation
  leader?: PdfLabelLeaderChoice
  /** Reset to type of every own field the popover shows (the footer and the button's mark). */
  onResetAll?(): void
}

const markState = (mark: Mark | undefined): 'all' | 'some' | 'none' =>
  mark?.active ? 'all' : mark?.some ? 'some' : 'none'

/** The marks' combined state: own where either is own. */
export function labelBarMarkState(marks: readonly (Mark | undefined)[]): 'all' | 'some' | 'none' {
  const states = marks.map(markState)
  return states.includes('all') ? 'all' : states.includes('some') ? 'some' : 'none'
}

export function PdfLabelBarField({
  label = 'Label',
  font,
  text,
  override,
  lineColor,
  disabled,
  onCommitText,
  onCommitFont,
  rotation,
  leader,
  onResetAll,
}: PdfLabelBarFieldProps) {
  const [open, setOpen] = useState(false)
  const marks = [text?.override, override]
  const anyMark = marks.some(Boolean)
  const state = labelBarMarkState(marks)
  const resetDisabled = marks.some((mark) => mark?.disabled)
  const look: PdfLabelLook = {
    ...font,
    colorNone: FOLLOW_LINE_LABEL,
    ...(lineColor ? { noneColor: lineColor } : {}),
  }
  const pillText = text && { state: text.state, badges: text.badges, result: text.result }
  const draft = useLabelDraft(pillText, onCommitText)
  const summary = text
    ? text.state.mixed
      ? MIXED_PLACEHOLDER
      : text.result(text.state.value ?? '') || 'No label'
    : label
  return (
    <div role="group" aria-label={label} className="editor-action-status-group relative">
      {/* The bar has no label column: the mark leads the button, as a compound row's. */}
      {anyMark && onResetAll && (
        <OverrideDot
          state={state}
          label={label}
          from="type"
          disabled={resetDisabled}
          onReset={onResetAll}
          className="self-center"
        />
      )}
      <ActionBarField
        width="select"
        style={{ '--action-bar-field-width': '164px' } as React.CSSProperties}
        data-pdf-label-bar-field=""
      >
        <Popover
          open={open}
          onOpenChange={(next) => {
            if (!next) draft.flush()
            setOpen(next)
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={label}
              aria-expanded={open}
              title={summary}
              disabled={disabled}
              data-pdf-label-trigger=""
              className="min-w-0 cursor-pointer outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-info disabled:cursor-default disabled:opacity-60"
            >
              <PdfLabelPill
                bar
                {...(pillText ? { text: pillText } : {})}
                look={look}
                placeholder={label}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className={PDF_LABEL_POPOVER_CLASS}
            data-pdf-label-popover=""
            onOpenAutoFocus={labelPopoverOpenFocus(!!text)}
            // Escape drops the edit (the field's own Escape), not commits it on close.
            onEscapeKeyDown={() => draft.onDraft(null)}
            // The text's value picker is its own popover: picking from it stays in the editor.
            onInteractOutside={keepForPicker}
          >
            <PdfLabelEditor
              {...(pillText ? { text: pillText } : {})}
              look={look}
              {...(rotation ? { rotation } : {})}
              {...(leader ? { leader } : {})}
              disabled={disabled}
              onCommitText={onCommitText}
              onCommitLook={onCommitFont}
              onDraft={draft.onDraft}
              onClose={() => {
                draft.flush()
                setOpen(false)
              }}
            />
            {anyMark && onResetAll && state !== 'none' && (
              <AnchoredCardFooter>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={resetDisabled}
                  data-pdf-label-reset=""
                  onClick={onResetAll}
                >
                  Reset to type
                </Button>
              </AnchoredCardFooter>
            )}
          </PopoverContent>
        </Popover>
      </ActionBarField>
    </div>
  )
}
