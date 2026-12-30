/**
 * The formula field's pure model: what the host names (tokens), how formula text splits into plain
 * text and references (through `scanFormula`, never a regex), the picker's groups and the "Uses"
 * list. No ProseMirror and no React here, so the field's shell loads it with its chunk and tests
 * run it in Node.
 */
import { formulaTextLiteral } from '../../formula/formula-text-literal'
import {
  type FormulaFunctionDialect,
  type FormulaFunctionInfo,
  type FormulaScanToken,
  type FormulaSyntax,
  formulaFunctionsFor,
  scanFormula,
} from '../../formula/formula'

/** What a reference names; each kind has its badge colour and icon. */
export type FormulaTokenKind =
  | 'variable'
  | 'global'
  | 'spec'
  | 'formula'
  | 'table'
  | 'parameter'
  | 'column'
  | 'field'
  /** A takeoff condition, the quoted first argument of `length`, `area`, …. */
  | 'condition'
  /** A category set a takeoff call filters by (`EdgeType = "Glazing system"`). */
  | 'category'

/**
 * A name the host offers: in the picker under `group`, as a badge where the text names it. The text
 * saves `name`; `label`, when given, is what the badge and the picker show instead (a reference
 * saved by id, `#<lineId>.quantity`, shown as `X-0012 Footing F1 · Quantity`).
 */
export interface FormulaToken {
  kind: FormulaTokenKind
  id: string
  /** The name the text holds (saved, copied and pasted as it is). */
  name: string
  /** The name shown for it: on its badge, in the picker and the picker's search; `name` without. */
  label?: string
  /** The picker group (in the order first met); Functions come last. */
  group: string
  unit?: string
  /** A sample value, shown in the picker and the badge's tooltip. */
  sample?: string
  description?: string
  /** Other names that read the same token (a spec's `Spec.value`). */
  aliases?: readonly string[]
  /**
   * The values the name has (the value picker; CONTRACT for `feat/view-filters`): after this token
   * and a comparison (`=`, `!=`, `<`, `<=`, `>`, `>=`) the picker lists them, and a value already
   * written after one opens the same list to swap it. `text` values are written quoted, others as
   * they are.
   */
  values?: readonly FormulaTokenValue[]
  /** A table's function, written around it when chosen outside a call (default `lookup`). */
  call?: string
}

/** One value of a token (`FormulaToken.values`). */
export interface FormulaTokenValue {
  /** What the formula writes (unquoted; quoted by the picker when `quoted`). */
  value: string
  /** Shown in the picker; `value` when absent. */
  label?: string
  /** A count shown at the row's end (elements with the value). */
  count?: number
  /** Written in double quotes (text); numbers and lengths are written as they are. */
  quoted?: boolean
}

/** A problem `check` finds; `from`/`to` (offsets into the text) underline it in the field. */
export interface FormulaFieldProblem {
  message: string
  from?: number
  to?: number
  level?: 'error' | 'warning'
}

/**
 * What a reference is, as the scan reads it: a `name`, a lookup `table` (quoted), a takeoff
 * `condition` (quoted) or a `category` set of a takeoff filter (a name).
 */
export type FormulaReferenceKind = 'name' | 'table' | 'condition' | 'category'
/** The kinds written in quotes. */
const QUOTED: ReadonlySet<string> = new Set(['table', 'condition'])
/** The token kinds a reference of each quoted or filter kind resolves to (never a plain name). */
const OWN_INDEX: ReadonlySet<string> = new Set(['table', 'condition', 'category'])
/** A scan token's reference kind, or null for a token that is no reference. */
export const referenceKindOf = (kind: string): FormulaReferenceKind | null =>
  kind === 'name' || kind === 'table' || kind === 'condition' || kind === 'category' ? kind : null

/** A reference as written: a name (bare or bracketed), or a quoted table or condition, or a category. */
export interface FormulaReference {
  ref: FormulaReferenceKind
  name: string
  /** A name written in brackets (UI11: saved as typed). */
  bracketed: boolean
  /** The exact source text (`[ Depth ]`, `"Rebar"`), so text round-trips unchanged. */
  raw: string
}

export type FormulaSegment = { kind: 'text'; text: string } | ({ kind: 'ref' } & FormulaReference)

const key = (name: string) => name.trim().toLowerCase()

/** What a token's badge shows: its `label`, else its name. */
export const tokenLabel = (token: Pick<FormulaToken, 'name' | 'label'>): string =>
  token.label ?? token.name

/** What a reference's badge shows: its token's label, else the name as written. */
export const referenceLabel = (
  reference: Pick<FormulaReference, 'name'>,
  token: Pick<FormulaToken, 'name' | 'label'> | undefined,
): string => token?.label ?? reference.name

/** Tokens by lower-case name and alias. */
export function tokenIndex(tokens: readonly FormulaToken[]): Map<string, FormulaToken> {
  const index = new Map<string, FormulaToken>()
  for (const token of tokens) {
    if (OWN_INDEX.has(token.kind)) continue
    for (const name of [token.name, ...(token.aliases ?? [])])
      if (!index.has(key(name))) index.set(key(name), token)
  }
  return index
}

/** Lookup tables (or the tokens of another own kind: conditions, categories) by lower-case name. */
export function tableIndex(
  tokens: readonly FormulaToken[],
  kind: 'table' | 'condition' | 'category' = 'table',
): Map<string, FormulaToken> {
  return new Map(
    tokens.filter((token) => token.kind === kind).map((token) => [key(token.name), token]),
  )
}

/** The token a reference names, or undefined. */
export function resolveReference(
  reference: Pick<FormulaReference, 'ref' | 'name'>,
  names: Map<string, FormulaToken>,
  tables: Map<string, FormulaToken>,
  others: { condition?: Map<string, FormulaToken>; category?: Map<string, FormulaToken> } = {},
): FormulaToken | undefined {
  const index =
    reference.ref === 'table'
      ? tables
      : reference.ref === 'name'
        ? names
        : (others[reference.ref] ?? new Map<string, FormulaToken>())
  return index.get(key(reference.name))
}

/**
 * Whether a bare word becomes a badge: when it names a token (without tokens, every bare name
 * does). Bracketed names and lookup tables always do; an unknown one shows as unknown.
 */
export const bareNameIsReference =
  (tokens: readonly FormulaToken[] | undefined) =>
  (name: string): boolean =>
    tokens === undefined || tokenIndex(tokens).has(key(name))

/**
 * Formula text as plain text and references: every bracketed name and lookup table, and every
 * bare name `isReference` accepts. Joining the segments' text gives `text` back exactly.
 */
export function formulaSegments(
  text: string,
  syntax: FormulaSyntax,
  isReference: (name: string) => boolean,
): FormulaSegment[] {
  const segments: FormulaSegment[] = []
  let at = 0
  const plain = (to: number) => {
    if (to <= at) return
    const last = segments.at(-1)
    if (last?.kind === 'text') last.text += text.slice(at, to)
    else segments.push({ kind: 'text', text: text.slice(at, to) })
    at = to
  }
  for (const token of scanFormula(text, syntax)) {
    const ref = referenceKindOf(token.kind)
    const reference =
      (ref !== null && ref !== 'name') ||
      (token.kind === 'name' && (token.bracketed || isReference(token.name!)))
    if (!reference || !ref) continue
    plain(token.from)
    segments.push({
      kind: 'ref',
      ref,
      name: token.name!,
      bracketed: !!token.bracketed,
      raw: token.raw,
    })
    at = token.to
  }
  plain(text.length)
  return segments
}

/**
 * Formula text as it reads with its badges, for a plain-text place (a tooltip, a history line):
 * each reference to a token with a `label` written `[label]`, everything else as typed.
 * Never saved: the text keeps the names (`segmentsText`).
 */
export function formulaShownText(
  text: string,
  syntax: FormulaSyntax,
  tokens: readonly FormulaToken[] | undefined,
): string {
  if (!tokens?.some((token) => token.label !== undefined)) return text
  const names = tokenIndex(tokens)
  return formulaSegments(text, syntax, bareNameIsReference(tokens))
    .map((segment) => {
      if (segment.kind === 'text') return segment.text
      const token = segment.ref === 'name' ? names.get(key(segment.name)) : undefined
      return token?.label !== undefined ? `[${token.label}]` : segment.raw
    })
    .join('')
}

/** The text of segments (references as written). */
export const segmentsText = (segments: readonly FormulaSegment[]): string =>
  segments.map((segment) => (segment.kind === 'text' ? segment.text : segment.raw)).join('')

/** The references a formula reads, each once (by kind and lower-case name), in order. */
export function referencesUsed(text: string, syntax: FormulaSyntax): FormulaReference[] {
  const seen = new Set<string>()
  const out: FormulaReference[] = []
  for (const token of scanFormula(text, syntax)) {
    const ref = referenceKindOf(token.kind)
    if (!ref) continue
    const id = `${ref}:${key(token.name!)}`
    if (seen.has(id)) continue
    seen.add(id)
    out.push({
      ref,
      name: token.name!,
      bracketed: !!token.bracketed,
      raw: token.raw,
    })
  }
  return out
}

/** The source text of a reference to `name` (bracketed when asked, or a quoted table or condition). */
export function referenceRaw(ref: FormulaReferenceKind, name: string, bracketed: boolean): string {
  return QUOTED.has(ref) ? formulaTextLiteral(name) : bracketed ? `[${name}]` : name
}

/** One row of the picker. */
export type PickerItem =
  | { kind: 'token'; value: string; token: FormulaToken }
  | { kind: 'function'; value: string; fn: FormulaFunctionInfo }
  | { kind: 'create'; value: string; name: string }
  /** One of a token's values (the value picker, VF7); `checked` for the value written now. */
  | { kind: 'value'; value: string; token: FormulaToken; item: FormulaTokenValue; checked: boolean }

export interface PickerGroup {
  heading: string
  items: PickerItem[]
}

const matches = (query: string, ...texts: (string | undefined)[]) =>
  !query || texts.some((text) => text?.toLowerCase().includes(query))

/**
 * The picker's groups for a query: the tokens by group (in the order first met; names that start
 * with the query first), then "Create" when the host can create a name nobody has (and the query
 * does not start a function's name), then the functions of the dialect last.
 */
export function pickerGroups(
  tokens: readonly FormulaToken[],
  query: string,
  options: {
    functions?: FormulaFunctionDialect | false
    canCreate?: boolean
  } = {},
): PickerGroup[] {
  const q = query.trim().toLowerCase()
  const groups = new Map<string, PickerItem[]>()
  for (const token of tokens) {
    if (!matches(q, token.label, token.name, ...(token.aliases ?? []))) continue
    const list = groups.get(token.group) ?? []
    list.push({
      kind: 'token',
      value: `token:${token.kind}:${token.id}`,
      token,
    })
    groups.set(token.group, list)
  }
  const starts = (item: PickerItem) =>
    item.kind === 'token' && tokenLabel(item.token).toLowerCase().startsWith(q) ? 0 : 1
  const out: PickerGroup[] = [...groups].map(([heading, items]) => ({
    heading,
    items: q ? [...items].sort((a, b) => starts(a) - starts(b)) : items,
  }))
  const dialect =
    options.functions === false ? [] : formulaFunctionsFor(options.functions ?? 'core')
  if (
    options.canCreate &&
    q &&
    !tokens.some((token) => key(token.name) === q) &&
    !dialect.some((fn) => fn.name.startsWith(q))
  )
    out.push({
      heading: 'New',
      items: [{ kind: 'create', value: `create:${q}`, name: query.trim() }],
    })
  if (options.functions !== false) {
    const named = (fn: FormulaFunctionInfo) => (fn.name.startsWith(q) ? 0 : 1)
    const functions = dialect
      .filter((fn) => matches(q, fn.name, fn.description))
      .sort((a, b) => named(a) - named(b))
    if (functions.length)
      out.push({
        heading: 'Functions',
        items: functions.map((fn) => ({
          kind: 'function',
          value: `function:${fn.signature}`,
          fn,
        })),
      })
  }
  return out
}

/** The picker's rows in order (for the arrow keys). */
export const pickerItems = (groups: readonly PickerGroup[]): PickerItem[] =>
  groups.flatMap((group) => group.items)

// --- The value picker ---

/** The comparisons after which a token's values are offered. */
const COMPARISONS: ReadonlySet<string> = new Set(['=', '!=', '<', '<=', '>', '>='])
/** The keywords a value may be written as (a yes/no value written bare). */
const VALUE_KEYWORDS: ReadonlySet<string> = new Set(['yes', 'no', 'true', 'false'])

/** The token a scan token names (or undefined), as the field resolves references. */
export type ResolveReference = (
  reference: Pick<FormulaReference, 'ref' | 'name'>,
) => FormulaToken | undefined

/**
 * The token whose values belong after `tokens[at - 1]`: that one a comparison, the one before a
 * reference to a token with values.
 */
function comparedToken(
  tokens: readonly FormulaScanToken[],
  at: number,
  resolve: ResolveReference,
): FormulaToken | undefined {
  const operator = tokens[at - 1]
  const left = tokens[at - 2]
  if (operator?.kind !== 'operator' || !COMPARISONS.has(operator.raw)) return undefined
  const ref = left && referenceKindOf(left.kind)
  if (!ref) return undefined
  const token = resolve({ ref, name: left.name! })
  return token?.values?.length ? token : undefined
}

/**
 * The token whose values the picker lists at the end of `before` (the text before the caret): it
 * ends with a reference to a token with `values`, a comparison and optional spaces. Undefined
 * elsewhere, and for every token without values.
 */
export function valueTokenBefore(
  before: string,
  syntax: FormulaSyntax,
  resolve: ResolveReference,
): FormulaToken | undefined {
  if (!/(?:[=<>])\s*$/.test(before)) return undefined
  const tokens = scanFormula(before, syntax)
  return comparedToken(tokens, tokens.length, resolve)
}

/** A value written after a comparison on a token with values (`"2 hr"` in `[Fire rating] = "2 hr"`). */
export interface FormulaValueLiteral {
  token: FormulaToken
  /** Offsets of the literal in the text (`to` exclusive). */
  from: number
  to: number
  /** The value as written, unquoted. */
  value: string
}

const isLiteral = (token: FormulaScanToken) =>
  token.kind === 'text' ||
  token.kind === 'number' ||
  (token.kind === 'error' && token.raw.startsWith('"')) ||
  (token.kind === 'keyword' && VALUE_KEYWORDS.has(token.raw.toLowerCase()))

/** A literal's value without its quotes (an open quote has none at the end). */
export const unquote = (raw: string) => (raw.startsWith('"') ? raw.slice(1).replace(/"$/, '') : raw)

/**
 * The value literal at `offset` (a click or the caret) that follows a comparison on a token with
 * values, or null. `inside` asks for the offset strictly inside it (Enter); a click counts its
 * edges too.
 */
export function valueLiteralAt(
  text: string,
  offset: number,
  syntax: FormulaSyntax,
  resolve: ResolveReference,
  options: { inside?: boolean } = {},
): FormulaValueLiteral | null {
  const tokens = scanFormula(text, syntax)
  const at = tokens.findIndex((token) =>
    options.inside
      ? token.from < offset && offset < token.to
      : token.from <= offset && offset <= token.to,
  )
  // At an edge between two tokens, the literal wins.
  const index = at >= 0 && !isLiteral(tokens[at]) && tokens[at + 1]?.from === offset ? at + 1 : at
  const literal = tokens[index]
  if (!literal || !isLiteral(literal)) return null
  const token = comparedToken(tokens, index, resolve)
  if (!token) return null
  return { token, from: literal.from, to: literal.to, value: unquote(literal.raw) }
}

/** A value's text in the picker. */
export const valueLabel = (value: FormulaTokenValue): string => value.label ?? value.value

/** What the picker filters values by: the query without its quotes and spaces. */
const valueQuery = (query: string) => query.trim().replace(/^"|"$/g, '').trim().toLowerCase()

/**
 * The value picker's one group: `token`'s values (heading "<label> · values"), filtered by
 * `query` (quotes ignored; values that start with it first), `current` checked.
 */
export function valuePickerGroups(
  token: FormulaToken,
  query: string,
  current?: string,
): PickerGroup[] {
  const q = valueQuery(query)
  const items: PickerItem[] = (token.values ?? [])
    .filter((value) => matches(q, valueLabel(value), value.value))
    .map((value) => ({
      kind: 'value',
      value: `value:${value.value}`,
      token,
      item: value,
      checked: current !== undefined && value.value === current,
    }))
  const starts = (item: PickerItem) =>
    item.kind === 'value' && valueLabel(item.item).toLowerCase().startsWith(q) ? 0 : 1
  return [
    {
      heading: `${tokenLabel(token)} · values`,
      items: q ? [...items].sort((a, b) => starts(a) - starts(b)) : items,
    },
  ]
}

/** A value as the formula writes it: in double quotes when `quoted`, else as it is. */
export const valueRaw = (value: FormulaTokenValue): string =>
  value.quoted ? formulaTextLiteral(value.value) : value.value

/**
 * The text a chosen value is inserted as. Typed after a comparison: a space before it when the
 * comparison has none, one after. Swapping a literal (`swap`): the value alone.
 */
export function valueInsertText(value: FormulaTokenValue, before: string, swap = false): string {
  if (swap) return valueRaw(value)
  return `${before && !/\s$/.test(before) ? ' ' : ''}${valueRaw(value)} `
}
