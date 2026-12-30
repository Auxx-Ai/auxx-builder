/**
 * PDF layers: the optional content groups of a file with their default visibility, in the order the
 * file lists them for display (`/OCProperties /D /Order`), groups the order omits at the end
 * (decision 12; the left panel's Layers section). Pure: the reader passes pdf.js's
 * `OptionalContentConfig` order and groups.
 */

/** One layer row. `id` is the group's object reference as pdf.js names it (for example `12R`). */
export interface PdfLayer {
  id: string
  name: string
  /** Shown when the file is opened (its default configuration, display intent). */
  visibleByDefault: boolean
  /** Nesting under the order's labelled entries, from 0. */
  depth: number
}

/** An order entry of pdf.js: a group id, or a labelled nested list. */
export type PdfLayerOrderEntry =
  | string
  | { name: string | null; order: readonly PdfLayerOrderEntry[] }

/** A group as pdf.js gives it (only what is read here). */
export interface PdfLayerGroup {
  name: string | null
  visible: boolean
}

/**
 * The layer rows from the configuration's `order` (pdf.js `getOrder()`) and its groups (iterated
 * `[id, group]`). A group listed twice is listed once; ids the order names but the file does not
 * define are skipped.
 */
export function layerList(
  order: readonly PdfLayerOrderEntry[] | null | undefined,
  groups: Iterable<readonly [string, PdfLayerGroup]>,
): PdfLayer[] {
  const byId = new Map(groups)
  const rows: PdfLayer[] = []
  const seen = new Set<string>()
  const add = (id: string, depth: number) => {
    const group = byId.get(id)
    if (!group || seen.has(id)) return
    seen.add(id)
    rows.push({ id, name: group.name?.trim() || id, visibleByDefault: group.visible, depth })
  }
  const visit = (entries: readonly PdfLayerOrderEntry[], depth: number) => {
    for (const entry of entries) {
      if (typeof entry === 'string') add(entry, depth)
      else if (entry && Array.isArray(entry.order)) visit(entry.order, depth + (entry.name ? 1 : 0))
    }
  }
  visit(order ?? [], 0)
  for (const id of byId.keys()) add(id, 0)
  return rows
}

/** A stable key for a layer visibility override, for tile cache keys (empty when none). */
export function layerVisibilityKey(
  visibility: Readonly<Record<string, boolean>> | undefined,
): string {
  if (!visibility) return ''
  return Object.keys(visibility)
    .sort()
    .map((id) => `${id}:${visibility[id] ? 1 : 0}`)
    .join(',')
}
