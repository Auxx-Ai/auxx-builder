/**
 * Shorter list results (improvement log IL-53): a list tool's `fields` keeps only the named fields
 * of each item, and `compact: true` writes the items as one array per item under a `columns` row
 * instead of an object per item, so a long list does not repeat every key. Shared by the design's
 * `list_records` and the PDF's `list_sheets`.
 */
import { z } from 'zod'

/** The `fields` input of a list tool over items with the keys `keys`. */
export function fieldsInput<const K extends readonly [string, ...string[]]>(keys: K) {
  return z
    .array(z.enum(keys))
    .min(1)
    .optional()
    .describe('Only these fields of each item (in this order); default every field.')
}

/** The `compact` input of a list tool. */
export const compactInput = z
  .boolean()
  .default(false)
  .describe(
    'true: the items as { columns, rows }, one array per item in the order of columns (null where an item has no value), instead of one object per item. Much shorter for long lists.',
  )

/**
 * The `detail` input of a read tool that answers short by default (agent token budget, Q5): `short`
 * keeps the fields that tell items apart, `full` every field.
 */
export const detailInput = z.enum(['short', 'full']).default('short').describe('full: every field')

/** Items as a list tool returns them: objects (`key`), or columns and rows when compact. */
export type ShapedItems<Key extends string> =
  | { [P in Key]: Record<string, unknown>[] }
  | { columns: string[]; rows: unknown[][] }

/**
 * `items` with only `fields` kept (every field when absent), under `key`; with `compact` as
 * `{ columns, rows }`, the columns being `fields` or every key the items have, in the order first
 * met.
 */
export function shapeItems<Key extends string>(
  key: Key,
  items: readonly object[],
  options: { fields?: readonly string[]; compact?: boolean },
): ShapedItems<Key> {
  const { fields, compact } = options
  const columns = fields ? [...fields] : keysOf(items)
  if (compact)
    return {
      columns,
      rows: items.map((item) =>
        columns.map((column) => (item as Record<string, unknown>)[column] ?? null),
      ),
    }
  const objects = fields
    ? items.map((item) => {
        const out: Record<string, unknown> = {}
        for (const field of fields)
          if ((item as Record<string, unknown>)[field] !== undefined)
            out[field] = (item as Record<string, unknown>)[field]
        return out
      })
    : (items as Record<string, unknown>[])
  return { [key]: objects } as ShapedItems<Key>
}

function keysOf(items: readonly object[]): string[] {
  const keys = new Set<string>()
  for (const item of items) for (const key of Object.keys(item)) keys.add(key)
  return [...keys]
}
