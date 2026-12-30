/**
 * `=` at the start of a value asks for a formula: an empty value, a caret at 0 or the whole value
 * selected; anywhere else it is a character like any other. A control with no text of its own (a
 * select's trigger, a picker) always is at its start.
 */
export interface FormulaStartKey {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
}

/** What an input holds; null: no text (a select's trigger, a picker). */
export interface FormulaStartText {
  value: string
  selectionStart: number | null
  selectionEnd: number | null
}

export const isAtValueStart = (text: FormulaStartText | null): boolean => {
  if (!text || text.value === '') return true
  const { value, selectionStart, selectionEnd } = text
  return selectionStart === 0 && (selectionEnd === 0 || selectionEnd === value.length)
}

export const startsFormula = (key: FormulaStartKey, text: FormulaStartText | null): boolean =>
  key.key === '=' && !key.ctrlKey && !key.metaKey && !key.altKey && isAtValueStart(text)

/** The text of the element a key went to, by tag: another app window has its own `HTMLInputElement`. */
export const formulaStartTextOf = (target: Element): FormulaStartText | null =>
  target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ? (target as HTMLInputElement) : null

/**
 * A pasted value that is a formula: its text without the mark, '' for a bare `=`; null when what is
 * pasted is a plain value or does not land at the start of the value (`isAtValueStart`).
 */
export const pastedFormula = (pasted: string, text: FormulaStartText | null): string | null => {
  const tidy = pasted.trim()
  if (!tidy.startsWith('=') || !isAtValueStart(text)) return null
  return tidy.slice(1).trim()
}
