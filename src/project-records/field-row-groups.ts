/**
 * The Fields rows' grouping rule, neutral: a list of more than `FIELD_ROWS_FLAT_AT_MOST` counted
 * rows stands in groups by kind, in a fixed order (Choices, Sizes, Numbers, Extras, Viewing,
 * Calculated, Measures); Choices, Sizes and Numbers open at first, the others closed unless the
 * caller's `reveal` says they hold a value. A shorter list stays flat. The PDF Inspector's Fields
 * rows (`pdf/inspector/field-row-groups.ts`) and the family editor's Preview rows
 * (`ui/family-editor-inspector.tsx`, through the re-export in `ui/field-rows/field-row-groups.ts`)
 * both group through this; each says which group a row is in and what reveals a group. No PDF,
 * family, React or DOM imports: the headless PDF reader loads it.
 */

/** At most this many rows: flat, since groups would only add headers. */
export const FIELD_ROWS_FLAT_AT_MOST = 6

/** The groups by kind, the same words in every Fields list. */
export type FieldRowGroupId =
  | 'choices'
  | 'sizes'
  | 'numbers'
  | 'extras'
  | 'viewing'
  | 'calculated'
  | 'measures'

/** Every group in the order the rows draw them. */
export const FIELD_ROW_GROUP_ORDER: readonly FieldRowGroupId[] = [
  'choices',
  'sizes',
  'numbers',
  'extras',
  'viewing',
  'calculated',
  'measures',
]

/** The groups a person types in: open at first. */
export const FIELD_ROW_GROUPS_OPEN_AT_FIRST: ReadonlySet<FieldRowGroupId> = new Set([
  'choices',
  'sizes',
  'numbers',
])

/** The groups' titles. */
export const FIELD_ROW_GROUP_TITLES: Readonly<Record<FieldRowGroupId, string>> = {
  choices: 'Choices',
  sizes: 'Sizes',
  numbers: 'Numbers',
  extras: 'Extras',
  viewing: 'Viewing',
  calculated: 'Calculated',
  measures: 'Measures',
}

/** One group of rows. */
export interface FieldRowGroup<Row, Id extends string = FieldRowGroupId> {
  id: Id
  title: string
  /** In the list's order. */
  rows: Row[]
  defaultOpen: boolean
  /** Opens it though it starts closed (a group holding a value). */
  reveal: boolean
}

export interface FieldRowGroupRule<Row, Id extends string = FieldRowGroupId> {
  /** The group a row stands in. */
  groupOf: (row: Row) => Id
  /** Whether a group that starts closed opens for its rows. Default: never. */
  reveal?: (id: Id, rows: readonly Row[]) => boolean
  /** Whether a row counts toward the flat threshold. Default: every row. */
  counts?: (row: Row) => boolean
  /** Default: `FIELD_ROW_GROUP_TITLES`. */
  title?: (id: Id) => string
  /** Default: `FIELD_ROW_GROUP_ORDER`; a group not listed draws no rows. */
  order?: readonly Id[]
  /** Default: `FIELD_ROW_GROUPS_OPEN_AT_FIRST`. */
  openAtFirst?: ReadonlySet<Id>
}

/** Whether a list of `count` counted rows draws flat. */
export const fieldRowsStayFlat = (count: number): boolean => count <= FIELD_ROWS_FLAT_AT_MOST

/** The groups with rows, in order; null: draw the list flat. */
export function groupFieldRows<Row, Id extends string = FieldRowGroupId>(
  rows: readonly Row[],
  rule: FieldRowGroupRule<Row, Id>,
): FieldRowGroup<Row, Id>[] | null {
  const counted = rule.counts ? rows.filter(rule.counts) : rows
  if (fieldRowsStayFlat(counted.length)) return null
  const order = rule.order ?? (FIELD_ROW_GROUP_ORDER as readonly string[] as readonly Id[])
  const openAtFirst =
    rule.openAtFirst ?? (FIELD_ROW_GROUPS_OPEN_AT_FIRST as ReadonlySet<string> as ReadonlySet<Id>)
  const title =
    rule.title ?? ((id: Id) => FIELD_ROW_GROUP_TITLES[id as unknown as FieldRowGroupId] ?? id)
  const byGroup = new Map<Id, Row[]>()
  for (const row of rows) {
    const id = rule.groupOf(row)
    const list = byGroup.get(id)
    if (list) list.push(row)
    else byGroup.set(id, [row])
  }
  return order.flatMap((id) => {
    const list = byGroup.get(id)
    if (!list) return []
    const defaultOpen = openAtFirst.has(id)
    return [
      {
        id,
        title: title(id),
        rows: list,
        defaultOpen,
        reveal: !defaultOpen && (rule.reveal?.(id, list) ?? false),
      },
    ]
  })
}
