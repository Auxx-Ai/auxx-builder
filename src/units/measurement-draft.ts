import { NUMERIC_TOLERANCE_MM } from '../config/editor-policy'
import { parseLength, type LengthUnit, type ParseLengthResult } from './length'

/** The one message of a stale measurement draft. */
export const STALE_DRAFT_MESSAGE =
  'The design changed. Refresh this measurement before applying it.'

export type DraftResult =
  | { status: 'ready'; millimeters: number }
  | { status: 'no-change' | 'closed' }
  | { status: 'invalid' | 'stale'; error: string }

/** A draft freezes its visible unit context; completing it makes Enter followed by blur idempotent. */
export class MeasurementDraft {
  text: string
  error: string | null = null
  private closed = false
  constructor(
    readonly baseRevisionId: string,
    readonly originalMm: number,
    readonly initialText: string,
    readonly defaultUnit: LengthUnit,
    /** How the text is read: `parseLength` in `defaultUnit`, or a paper field's `parsePaperLength`. */
    readonly parse: (text: string) => ParseLengthResult = (text) => parseLength(text, defaultUnit),
  ) {
    this.text = initialText
  }
  setText(text: string): void {
    if (!this.closed) {
      this.text = text
      this.error = null
    }
  }
  cancel(): void {
    this.closed = true
    this.error = null
  }
  evaluate(
    currentRevisionId: string,
    validate: (mm: number) => string | null = () => null,
  ): DraftResult {
    if (this.closed) return { status: 'closed' }
    if (this.text === this.initialText) return { status: 'no-change' }
    if (currentRevisionId !== this.baseRevisionId)
      return {
        status: 'stale',
        error: STALE_DRAFT_MESSAGE,
      }
    const parsed = this.parse(this.text)
    if (!parsed.ok) return { status: 'invalid', error: parsed.error }
    const error = validate(parsed.millimeters)
    if (error) return { status: 'invalid', error }
    return Math.abs(parsed.millimeters - this.originalMm) <= NUMERIC_TOLERANCE_MM
      ? { status: 'no-change' }
      : { status: 'ready', millimeters: parsed.millimeters }
  }
  /** Apply synchronously through the command path; failed geometry remains correctable. */
  commit(
    currentRevisionId: string,
    apply: (mm: number) => string | null,
    validate?: (mm: number) => string | null,
  ): DraftResult {
    const result = this.evaluate(currentRevisionId, validate)
    if (result.status === 'ready') {
      const error = apply(result.millimeters)
      if (error) {
        this.error = error
        return { status: 'invalid', error }
      }
      this.closed = true
    } else if (result.status === 'no-change') this.closed = true
    else if (result.status === 'invalid' || result.status === 'stale') this.error = result.error
    return result
  }
}
