/**
 * Rich text shared by every app: paragraphs of formatted runs. A run saves only what differs from
 * the owner's whole-text font (`RichTextDefaults`); the PDF's text boxes and callouts fix the
 * family list to their three families (`PdfRichText`). The design app's text notes add a parameter
 * reference run kind (`RichReferenceRun`) through the paragraph's second type parameter, and all
 * caps and lettered lists, without forking the type; the PDF's saved-data validation keeps refusing
 * all three (`richTextErrors` without `RichTextFeatures`). Record-free: nothing here knows a design
 * or a PDF document.
 */
import { clamp } from '../units/numbers'
import type { ParameterTextReference } from './parameter-text'
import { isFiniteNumber, isOneOf, isPlainObject, keysOf, unsupportedKeys } from './validation'

export const RICH_TEXT_ALIGNMENTS = ['left', 'center', 'right', 'justify'] as const
export type RichTextAlign = (typeof RICH_TEXT_ALIGNMENTS)[number]

/**
 * `letter` and `letter-upper` count like `number` and read `a.` or `A.` at every level; the PDF's
 * validation refuses them (`RichTextFeatures.letterLists`).
 */
export const RICH_LIST_KINDS = ['bullet', 'number', 'letter', 'letter-upper'] as const
export type RichListKind = (typeof RICH_LIST_KINDS)[number]
export const RICH_LIST_LEVELS = [0, 1, 2] as const
export type RichListLevel = (typeof RICH_LIST_LEVELS)[number]

export const RICH_SCRIPTS = ['super', 'sub'] as const
export type RichScript = (typeof RICH_SCRIPTS)[number]

/** A list kind that counts (numbers and letters), so may save `start`. */
export const isCountedListKind = (kind: RichListKind): boolean => kind !== 'bullet'

/** A list item's list: kind, indent level and, for a counted list, its first number. */
export interface RichList {
  kind: RichListKind
  level: RichListLevel
  /** First number of a counted item; absent: continues (or restarts after a non-list paragraph). */
  start?: number
}

/** The emphasis any run may carry: the design's runs carry only these. */
export interface RichEmphasis {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  script?: RichScript
  /** All caps: drawn upper-case, saved as typed. The PDF's validation refuses it. */
  caps?: true
}
export const RICH_EMPHASIS_KEYS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'script',
  'caps',
] as const satisfies readonly (keyof RichEmphasis)[]

/**
 * A parameter reference inside rich text (the design's text notes): an atomic run that takes the
 * emphasis of a run. Resolved to a literal run before layout. The PDF's validation refuses it.
 */
export interface RichReferenceRun extends ParameterTextReference, RichEmphasis {}

/** One run of equally formatted characters; absent properties come from the defaults. */
export interface RichRun<F extends string = string> extends RichEmphasis {
  /** No `\n`; tabs are kept. */
  text: string
  family?: F
  sizePt?: number
  /** `#rrggbb`, lowercase. */
  color?: string
  /** `#rrggbb`, lowercase; absent: no highlight. */
  highlight?: string
}

/** A run of a paragraph whose extra run kind is `R` (`never`: literal runs only, the PDF's). */
export type RichRunOf<F extends string = string, R extends object = never> = RichRun<F> | R

/** Whether a run is a literal run (not a reference or another extra kind). */
export const isLiteralRun = <F extends string, R extends object>(
  run: RichRunOf<F, R>,
): run is RichRun<F> => !('kind' in run)

/**
 * A paragraph. `R` is an extra run kind besides literal runs (the design's `RichReferenceRun`);
 * the default `never` keeps the PDF's type as it was.
 */
export interface RichParagraph<F extends string = string, R extends object = never> {
  /** Absent: the defaults' alignment. */
  align?: RichTextAlign
  list?: RichList
  /** Multiple of the font's line height; absent: the defaults' line spacing. */
  lineSpacing?: number
  spaceBeforePt?: number
  spaceAfterPt?: number
  /**
   * Left tab stops, mm on paper from the content's left edge (the box less its padding), ascending,
   * each above 0 (`normalizeTabStops`); a tab past the last stop takes the default stops. Absent:
   * the default stops only. Only the PDF's text boxes set it; every other reader keeps it as it is.
   */
  tabStopsMm?: number[]
  /** Empty: an empty paragraph (a blank line). */
  runs: RichRunOf<F, R>[]
}

export interface RichText<F extends string = string, R extends object = never> {
  /** At least one. */
  paragraphs: RichParagraph<F, R>[]
}

/** The whole-text font a run's and a paragraph's absent values fall back to. */
export interface RichTextDefaults<F extends string = string> {
  family: F
  sizePt: number
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  /** `#rrggbb`, lowercase. */
  color: string
  align: RichTextAlign
  lineSpacing: number
}

/** Limits of saved values: sizes, line spacing and paragraph space. */
export const RICH_TEXT_LIMITS = Object.freeze({
  minSizePt: 1,
  /** Also the Inspector's largest font size. */
  maxSizePt: 400,
  minLineSpacing: 0.5,
  maxLineSpacing: 10,
  maxSpacePt: 1000,
})

const RUN_KEYS = keysOf<RichRun>()([
  'text',
  'family',
  'sizePt',
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
  'highlight',
  'script',
  'caps',
])
/** The run keys the PDF's saved data allows (no `caps`). */
const PDF_RUN_KEYS: readonly string[] = RUN_KEYS.filter((key) => key !== 'caps')
const RUN_FORMAT_KEYS = RUN_KEYS.filter((key) => key !== 'text')
const PARAGRAPH_KEYS = keysOf<RichParagraph>()([
  'align',
  'list',
  'lineSpacing',
  'spaceBeforePt',
  'spaceAfterPt',
  'tabStopsMm',
  'runs',
])
const LIST_KEYS = keysOf<RichList>()(['kind', 'level', 'start'])

const BULLETS = ['•', '◦', '▪'] as const

function alphaNumber(n: number): string {
  let out = ''
  let value = n
  while (value > 0) {
    value -= 1
    out = String.fromCharCode(97 + (value % 26)) + out
    value = Math.floor(value / 26)
  }
  return out || '0'
}

function romanNumber(n: number): string {
  if (n <= 0) return String(n)
  const table: [number, string][] = [
    [1000, 'm'],
    [900, 'cm'],
    [500, 'd'],
    [400, 'cd'],
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ]
  let out = ''
  let value = n
  for (const [size, letters] of table)
    while (value >= size) {
      out += letters
      value -= size
    }
  return out
}

/** A numbered item's marker by level: `1.`, `a.` or `i.`. */
export function listNumberMarker(level: RichListLevel, n: number): string {
  if (level === 0) return `${n}.`
  return `${level === 1 ? alphaNumber(n) : romanNumber(n)}.`
}

/** A counted item's marker: by level for `number`, else `a.` (`letter`) or `A.` (`letter-upper`). */
export function listCountedMarker(kind: RichListKind, level: RichListLevel, n: number): string {
  if (kind === 'letter') return `${alphaNumber(n)}.`
  if (kind === 'letter-upper') return `${alphaNumber(n).toUpperCase()}.`
  return listNumberMarker(level, n)
}

/**
 * The look a list item's marker takes (fixes after the browser check): the first run's family, size
 * and colour, but the whole text's emphasis. Bold and italic come from the defaults (the note's or
 * box's), never from the first run, so "1." stays upright before an italic item; a bold or italic
 * note still sets its markers bold or italic. Word's marker follows the paragraph mark's
 * formatting; the defaults stand in for it. Read by both apps' layout (`rich-text-layout.ts`), the
 * editing surface and the read-only preview.
 */
export function listMarkerRun<F extends string>(first: RichRun<F> | undefined): RichRun<F> {
  const run: RichRun<F> = { ...first, text: '' }
  delete run.bold
  delete run.italic
  delete run.script
  return run
}

/** A bullet item's marker by level: `•`, `◦` or `▪`. */
export const listBulletMarker = (level: RichListLevel): string => BULLETS[level]

/**
 * The list marker of each paragraph (`null` outside a list). Numbering counts per level: a numbered
 * item continues its level's count, or starts from its own `start`; a shallower item restarts the
 * deeper levels, a bullet item breaks its level's count, an item of another counted kind than its
 * level's last (number, letter, letter-upper) restarts it, and a non-list paragraph restarts every
 * level (fixes after the browser check).
 */
export function listMarkers<F extends string, R extends object>(
  content: RichText<F, R>,
): (string | null)[] {
  const counter = listCounter()
  return content.paragraphs.map((paragraph) => {
    const list = paragraph.list
    const n = counter(list, list?.start)
    if (!list) return null
    if (n === null) return listBulletMarker(list.level)
    return listCountedMarker(list.kind, list.level, n)
  })
}

/**
 * The counting rule of `listMarkers` as a stepper, for readers that count paragraphs of their own
 * (the PDF app's text blocks, Markdown): fed each paragraph's list in order (undefined: a non-list
 * paragraph) and the number it asks for (`start`, or a source's own number), it returns the
 * item's number, or null for a bullet item or a non-list paragraph.
 */
export function listCounter(): (
  list: Pick<RichList, 'kind' | 'level'> | undefined,
  asked?: number,
) => number | null {
  const counts: (number | undefined)[] = [undefined, undefined, undefined]
  const kinds: (RichListKind | undefined)[] = [undefined, undefined, undefined]
  return (list, asked) => {
    if (!list) {
      counts.fill(undefined)
      kinds.fill(undefined)
      return null
    }
    for (let level = list.level + 1; level < counts.length; level++) {
      counts[level] = undefined
      kinds[level] = undefined
    }
    if (list.kind === 'bullet') {
      counts[list.level] = undefined
      kinds[list.level] = undefined
      return null
    }
    // Another counted kind at this level starts its own count (1., then a., not c.).
    const previous = kinds[list.level] === list.kind ? counts[list.level] : undefined
    const n = asked ?? (previous ?? 0) + 1
    counts[list.level] = n
    kinds[list.level] = list.kind
    return n
  }
}

/** The text of an extra run kind (a reference's preview label); absent: no text. */
export type ExtraRunText<R> = (run: R) => string

/** A paragraph's characters without formatting or marker (an extra run reads as nothing). */
export const paragraphText = <F extends string, R extends object = never>(
  paragraph: RichParagraph<F, R>,
): string => paragraphTextWith(paragraph)

/** A paragraph's characters without formatting or marker; `extra` gives an extra run's text. */
export const paragraphTextWith = <F extends string, R extends object = never>(
  paragraph: RichParagraph<F, R>,
  extra?: ExtraRunText<R>,
): string =>
  paragraph.runs.map((run) => (isLiteralRun(run) ? run.text : (extra?.(run as R) ?? ''))).join('')

/**
 * The text for search, lists, CSV, `/Contents` and blank-text checks: paragraphs joined by `\n`,
 * a list item led by one tab per level below the first and its marker and a space. `extra` gives
 * an extra run's text (the design's reference preview label).
 */
export function plainText<F extends string, R extends object = never>(
  content: RichText<F, R>,
  extra?: ExtraRunText<R>,
): string {
  const markers = listMarkers(content)
  return content.paragraphs
    .map((paragraph, index) => {
      const marker = markers[index]
      const text = paragraphTextWith(paragraph, extra)
      if (marker === null || !paragraph.list) return text
      return `${'\t'.repeat(paragraph.list.level)}${marker} ${text}`
    })
    .join('\n')
}

/**
 * Whether the content holds at least one non-whitespace character (markers do not count); an
 * extra run (a reference) always counts as content.
 */
export const hasRichTextContent = <F extends string, R extends object = never>(
  content: RichText<F, R>,
): boolean =>
  content.paragraphs.some((paragraph) =>
    paragraph.runs.some((run) => !isLiteralRun(run) || run.text.trim().length > 0),
  )

/**
 * Tab stops in their saved form: finite, rounded to 0.01 mm, above 0, ascending, each once. A new
 * array (empty when none is left).
 */
export function normalizeTabStops(stopsMm: readonly number[]): number[] {
  const rounded = stopsMm
    .filter((stop) => Number.isFinite(stop))
    .map((stop) => Math.round(stop * 100) / 100)
    .filter((stop) => stop > 0)
    .sort((a, b) => a - b)
  return rounded.filter((stop, index) => index === 0 || stop !== rounded[index - 1])
}

/**
 * Rows of columns as rich text at tab stops: one paragraph per row, its cells joined by one tab
 * each, every paragraph with the stops (`normalizeTabStops`). `stopsMm[i]` is where column `i + 1`
 * starts, mm from the content's left edge (the first column starts at the edge). A tab or line
 * break inside a cell becomes a space; empty cells keep their tab, so the next column still reaches
 * its stop, and trailing empty cells are dropped. `format` gives each row's run its own values. An
 * empty `rows` gives one empty paragraph.
 */
export function richTextWithTabStops<F extends string = string>(
  rows: readonly (readonly string[])[],
  stopsMm: readonly number[],
  format: Omit<RichRun<F>, 'text'> = {},
): RichText<F> {
  const stops = normalizeTabStops(stopsMm)
  const paragraphs = rows.map((row): RichParagraph<F> => {
    const cells = row.map((cell) => cell.replace(/[\t\r\n]+/g, ' '))
    while (cells.length && !cells[cells.length - 1]) cells.pop()
    const text = cells.join('\t')
    return {
      ...(stops.length ? { tabStopsMm: [...stops] } : {}),
      runs: text ? [{ ...format, text }] : [],
    }
  })
  return { paragraphs: paragraphs.length ? paragraphs : [{ runs: [] }] }
}

/** Plain text as rich text: one paragraph per line, each one run with no overrides. */
export function richTextFromPlain<F extends string = string>(text: string): RichText<F> {
  return {
    paragraphs: text.split('\n').map((line) => ({ runs: line ? [{ text: line }] : [] })),
  }
}

const normalColor = (color: string): string =>
  /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : color

function normalizeRun<F extends string>(
  run: RichRun<F>,
  defaults: RichTextDefaults<F>,
): RichRun<F> {
  const out: RichRun<F> = { text: run.text }
  if (run.family !== undefined && run.family !== defaults.family) out.family = run.family
  if (run.sizePt !== undefined) {
    const size = clamp(run.sizePt, RICH_TEXT_LIMITS.minSizePt, RICH_TEXT_LIMITS.maxSizePt)
    if (size !== defaults.sizePt) out.sizePt = size
  }
  for (const key of ['bold', 'italic', 'underline', 'strike'] as const)
    if (run[key] !== undefined && run[key] !== defaults[key]) out[key] = run[key]
  if (run.color !== undefined) {
    const color = normalColor(run.color)
    if (color !== defaults.color) out.color = color
  }
  if (run.highlight !== undefined) out.highlight = normalColor(run.highlight)
  if (run.script !== undefined) out.script = run.script
  if (run.caps) out.caps = true
  return out
}

const sameFormat = (a: RichRun, b: RichRun): boolean =>
  RUN_FORMAT_KEYS.every((key) => a[key] === b[key])

function normalizeParagraph<F extends string>(
  paragraph: RichParagraph<F>,
  defaults: RichTextDefaults<F>,
): RichParagraph<F> {
  const out: RichParagraph<F> = { runs: [] }
  if (paragraph.align !== undefined && paragraph.align !== defaults.align)
    out.align = paragraph.align
  if (paragraph.list) {
    const { kind, level, start } = paragraph.list
    out.list =
      isCountedListKind(kind) && start !== undefined ? { kind, level, start } : { kind, level }
  }
  if (paragraph.lineSpacing !== undefined && paragraph.lineSpacing !== defaults.lineSpacing)
    out.lineSpacing = paragraph.lineSpacing
  if (paragraph.spaceBeforePt) out.spaceBeforePt = paragraph.spaceBeforePt
  if (paragraph.spaceAfterPt) out.spaceAfterPt = paragraph.spaceAfterPt
  if (paragraph.tabStopsMm) {
    const stops = normalizeTabStops(paragraph.tabStopsMm)
    if (stops.length) out.tabStopsMm = stops
  }
  for (const raw of paragraph.runs) {
    if (!raw.text) continue
    const run = normalizeRun(raw, defaults)
    const last = out.runs[out.runs.length - 1]
    if (last && sameFormat(last, run)) last.text += run.text
    else out.runs.push(run)
  }
  return out
}

/**
 * The one saved form of a look: equal neighbouring runs merged, empty runs dropped, values equal to
 * the defaults removed, sizes clamped to `RICH_TEXT_LIMITS`, colours lowercase, tab stops as
 * `normalizeTabStops` (none left: absent). A new object.
 */
export function normalizeRichText<F extends string>(
  content: RichText<F>,
  defaults: RichTextDefaults<F>,
): RichText<F> {
  const paragraphs = content.paragraphs.map((p) => normalizeParagraph(p, defaults))
  return { paragraphs: paragraphs.length ? paragraphs : [{ runs: [] }] }
}

const isSavedColor = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value)

const inRange = (value: unknown, min: number, max: number): boolean =>
  isFiniteNumber(value) && value >= min && value <= max

const unsupported = (where: string, value: Record<string, unknown>, allowed: readonly string[]) =>
  unsupportedKeys(value, allowed).map((key) => `${where} has an unsupported field "${key}".`)

/**
 * What an owner's saved rich text may hold beyond the PDF's (all absent: the PDF's saved data,
 * which refuses caps, lettered lists and reference runs).
 */
export interface RichTextFeatures {
  /** Run keys besides `text` (default: every PDF run key); `caps` needs `caps` too. */
  runKeys?: readonly string[]
  /** Paragraph keys (default: every paragraph key). */
  paragraphKeys?: readonly string[]
  caps?: boolean
  letterLists?: boolean
  /** The errors of a run with a `kind` (a reference run); absent: such a run is refused. */
  extraRunErrors?: (run: Record<string, unknown>, at: string) => string[]
}

/**
 * The errors of saved rich text whose run families come from `families`; empty when valid. It does
 * not ask for non-blank text: the owner decides that (`hasRichTextContent`). Without `features`
 * it is the PDF's check: caps, lettered lists and reference runs are refused.
 */
export function richTextErrors(
  value: unknown,
  families: readonly string[],
  where: string,
  features: RichTextFeatures = {},
): string[] {
  if (!isPlainObject(value)) return [`${where} needs its text content.`]
  const errors = unsupported(`The text of ${where}`, value, ['paragraphs'])
  const paragraphKeys = features.paragraphKeys ?? PARAGRAPH_KEYS
  const runKeys = [
    'text',
    ...(features.runKeys ?? PDF_RUN_KEYS.filter((key) => key !== 'text')),
    ...(features.caps ? ['caps'] : []),
  ]
  if (!Array.isArray(value.paragraphs) || !value.paragraphs.length)
    return [...errors, `${where} needs at least one paragraph.`]
  value.paragraphs.forEach((paragraph: unknown, index) => {
    const at = `Paragraph ${index + 1} of ${where}`
    if (!isPlainObject(paragraph)) {
      errors.push(`${at} must be an object.`)
      return
    }
    errors.push(...unsupported(at, paragraph, paragraphKeys))
    if (paragraph.align !== undefined && !isOneOf(RICH_TEXT_ALIGNMENTS, paragraph.align))
      errors.push(`${at} has an unknown alignment.`)
    if (paragraph.list !== undefined)
      errors.push(...listErrors(paragraph.list, at, features.letterLists === true))
    if (
      paragraph.lineSpacing !== undefined &&
      !inRange(
        paragraph.lineSpacing,
        RICH_TEXT_LIMITS.minLineSpacing,
        RICH_TEXT_LIMITS.maxLineSpacing,
      )
    )
      errors.push(`${at} needs a line spacing from 0.5 to 10.`)
    for (const key of ['spaceBeforePt', 'spaceAfterPt'] as const)
      if (paragraph[key] !== undefined && !inRange(paragraph[key], 0, RICH_TEXT_LIMITS.maxSpacePt))
        errors.push(`${at} needs paragraph space from 0 to ${RICH_TEXT_LIMITS.maxSpacePt} pt.`)
    if (paragraph.tabStopsMm !== undefined && !areTabStops(paragraph.tabStopsMm))
      errors.push(`${at} needs tab stops as ascending distances above 0 mm.`)
    if (!Array.isArray(paragraph.runs)) errors.push(`${at} needs its runs.`)
    else
      paragraph.runs.forEach((run: unknown, runIndex) => {
        const runAt = `Run ${runIndex + 1} of ${at.toLowerCase()}`
        if (isPlainObject(run) && run.kind !== undefined) {
          if (features.extraRunErrors) errors.push(...features.extraRunErrors(run, runAt))
          else errors.push(`${runAt} has an unsupported field "kind".`)
          return
        }
        errors.push(...runErrors(run, families, runAt, runKeys))
      })
  })
  return errors
}

/** Saved tab stops: at least one, finite, above 0 and strictly ascending. */
const areTabStops = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(
    (stop, index) =>
      isFiniteNumber(stop) && stop > 0 && (index === 0 || stop > (value[index - 1] as number)),
  )

function listErrors(list: unknown, at: string, letterLists: boolean): string[] {
  if (!isPlainObject(list)) return [`${at} needs a list as an object.`]
  const errors = unsupported(`The list of ${at.toLowerCase()}`, list, LIST_KEYS)
  const kinds: readonly string[] = letterLists ? RICH_LIST_KINDS : ['bullet', 'number']
  if (!kinds.includes(list.kind as string)) errors.push(`${at} has an unknown list kind.`)
  if (!isOneOf(RICH_LIST_LEVELS, list.level)) errors.push(`${at} needs a list level from 0 to 2.`)
  if (list.start !== undefined) {
    if (list.kind === 'bullet' || !kinds.includes(list.kind as string))
      errors.push(`${at} saves a first number only in a numbered list.`)
    else if (!Number.isInteger(list.start) || (list.start as number) < 0)
      errors.push(`${at} needs a first number of zero or more.`)
  }
  return errors
}

function runErrors(
  run: unknown,
  families: readonly string[],
  at: string,
  keys: readonly string[],
): string[] {
  if (!isPlainObject(run)) return [`${at} must be an object.`]
  const errors = unsupported(at, run, keys)
  if (typeof run.text !== 'string') errors.push(`${at} needs its text.`)
  else if (run.text.includes('\n')) errors.push(`${at} must not hold a line break.`)
  // Values of keys the owner does not allow are reported once, as unsupported, above.
  const allowed = (key: string, value: unknown) => value !== undefined && keys.includes(key)
  if (allowed('family', run.family) && !families.includes(run.family as string))
    errors.push(`${at} has an unknown font family.`)
  if (
    allowed('sizePt', run.sizePt) &&
    !inRange(run.sizePt, RICH_TEXT_LIMITS.minSizePt, RICH_TEXT_LIMITS.maxSizePt)
  )
    errors.push(
      `${at} needs a font size from ${RICH_TEXT_LIMITS.minSizePt} to ${RICH_TEXT_LIMITS.maxSizePt} pt.`,
    )
  for (const key of ['bold', 'italic', 'underline', 'strike'] as const)
    if (run[key] !== undefined && typeof run[key] !== 'boolean')
      errors.push(`${at} needs ${key} as true or false.`)
  if (allowed('color', run.color) && !isSavedColor(run.color))
    errors.push(`${at} needs a color as #rrggbb.`)
  if (allowed('highlight', run.highlight) && !isSavedColor(run.highlight))
    errors.push(`${at} needs a highlight as #rrggbb.`)
  if (run.script !== undefined && !isOneOf(RICH_SCRIPTS, run.script))
    errors.push(`${at} has an unknown script.`)
  if (keys.includes('caps') && run.caps !== undefined && run.caps !== true)
    errors.push(`${at} needs caps as true when present.`)
  return errors
}
