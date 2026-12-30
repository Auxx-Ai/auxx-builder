/** Saved text references are identities, never brace-token syntax or rendered values. */
export type ParameterTextSource = 'project' | 'sheet' | 'view' | 'family' | 'item' | 'system'
export interface ParameterTextFormat {
  date?: 'iso' | 'short' | 'long'
  precision?: number
  units?: 'mm' | 'cm' | 'm' | 'in' | 'ft'
}
export interface ParameterTextReference {
  kind: 'reference'
  source: ParameterTextSource
  parameterId: string
  /** Label at insertion, used only when the definition is missing. */
  label?: string
  format?: ParameterTextFormat
  /**
   * Schema 254 (`label-rows`, a Revit label row): the reference with the text around it, drawn only
   * when its value is not blank. A blank value draws nothing, not its prefix, suffix or separator
   * (`parameterTextRowLine`). Absent: the reference alone, its value drawn as it is.
   */
  row?: ParameterTextRow
}
/** A label row's text around its reference (no line breaks: a row on a new line follows one). */
export interface ParameterTextRow {
  /** The separator before the row (spaces), left out when nothing is drawn before it on its line. */
  before?: string
  prefix?: string
  suffix?: string
}
/** The fields a saved reference run may hold. */
export const PARAMETER_TEXT_REFERENCE_KEYS: readonly string[] = [
  'kind',
  'source',
  'parameterId',
  'label',
  'format',
  'row',
]
const ROW_KEYS: readonly string[] = ['before', 'prefix', 'suffix']
const ROW_TEXT_MAX = 200
/** A copy of a reference's saved fields (no emphasis or other keys). */
export function copyParameterTextReference(run: ParameterTextReference): ParameterTextReference {
  const { kind, source, parameterId, label, format, row } = run
  return {
    kind,
    source,
    parameterId,
    ...(label !== undefined ? { label } : {}),
    ...(format !== undefined ? { format: structuredClone(format) } : {}),
    ...(row !== undefined ? { row: { ...row } } : {}),
  }
}
/** The reference whose value is read: `run` without its row (the same object when it has none). */
export function parameterTextValueReference<R extends ParameterTextReference>(run: R): R {
  if (run.row === undefined) return run
  const { row: _row, ...rest } = run
  return rest as R
}
/** One run of a line given to `parameterTextRowLine`: its text or resolved value, and its row. */
export interface ParameterTextLineItem<T> {
  item: T
  /** A literal's text, a reference's resolved value. */
  text: string
  row?: ParameterTextRow
}
/**
 * One line of label text with its rows applied (Revit's label rows): a row whose value is blank
 * (empty or whitespace) draws nothing; a shown row draws its separator (only when something not
 * blank is drawn before it on the line), prefix, value and suffix. Other runs draw as they are.
 * `dropped`: a row was left out and nothing but whitespace remains, so the line is not drawn at all
 * (no blank line where every row is empty).
 */
export function parameterTextRowLine<T>(items: readonly ParameterTextLineItem<T>[]): {
  pieces: { item: T; text: string }[]
  dropped: boolean
} {
  const pieces: { item: T; text: string }[] = []
  let shown = false
  let hidden = false
  for (const { item, text, row } of items) {
    if (!row) {
      pieces.push({ item, text })
      if (text.trim()) shown = true
      continue
    }
    if (!text.trim()) {
      hidden = true
      continue
    }
    pieces.push({
      item,
      text: `${shown ? (row.before ?? '') : ''}${row.prefix ?? ''}${text}${row.suffix ?? ''}`,
    })
    shown = true
  }
  return { pieces, dropped: hidden && !shown }
}
/**
 * Text resolved line by line with its rows applied (`parameterTextRowLine`): `valueOf` gives a
 * reference's value (without its row). Text without rows resolves as the runs joined.
 */
export function resolveParameterTextRows(
  text: ParameterText,
  valueOf: (run: ParameterTextReference) => string,
): string {
  const runs = parameterTextRuns(text)
  if (!runs.some((run) => run.kind === 'reference' && run.row !== undefined))
    return runs.map((run) => (run.kind === 'literal' ? run.text : valueOf(run))).join('')
  const lines: ParameterTextLineItem<null>[][] = [[]]
  for (const run of runs) {
    if (run.kind === 'reference') {
      lines[lines.length - 1].push({
        item: null,
        text: valueOf(parameterTextValueReference(run)),
        ...(run.row ? { row: run.row } : {}),
      })
      continue
    }
    run.text.split('\n').forEach((part, index) => {
      if (index > 0) lines.push([])
      if (part) lines[lines.length - 1].push({ item: null, text: part })
    })
  }
  return lines
    .map(parameterTextRowLine)
    .filter((line) => !line.dropped)
    .map((line) => line.pieces.map((piece) => piece.text).join(''))
    .join('\n')
}
/** A reference's text in previews: its row's separator and prefix, `[label]`, its suffix. */
export const parameterReferencePreview = (run: ParameterTextReference): string =>
  `${run.row?.before ?? ''}${run.row?.prefix ?? ''}[${run.label ?? run.parameterId}]${run.row?.suffix ?? ''}`
export type ParameterTextRun = { kind: 'literal'; text: string } | ParameterTextReference
/** Plain strings are literal text. References are saved as runs. */
export type ParameterText = string | readonly ParameterTextRun[]
export const parameterTextRuns = (text: ParameterText): ParameterTextRun[] =>
  typeof text === 'string' ? [{ kind: 'literal', text }] : [...text]
export const parameterTextPreview = (text: ParameterText): string =>
  parameterTextRuns(text)
    .map((r) => (r.kind === 'literal' ? r.text : parameterReferencePreview(r)))
    .join('')
export const parameterTextLength = (text: ParameterText): number =>
  parameterTextPreview(text).length
export const parameterTextHasContent = (text: ParameterText): boolean =>
  parameterTextRuns(text).some((r) => r.kind === 'reference' || r.text.trim().length > 0)
export function parameterTextErrors(text: unknown, maxLength = 2000): string[] {
  if (typeof text === 'string')
    return text.trim() && text.length <= maxLength ? [] : ['Invalid text content']
  if (!Array.isArray(text) || text.length > maxLength) return ['Invalid text content']
  const sources: readonly string[] = ['project', 'sheet', 'view', 'family', 'item', 'system']
  for (const r of text) {
    if (!r || typeof r !== 'object') return ['Invalid text run']
    if (r.kind === 'literal') {
      if (typeof r.text !== 'string' || Object.keys(r).some((k) => !['kind', 'text'].includes(k)))
        return ['Invalid literal text run']
    } else if (r.kind === 'reference') {
      if (
        !sources.includes(r.source) ||
        typeof r.parameterId !== 'string' ||
        !r.parameterId ||
        r.parameterId.length > 200 ||
        (r.label !== undefined && typeof r.label !== 'string') ||
        Object.keys(r).some((k) => !PARAMETER_TEXT_REFERENCE_KEYS.includes(k))
      )
        return ['Invalid parameter text reference']
      const row = r.row
      if (
        row !== undefined &&
        (!row ||
          typeof row !== 'object' ||
          Array.isArray(row) ||
          Object.entries(row).some(
            ([k, v]) =>
              !ROW_KEYS.includes(k) ||
              typeof v !== 'string' ||
              v.length > ROW_TEXT_MAX ||
              /[\r\n]/.test(v),
          ))
      )
        return ['Invalid parameter text row']
      const f = r.format
      if (
        f !== undefined &&
        (!f ||
          typeof f !== 'object' ||
          Array.isArray(f) ||
          Object.keys(f).some((k) => !['date', 'precision', 'units'].includes(k)) ||
          (f.date !== undefined && !['iso', 'short', 'long'].includes(f.date)) ||
          (f.units !== undefined && !['mm', 'cm', 'm', 'in', 'ft'].includes(f.units)) ||
          (f.precision !== undefined &&
            (!Number.isInteger(f.precision) || f.precision < 0 || f.precision > 8)))
      )
        return ['Invalid parameter text format']
    } else return ['Invalid text run kind']
  }
  return parameterTextHasContent(text) && parameterTextLength(text) <= maxLength
    ? []
    : ['Invalid text content']
}
export function normalizeParameterText(text: ParameterText): ParameterText {
  if (typeof text === 'string') return text.replace(/\r\n?/g, '\n')
  const runs: ParameterTextRun[] = []
  for (const run of text) {
    if (run.kind === 'reference') runs.push(structuredClone(run))
    else {
      const literal = run.text.replace(/\r\n?/g, '\n')
      if (!literal) continue
      const last = runs.at(-1)
      if (last?.kind === 'literal') last.text += literal
      else runs.push({ kind: 'literal', text: literal })
    }
  }
  return runs.some((r) => r.kind === 'reference')
    ? runs
    : runs.map((r) => (r.kind === 'literal' ? r.text : '')).join('')
}

/**
 * The name of sheet field `key` where no sheet gives it a label ("drawnBy" reads "Drawn by"): the
 * key split at capitals (the family editor's samples and pickers).
 */
export function sheetFieldName(key: string): string {
  const words = key
    .replace(/([A-Z])/g, ' $1')
    .toLowerCase()
    .trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Legacy custom sheet fields requested by a title block's typed sheet references. */
export function titleBlockFamilyFieldKeys(family: {
  parts?: readonly {
    kind: string
    /** Schema 125: a text part's rich content (`DesignRichText`); its reference runs are read. */
    content?: { paragraphs: readonly { runs: readonly object[] }[] }
  }[]
}): string[] {
  const keys: string[] = []
  for (const part of family.parts ?? []) {
    if (part.kind !== 'text' || part.content === undefined) continue
    const runs = part.content.paragraphs.flatMap(
      (paragraph) => paragraph.runs as readonly Partial<ParameterTextReference>[],
    )
    for (const run of runs)
      if (
        typeof run.parameterId === 'string' &&
        run.kind === 'reference' &&
        run.source === 'sheet' &&
        run.parameterId.startsWith('field.')
      ) {
        const key = run.parameterId.slice(6)
        if (!keys.includes(key)) keys.push(key)
      }
  }
  return keys
}

/** Semantic reference identity ignores insertion labels and empty literal runs. */
export function isSingleParameterTextReference(
  text: ParameterText | undefined,
  source: ParameterTextSource,
  id: string,
): boolean {
  if (text === undefined) return false
  const runs = parameterTextRuns(text).filter((run) => run.kind !== 'literal' || run.text !== '')
  return (
    runs.length === 1 &&
    runs[0].kind === 'reference' &&
    runs[0].source === source &&
    runs[0].parameterId === id
  )
}
