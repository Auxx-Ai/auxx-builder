/**
 * One list contract for every agent tool: a list takes `limit` and `cursor` and answers `total`,
 * `truncated` and, while rows are left, `nextCursor`. A list inside a larger answer that cannot
 * page (a report's updated ids, a reader's left-out parts) says what it left out with `<name>Total`
 * and a note (`cappedList`), never silently. Array truncations in agent tool code go through this
 * module: `no-bare-slice.test.ts` finds the rest.
 *
 * `offset` (the Estimator's lists, `query_elements`, `list_visual_searches`, …) is the deprecated
 * name of a cursor, still taken for one release and noted in the answer; given beside a cursor
 * naming another row it is refused, as an input alias with another value is.
 */
import { z } from 'zod'

/** The description of `cursor` on every list. */
export const CURSOR_DESCRIPTION =
  'The previous answer’s nextCursor, for the next page (absent: the first page).'

/** The sentence of a paged list's description. */
export const PAGED_DESCRIPTION =
  'Paged: limit and cursor (the answer’s nextCursor); total counts every match, truncated says rows are left.'

/** The note a list answers when it was given the deprecated `offset`. */
export const OFFSET_DEPRECATED_NOTE =
  'offset is deprecated and will be refused after this release: pass the answer’s nextCursor as cursor instead.'

/** `cursor` of a list's input: the `nextCursor` of the previous answer (opaque to the agent). */
export const cursorInput = z.string().min(1).optional().describe(CURSOR_DESCRIPTION)

/** `offset`, the deprecated name of a list's cursor (AT2: kept one release). */
export const offsetInput = z
  .number()
  .int()
  .min(0)
  .optional()
  .describe('Deprecated: use cursor. The rows to skip.')

/** `limit` of a list's input: at most `max` rows, `fallback` when absent. */
export const limitInput = (fallback: number, max: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .default(fallback)
    .describe(`Rows to return (default ${fallback}, at most ${max}).`)

/** The paging fields of a list's input, to spread into its `z.strictObject`. */
export const pagingInput = (fallback: number, max: number) => ({
  limit: limitInput(fallback, max),
  cursor: cursorInput,
})

/** The paging fields with the deprecated `offset` kept beside `cursor` (AT2). */
export const pagingInputWithOffset = (fallback: number, max: number) => ({
  ...pagingInput(fallback, max),
  offset: offsetInput,
})

/** What a list answers about its page (C2). */
export interface ListPageFields {
  /** Every row the list matched, on every page. */
  total: number
  /** True while rows are left after this page. */
  truncated: boolean
  /** The `cursor` of the next page, while rows are left. */
  nextCursor?: string
  /** The notes of the paging (the deprecated `offset`). */
  notes?: string[]
}

/** How a list is asked for one page: `limit`, and `cursor` or the deprecated `offset`. */
export interface ListPageRequest {
  limit: number
  cursor?: string | undefined
  offset?: number | undefined
}

/** The refusal of a cursor `tool` did not give, naming the next step (C9). */
export const badCursorRefusal = (tool: string): string =>
  `That cursor is not one ${tool} gave: pass the nextCursor of its last answer, or no cursor for the first page.`

/** The start of the page a cursor names, or null when it is not one this module wrote. */
export function cursorOffset(cursor: string | undefined): number | null {
  if (cursor === undefined) return 0
  if (!/^\d+$/.test(cursor)) return null
  const offset = Number(cursor)
  return Number.isSafeInteger(offset) ? offset : null
}

/** The cursor of the page starting at `offset`. */
export const cursorAt = (offset: number): string => String(offset)

/**
 * The refusal of a `cursor` and an `offset` naming different rows: `offset` is the old name of
 * `cursor`, and every old name given beside its new one with another value is refused (AT2, as
 * `../core/define.ts`' `aliasConflict` refuses the input aliases).
 */
export const cursorOffsetConflict = (tool: string): string =>
  `"offset" is the old name of "cursor" in ${tool}; give one of them (the two differ). Pass the answer's nextCursor as cursor.`

/**
 * The page of `rows` that `request` names (its `cursor`, else its deprecated `offset`, else the
 * first), with `total`, `truncated` and `nextCursor`; or the refusal of a cursor `tool` did not
 * give. A cursor and an offset together must name the same row (the cursor is used); naming
 * different rows is refused (`cursorOffsetConflict`).
 */
export function listPage<T>(
  rows: readonly T[],
  request: ListPageRequest,
  tool: string,
): { rows: T[]; page: ListPageFields } | string {
  const fromCursor = request.cursor !== undefined
  const start = fromCursor ? cursorOffset(request.cursor) : (request.offset ?? 0)
  if (start === null || start < 0) return badCursorRefusal(tool)
  if (fromCursor && request.offset !== undefined && request.offset !== start)
    return cursorOffsetConflict(tool)
  const limit = Math.max(0, Math.floor(request.limit))
  const shown = rows.slice(start, start + limit)
  const next = start + shown.length
  const truncated = next < rows.length
  return {
    rows: shown,
    page: {
      total: rows.length,
      truncated,
      ...(truncated ? { nextCursor: cursorAt(next) } : {}),
      ...(!fromCursor && request.offset !== undefined ? { notes: [OFFSET_DEPRECATED_NOTE] } : {}),
    },
  }
}

/**
 * A page's fields (`listPage`) with `more` and `nextOffset`, the names the Estimator's and the
 * drawing index's lists answered before C2, kept beside `truncated` and `nextCursor` for one
 * release.
 */
export function offsetPageFields(page: ListPageFields): ListPageFields & {
  more?: true
  nextOffset?: number
} {
  return {
    ...page,
    ...(page.nextCursor ? { more: true as const, nextOffset: Number(page.nextCursor) } : {}),
  }
}

/** A capped list's rows, and how many there were. */
export interface CappedList<T> {
  rows: T[]
  total: number
  truncated: boolean
}

/** The first `max` of `rows`, with the count of every row (`truncated` when some were left out). */
export function capList<T>(rows: readonly T[], max: number): CappedList<T> {
  const shown = rows.slice(0, Math.max(0, Math.floor(max)))
  return { rows: shown, total: rows.length, truncated: shown.length < rows.length }
}

/**
 * A list field of a larger answer that cannot page: `{ [name]: the first max rows }`, and when
 * some were left out `<name>Total`, the count of every row (C2: never silent). `map` maps the rows
 * kept. `cappedNote` words the same for a tool's `notes`.
 */
export function cappedList<K extends string, T, U = T>(
  name: K,
  rows: readonly T[],
  max: number,
  map?: (row: T, index: number) => U,
): { [P in K]: U[] } & { [P in `${K}Total`]?: number } {
  const capped = capList(rows, max)
  const out = map ? capped.rows.map(map) : (capped.rows as unknown as U[])
  return (capped.truncated ? { [name]: out, [`${name}Total`]: capped.total } : { [name]: out }) as {
    [P in K]: U[]
  } & { [P in `${K}Total`]?: number }
}

/** The note of a list `name` shown `shown` of `total` (C2: never silent). */
export const cappedNote = (
  name: string,
  shown: number,
  total: number,
  howToReadAll?: string,
): string =>
  `${name}: the first ${shown} of ${total} are listed (${name}Total).${howToReadAll ? ` ${howToReadAll}` : ''}`
