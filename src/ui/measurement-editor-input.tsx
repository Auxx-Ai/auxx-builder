import { useState, type ReactNode } from 'react'
import { TouchNumericInput } from './touch-numeric-input'
import { isTouchPointer } from './lib/pointer-kind'
import type { useMeasurementField } from './use-measurement-field'

type MeasurementField = ReturnType<typeof useMeasurementField>

/**
 * The parts of a `useMeasurementField` result the editor input renders. `press` and `setText` are
 * what the touch bar and its keypad need; a field without them is always edited in place.
 */
export type MeasurementEditorField = Pick<MeasurementField, 'inputRef' | 'inputProps' | 'error'> &
  Partial<Pick<MeasurementField, 'press' | 'setText' | 'commitText' | 'advanceText' | 'canAdvance'>>

type TouchValueField = MeasurementEditorField & Pick<MeasurementField, 'press' | 'setText'>

/** What the editor shows in touch mode, where its field opens at the top of the viewport. */
export interface MeasurementEditorTouch {
  /** The viewport's canvas: the bar and the keypad mount in its `.scene-area`. */
  canvas: HTMLCanvasElement | null | undefined
  /** The badge's text, shown highlighted on the canvas while its field is open in the bar. */
  badge: ReactNode
  /** The keypad's keys: every key for a length, the digits, point and minus for an angle. */
  kind: 'length' | 'angle'
}

/**
 * The open editor of a canvas measurement badge or an object distance helper: the input of an
 * `editor` lifecycle measurement field and, below it, its error. The two surfaces keep their own
 * class names (`measurement-editor` / `measurement-error`, `object-distance-editor` /
 * `object-distance-error`); parsing, commit and key handling stay in the field.
 *
 * In touch mode (touch and mobile) a caller that passes `touch` gets the field at the top of the
 * viewport instead (`TouchValueBar`), with the badge highlighted where the input would be. The mode
 * is read once, as the editor opens: a mouse moved meanwhile does not remount the field.
 */
export function MeasurementEditorInput({
  field,
  label,
  className,
  errorClassName,
  enterKeyHint,
  touch,
}: {
  field: MeasurementEditorField
  /** The input's accessible name. */
  label: string
  className: string
  errorClassName: string
  /** The Enter key of a system keyboard, for the field edited in place. */
  enterKeyHint?: 'next' | 'done'
  touch?: MeasurementEditorTouch
}) {
  const [touchMode] = useState(isTouchPointer)
  const host = touch && touchMode ? (touch.canvas?.closest('.scene-area') ?? null) : null
  if (touch && host && field.press && field.setText)
    return (
      <>
        <span className="measurement-badge editing" data-measurement-editing="" aria-hidden="true">
          {touch.badge}
        </span>
        <TouchValueEntry field={field as TouchValueField} label={label} kind={touch.kind} />
      </>
    )
  return (
    <div className={className}>
      <input
        ref={field.inputRef}
        aria-label={label}
        enterKeyHint={enterKeyHint}
        {...field.inputProps}
      />
      {field.error && (
        <div className={errorClassName} role="alert">
          {field.error}
        </div>
      )}
    </div>
  )
}

/**
 * The badge's field in touch mode: the entry sheet of the Inspector and dialog fields. Its own input
 * stays at the badge, unseen (the sheet shows the value once), so the sheet knows where it belongs.
 */
function TouchValueEntry({
  field,
  label,
  kind,
}: {
  field: TouchValueField
  label: string
  kind: 'length' | 'angle'
}) {
  return (
    <div className="touch-value-entry">
      <TouchNumericInput
        ref={field.inputRef}
        aria-label={label}
        autoFocus
        numericKind={kind}
        numericUnit={kind === 'angle' ? '°' : undefined}
        {...field.inputProps}
        onNumericCommit={(text) => {
          if (field.commitText) return field.commitText(text)
          field.setText(text)
          field.press('Enter')
          return null
        }}
        onNumericAdvance={field.canAdvance ? field.advanceText : undefined}
        onNumericCancel={() => field.press('Escape')}
      />
    </div>
  )
}
