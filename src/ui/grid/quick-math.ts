/**
 * Quick math in a number or money cell's editor: what is typed may be a calculation, worked out
 * when the edit commits. Only the result is kept: nothing is linked and nothing recalculates.
 *
 * - **A calculation:** `12*3.5`, `(40+25)*2`, `1000+10%`, with `+ - * /` (also `×` and `÷`),
 *   parentheses and the numbers a cell reads (`1,000`, `$1,000`).
 * - **On the cell's value:** text that starts with an operator works on the value the cell holds:
 *   `*2` doubles it, `/4` quarters it, `+10%` adds 10 %, `-10%` takes 10 % off. A minus before a
 *   plain number (`-5`) is a negative number, not a subtraction. Over a focused Estimator grid `/`
 *   opens shortcut mode before any editor does, so `/4` works once the editor is open (F2, Enter,
 *   a double click: the value is there to type after) and `*0.25` works by typing over the cell.
 * - **Percent, as a calculator reads it:** `a + b%` and `a - b%` are `a` more or less `b` % of
 *   `a` (`1000+10%` is 1100), and `a * b%` is `b` % of `a` (`200*15%` is 30). A percent alone is
 *   its fraction (`10%` is 0.1).
 *
 * - **Over a formula cell** (`GridField.formula`): a calculation on the value wraps the formula
 *   instead (`quickMathFormulaTail`); text with `=` is a formula.
 *
 * Pure. The editor's commit reads it (`GridField.calc`); paste, fill and find read `parse` only, so
 * a pasted `10-5` stays text that does not parse.
 */
import { parseNumberText, SPREADSHEET_NUMBER } from '../../units/number-text'

export type QuickMathResult = { ok: true; value: number } | { ok: false }

type Token =
  | { kind: 'number'; value: number }
  | { kind: 'op'; op: '+' | '-' | '*' | '/' }
  | { kind: 'open' }
  | { kind: 'close' }
  | { kind: 'percent' }

const OPS: Record<string, '+' | '-' | '*' | '/'> = {
  '+': '+',
  '-': '-',
  '−': '-',
  '*': '*',
  '×': '*',
  x: '*',
  X: '*',
  '/': '/',
  '÷': '/',
}
const NUMBER = /^\$?(?:\d[\d,]*(?:\.\d*)?|\.\d+)/

function tokenize(text: string): Token[] | null {
  const tokens: Token[] = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    const number = NUMBER.exec(text.slice(i))
    if (number) {
      const value = parseNumberText(number[0], SPREADSHEET_NUMBER)
      if (value === null) return null
      tokens.push({ kind: 'number', value })
      i += number[0].length
      continue
    }
    if (ch === '(') tokens.push({ kind: 'open' })
    else if (ch === ')') tokens.push({ kind: 'close' })
    else if (ch === '%') tokens.push({ kind: 'percent' })
    else if (OPS[ch]) tokens.push({ kind: 'op', op: OPS[ch] })
    else return null
    i++
  }
  return tokens
}

/** A worked-out part: its value, and whether it was written as a percent (`10%`, `(5+5)%`). */
interface Term {
  value: number
  percent: boolean
}

function evaluate(tokens: readonly Token[]): number | null {
  let at = 0
  const peek = () => tokens[at]
  const isOp = (...ops: string[]) => {
    const token = peek()
    return token?.kind === 'op' && ops.includes(token.op)
  }

  // sum → product (('+' | '-') product)*: a percent on the right is a share of the left.
  const sum = (): Term | null => {
    let left = product()
    while (left && isOp('+', '-')) {
      const op = (tokens[at++] as { op: string }).op
      const right = product()
      if (!right) return null
      const delta = right.percent ? left.value * right.value : right.value
      left = { value: op === '+' ? left.value + delta : left.value - delta, percent: false }
    }
    return left
  }
  // product → unary (('*' | '/') unary)*: a percent is its fraction.
  const product = (): Term | null => {
    let left = unary()
    while (left && isOp('*', '/')) {
      const op = (tokens[at++] as { op: string }).op
      const right = unary()
      if (!right) return null
      left = {
        value: op === '*' ? left.value * right.value : left.value / right.value,
        percent: false,
      }
    }
    return left
  }
  const unary = (): Term | null => {
    if (isOp('-', '+')) {
      const negative = (tokens[at++] as { op: string }).op === '-'
      const inner = unary()
      return inner && { value: negative ? -inner.value : inner.value, percent: inner.percent }
    }
    return primary()
  }
  const primary = (): Term | null => {
    const token = tokens[at++]
    let term: Term | null = null
    if (token?.kind === 'number') term = { value: token.value, percent: false }
    else if (token?.kind === 'open') {
      term = sum()
      if (tokens[at++]?.kind !== 'close') return null
    }
    if (term && peek()?.kind === 'percent') {
      at++
      term = { value: term.value / 100, percent: true }
    }
    return term
  }

  const result = sum()
  if (!result || at !== tokens.length) return null
  return result.value
}

/** Whether `text` is a calculation on the cell's value: it starts with an operator (see above). */
function isRelative(tokens: readonly Token[]): boolean {
  const first = tokens[0]
  if (first?.kind !== 'op') return false
  if (first.op !== '-') return true
  // `-10%` takes 10 % off; `-5` and `-(5)` are negative numbers.
  return tokens.length === 3 && tokens[1].kind === 'number' && tokens[2].kind === 'percent'
}

const OP_TEXT = { '+': '+', '-': '-', '*': '*', '/': '/' } as const
/** A number as formula text: plain digits, twelve significant digits (`1.1`, not `1.1000000000000001`). */
const numberText = (value: number) => String(Number(value.toPrecision(12)))

/**
 * The formula text of a calculation on the cell's value (text that starts with an operator, see
 * above), for a cell that holds a formula (`*2` over `=F` is `=(F)*2`): the tail to write after
 * `(F)`, in the formula engine's grammar, which has no `%` and reads plain numbers only. A percent
 * on the value is its factor (`+10%` is `*1.1`, `-10%` is `*0.9`, `*15%` is `*0.15`); other text
 * keeps its operators and numbers (`× 2` is `*2`). Null when `text` is no calculation on the value,
 * or one that does not work out.
 */
export function quickMathFormulaTail(text: string): string | null {
  const tokens = tokenize(text.trim())
  if (!tokens || !isRelative(tokens)) return null
  const check = evaluate([{ kind: 'number', value: 1 }, ...tokens])
  if (check === null || !Number.isFinite(check)) return null
  const [first, second, third] = tokens
  if (tokens.some((token) => token.kind === 'percent')) {
    // Only `op n%` on the value: a percent inside a longer calculation has no plain-number form.
    if (
      tokens.length !== 3 ||
      first.kind !== 'op' ||
      second.kind !== 'number' ||
      third.kind !== 'percent'
    )
      return null
    const share = second.value / 100
    if (first.op === '+') return `*${numberText(1 + share)}`
    if (first.op === '-') return `*${numberText(1 - share)}`
    return `${OP_TEXT[first.op]}${numberText(share)}`
  }
  return tokens
    .map((token) =>
      token.kind === 'number'
        ? numberText(token.value)
        : token.kind === 'op'
          ? OP_TEXT[token.op]
          : token.kind === 'open'
            ? '('
            : ')',
    )
    .join('')
}

/**
 * `text` worked out, with `current` (the cell's value) for text that starts with an operator; null
 * when `text` is no calculation (a plain number, or no operator and no `%`), for `parse` to read.
 */
export function quickMath(text: string, current: unknown): QuickMathResult | null {
  // Text with anything else in it (a letter, a unit) is `parse`'s to read, or refuse.
  const tokens = tokenize(text.trim())
  if (!tokens?.some((token) => token.kind === 'op' || token.kind === 'percent')) return null
  // `-5` is a number.
  const [first, second] = tokens
  if (tokens.length === 2 && first.kind === 'op' && first.op === '-' && second.kind === 'number')
    return null
  const relative = isRelative(tokens)
  const base = typeof current === 'number' && Number.isFinite(current) ? current : 0
  const value = evaluate(relative ? [{ kind: 'number', value: base }, ...tokens] : tokens)
  if (value === null || !Number.isFinite(value)) return { ok: false }
  // Twelve significant digits: `0.1 + 0.2` is 0.3, as a calculator shows it.
  return { ok: true, value: Number(value.toPrecision(12)) }
}
