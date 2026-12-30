/**
 * The badge text field's pure model: literal text and badges, and the picker's groups. No
 * ProseMirror and no React here, so the field's shell loads it with its chunk and tests run it in
 * Node. Design-free.
 */
import type { FormulaTokenKind } from './formula-field-model'

/** Literal text, or a badge: an opaque `key` the host gives meaning to, and its label. */
export type BadgeTextSegment =
  | { kind: 'text'; text: string }
  | { kind: 'badge'; key: string; label: string }

/** Something the picker offers: a badge to insert, under `group`. */
export interface BadgeTextItem {
  key: string
  label: string
  group: string
  kind?: FormulaTokenKind
  /** A sample value: the row's secondary text. */
  sample?: string
}

/** The plain text of segments (badges by their label). */
export const badgeTextPlain = (segments: readonly BadgeTextSegment[]): string =>
  segments.map((segment) => (segment.kind === 'text' ? segment.text : segment.label)).join('')

/**
 * The picker's groups for a query (in the order first met; labels that start with the query
 * first). The query matches the label or the group.
 */
export function badgeTextGroups(
  items: readonly BadgeTextItem[],
  query: string,
): { heading: string; items: BadgeTextItem[] }[] {
  const q = query.trim().toLowerCase()
  const groups = new Map<string, BadgeTextItem[]>()
  for (const item of items) {
    if (q && !`${item.label} ${item.group}`.toLowerCase().includes(q)) continue
    const list = groups.get(item.group) ?? []
    list.push(item)
    groups.set(item.group, list)
  }
  const starts = (item: BadgeTextItem) => (item.label.toLowerCase().startsWith(q) ? 0 : 1)
  return [...groups].map(([heading, list]) => ({
    heading,
    items: q ? [...list].sort((a, b) => starts(a) - starts(b)) : list,
  }))
}
