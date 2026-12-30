/**
 * Draft state of a committed text field, independent of React: the field shows `value` until the
 * user types, keeps the typed draft while editing, applies it on Enter or blur and drops it on
 * Escape. `apply` parses and applies the draft text: an error keeps the draft open (and is kept in
 * `error`), null closes it. The draft is read and cleared synchronously, so a blur caused by Enter
 * or Escape (or one following them) finds nothing left to apply.
 *
 * The key rules differ per field on purpose, because Enter and Escape are shared with the canvas
 * shortcuts and with surrounding dialogs; each field states its own through `enter` and `escape`.
 * Without a rule, Enter still commits and Escape still reverts, and the key keeps propagating.
 */
interface CommittedKeyRule {
  preventDefault?: boolean
  stopPropagation?: boolean
  /** Enter only: false leaves the commit to the blur that `blur` causes (default true). */
  commit?: boolean
  /** Blur the input after acting. */
  blur?: boolean
  /** Act only while a draft is open; without one the key is left alone entirely. */
  whileEditing?: boolean
}

export interface CommittedTextOptions {
  /** Text shown while no draft is open, already formatted by the field. */
  value: string
  /** Parses and applies the draft text: an error keeps the draft open, null closes it. */
  apply: (text: string) => string | null
  enter?: CommittedKeyRule
  escape?: CommittedKeyRule
  /** Stop every keydown from reaching the window, handled or not. */
  stopAllKeys?: boolean
  /** Ignore Enter and Escape while an IME composition is in progress. */
  ignoreComposing?: boolean
  /** Typing clears the last error (otherwise only a commit or Escape does). */
  clearErrorOnChange?: boolean
}

export interface CommittedKeyEffect {
  preventDefault: boolean
  stopPropagation: boolean
  blur: boolean
  /** The key committed or reverted the draft. */
  acted: boolean
}

export class CommittedTextSession {
  /** The typed text, or null while the field shows `value`. */
  draft: string | null = null
  error: string | null = null
  constructor(private readonly options: () => CommittedTextOptions) {}
  get text(): string {
    return this.draft ?? this.options().value
  }
  change(text: string): void {
    this.draft = text
    if (this.options().clearErrorOnChange) this.error = null
  }
  /** Applies an open draft. Returns true when nothing is left to apply. */
  commit(): boolean {
    if (this.draft === null) return true
    const error = this.options().apply(this.draft)
    this.error = error
    if (error) return false
    this.draft = null
    return true
  }
  cancel(): void {
    this.draft = null
    this.error = null
  }
  blur(): void {
    this.commit()
  }
  /** Runs one keydown; the caller applies the returned effect to the event and the input. */
  key(key: string, composing = false): CommittedKeyEffect {
    const { enter = {}, escape = {}, stopAllKeys = false, ignoreComposing } = this.options()
    const idle = { preventDefault: false, stopPropagation: stopAllKeys, blur: false, acted: false }
    if (composing && ignoreComposing) return idle
    const rule = key === 'Enter' ? enter : key === 'Escape' ? escape : null
    if (!rule || (rule.whileEditing && this.draft === null)) return idle
    if (key === 'Escape') this.cancel()
    else if (rule.commit !== false) this.commit()
    return {
      preventDefault: !!rule.preventDefault,
      stopPropagation: stopAllKeys || !!rule.stopPropagation,
      blur: !!rule.blur,
      acted: true,
    }
  }
}
