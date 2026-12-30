/**
 * The T popover's content, for any labelled markup (dimensions, takeoff kinds, zones and the plain
 * kinds of LB8), on the anchored card's parts as every Label popover (LB30): since
 * dimension-labels-and-leaders.md DLB11 the shared `LabelEditor` (`src/ui/annotation-label/`) in
 * the PDF app's environment: the header with Close and the live result, a dimension label without
 * its value's warning band with Keep text and Add value (LB4), the Label field, the look's toolbar
 * (each change its own step), the rotation wheel with the leader menu (LB28, LB32), and a footer
 * with Value only (dimensions and takeoff kinds only) and Reset to type where either applies.
 *
 * Enter adds a line; ⌘/Ctrl Enter, Close or a click away commits the edit as one undo step (the host
 * calls `flush` when it closes the popover); Escape drops it (`onClose(true)`). `selectAll` opens
 * with the field focused and its text selected (⇧ L, DE13). Errors in `--destructive`.
 *
 * The host (`dimension-text-overlay.tsx`) owns the trigger, its place and the `PopoverContent`; it
 * gives the content `PDF_LABEL_POPOVER_CLASS` (no padding: the parts pad themselves).
 */
import { useRef, useState } from 'react'
import { AnchoredCardFooter } from '../../ui/components/anchored-card'
import { Button } from '../../ui/components/button'
import { LabelEditor } from '../../ui/annotation-label/label-editor'
import { LabelEnvironmentProvider } from '../../ui/annotation-label/label-environment'
import { addDimensionValueMutation, keepDimensionTextMutation } from '../commands/dimension-text'
import {
  resetMarkupsLabelMutation,
  setMarkupsLabelFontMutation,
  setMarkupsLabelMutation,
  valueOnlyLabelMutation,
} from '../commands/label'
import {
  labelLeaderState,
  labelRotationState,
  setLabelLeaderMutation,
  setLabelRotationMutation,
} from '../commands/label-position'
import { setMeasurementOverridesMutation } from '../commands/measurement-types'
import { labelFieldCommitText } from '../inspector/label-field-model'
import {
  PDF_LABEL_ENVIRONMENT,
  type PdfLabelLook,
  pdfLabelLeader,
  pdfLabelText,
} from '../inspector/label-row'
import { measurementFieldStates, measurementLabelLookPatch } from '../inspector/measurement-fields'
import type { PdfRunCommand } from '../inspector/run-command'
import {
  FOLLOW_LINE_LABEL,
  labelFontFieldStates,
  labelFontLook,
} from '../markup-types/label-font-fields'
import { labelFieldResult, labelFieldState } from '../measure/label-preview'
import type { PdfDocument } from '../model/document'
import type { PdfLabelFontPatch } from '../model/label-font'
import type { PdfMarkup } from '../model/markup'

export { labelPickerOpen } from '../../ui/annotation-label/label-editor'

export interface PdfLabelPopoverBodyProps {
  document: PdfDocument
  /** The one selected labelled markup (unlocked). */
  markup: PdfMarkup
  run: PdfRunCommand
  /** Opens with the field's text selected (⇧ L). */
  selectAll?: boolean
  /** Set to what closing commits (the draft not yet committed); the host calls it on close. */
  flush: { current: (() => void) | null }
  /** Closes the popover; `discard` drops the draft (Escape). */
  onClose(discard: boolean): void
}

/** The look of `markup`'s label, as the bars' and the Inspector's: its label font or text style. */
function labelLookOf(document: PdfDocument, markup: PdfMarkup): PdfLabelLook | null {
  const fonts = labelFontFieldStates([markup])
  if (fonts) return labelFontLook(fonts, markup, document)
  const fields = measurementFieldStates(document, [markup])
  if (!fields) return null
  const { value: stroke } = fields.strokeColor
  const line = stroke ?? fields.fillColor?.value
  return {
    family: fields.textFamily,
    sizePt: fields.textSizePt,
    bold: fields.textBold,
    italic: fields.textItalic,
    color: fields.textColor,
    colorNone: FOLLOW_LINE_LABEL,
    ...(line ? { noneColor: line } : {}),
    background: fields.textBackground,
  }
}

/** A footer button keeps the field's focus: its click decides what the draft becomes. */
const keepFocus = (event: { preventDefault(): void }) => event.preventDefault()

export function PdfLabelPopoverBody({
  document,
  markup,
  run,
  selectAll = false,
  flush,
  onClose,
}: PdfLabelPopoverBodyProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Reset to type and Value only start the field again on the new label.
  const [revision, setRevision] = useState(0)
  const discarded = useRef(false)
  const fields = labelFieldState(document, [markup])
  const latest = useRef({ draft, fields })
  latest.current = { draft, fields }
  if (!fields) return null
  const ids = [markup.id]
  const result = (text: string) => labelFieldResult(document, [markup], text)

  /** Writes `text` (one step) unless it changes nothing; answers the refusal or null. */
  const write = (text: string): string | null => {
    const current = latest.current.fields
    if (discarded.current || !current) return null
    const next = labelFieldCommitText(current.text, text)
    if (next === null) return null
    const refusal = run(setMarkupsLabelMutation(ids, next))
    setError(refusal)
    if (!refusal) {
      latest.current = {
        ...latest.current,
        draft: null,
        fields: { ...current, text: { value: next, mixed: false } },
      }
      setDraft(null)
    }
    return refusal
  }
  /** Commits the draft; true when nothing was refused. */
  const commitDraft = (): boolean => {
    const text = latest.current.draft
    return text === null || write(text) === null
  }
  flush.current = () => void commitDraft()
  const restart = (refusal: string | null) => {
    setError(refusal)
    if (refusal) return
    latest.current = { ...latest.current, draft: null }
    setDraft(null)
    setRevision((n) => n + 1)
  }
  const look = labelLookOf(document, markup)
  const commitLook = (patch: PdfLabelFontPatch) =>
    run(
      labelFontFieldStates([markup])
        ? setMarkupsLabelFontMutation(ids, patch)
        : setMeasurementOverridesMutation(ids, measurementLabelLookPatch(patch)),
    )
  // A typed markup's own font resets with its text, as the bar's Reset to type.
  const ownFont = !!markup.ownStyle?.includes('labelFont')
  const own = ownFont || (fields.own && fields.own.state !== 'none')
  const resetLabel = () =>
    restart(
      run((candidate, base) => {
        if (fields.own && fields.own.state !== 'none')
          resetMarkupsLabelMutation(ids)(candidate, base)
        if (ownFont) setMarkupsLabelFontMutation(ids, null)(candidate, base)
      }),
    )

  return (
    <div className="flex flex-col" data-label-popover="" data-dimension-text-popover="">
      <LabelEnvironmentProvider value={PDF_LABEL_ENVIRONMENT}>
        <LabelEditor
          key={revision}
          text={pdfLabelText({ state: fields.text, badges: fields.badges, result })}
          {...(look ? { look } : {})}
          rotation={{
            state: labelRotationState([markup]),
            onCommit: (degrees) => run(setLabelRotationMutation(ids, degrees)),
          }}
          leader={pdfLabelLeader({
            state: labelLeaderState([markup]),
            onCommit: (leader) => run(setLabelLeaderMutation(ids, leader)),
          })}
          {...(fields.stale
            ? {
                stale: {
                  message: fields.stale,
                  onKeepText: () => restart(run(keepDimensionTextMutation(ids))),
                  onAddValue: () => restart(run(addDimensionValueMutation(ids))),
                },
              }
            : {})}
          selectAll={selectAll}
          error={error}
          onCommitText={write}
          onCommitLook={commitLook}
          onDraft={(text) => {
            latest.current = { ...latest.current, draft: text }
            setDraft(text)
            setError(null)
          }}
          onCancel={() => {
            discarded.current = true
            onClose(true)
          }}
          onClose={() => {
            if (commitDraft()) onClose(false)
          }}
          onSubmit={() => {
            if (commitDraft()) onClose(false)
          }}
          footer={
            (own || fields.valueOnly) && (
              <AnchoredCardFooter>
                {fields.valueOnly && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onMouseDown={keepFocus}
                    data-label-popover-value-only=""
                    onClick={() => restart(run(valueOnlyLabelMutation(ids)))}
                  >
                    Value only
                  </Button>
                )}
                {own && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onMouseDown={keepFocus}
                    data-label-popover-reset=""
                    onClick={resetLabel}
                  >
                    Reset to {fields.own?.from ?? 'type'}
                  </Button>
                )}
              </AnchoredCardFooter>
            )
          }
        />
      </LabelEnvironmentProvider>
    </div>
  )
}
