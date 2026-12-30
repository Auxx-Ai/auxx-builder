/**
 * Helpers of the builder's paper length rows: the rows use the shared length field
 * (`useLengthField` with `measure: 'paper'`); these add the paper range check and the rule that
 * committing an emptied field is not a length but "no value" (a reset, or nothing), as the number
 * boxes they replace did.
 */
import type { FocusEvent, KeyboardEvent } from 'react'
import type { DisplayPreferences } from '../units/display'
import { formatPaperLength, paperFormatOf, type PaperUnits } from '../units/paper'
import type { useLengthField } from './length-input'

type LengthField = ReturnType<typeof useLengthField>

/**
 * The paper mm range check of a paper field (PU12): `min` and `max` apply after parsing; the
 * message names the bounds in the design's paper format (or `units`).
 */
export function paperRange(
  min: number | undefined,
  max: number | undefined,
  preferences: Pick<DisplayPreferences, 'displayUnits' | 'imperialNotation'>,
  units?: PaperUnits,
): (mm: number) => string | null {
  const format = paperFormatOf(preferences)
  const text = (mm: number) => formatPaperLength(mm, units ?? format.units, format)
  return (mm) => {
    if (!Number.isFinite(mm)) return 'Enter a finite length.'
    const low = min !== undefined && mm < min
    const high = max !== undefined && mm > max
    if (!low && !high) return null
    if (min !== undefined && max !== undefined)
      return `Enter a length from ${text(min)} to ${text(max)}.`
    return min !== undefined
      ? `Enter a length of at least ${text(min)}.`
      : `Enter a length of at most ${text(max!)}.`
  }
}

/**
 * The input props and touch commit of `field` where committing empty text (Enter, blur, the
 * keypad's Done) discards the draft and calls `onEmpty` instead of reporting malformed text.
 * Without `onEmpty` an emptied field returns to its value, as the number boxes did. A field that
 * shows no value calls `onEmpty` when left empty too, so `onEmpty` checks there is one to clear.
 */
export function emptyLengthCommit(field: LengthField, onEmpty?: () => void) {
  const { inputProps } = field
  const emptied = (text: string) => field.text !== null && text.trim() === ''
  const discard = () => {
    field.press('Escape')
    onEmpty?.()
  }
  return {
    inputProps: {
      ...inputProps,
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter' && emptied(event.currentTarget.value)) {
          event.preventDefault()
          event.stopPropagation()
          discard()
          return
        }
        inputProps.onKeyDown(event)
      },
      onBlur: (event: FocusEvent<HTMLInputElement>) => {
        if (emptied(event.currentTarget.value)) discard()
        else inputProps.onBlur(event)
      },
    },
    commitText: (text: string) => {
      if (text.trim() !== '') return field.commitText(text)
      discard()
      return null
    },
  }
}
