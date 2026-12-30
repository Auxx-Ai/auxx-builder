/**
 * Edge tags in the Markups List: an area's, perimeter's or Linear's row expands into one row per
 * edge tag (a value of a set that applies to edges) with the length of its edges, then one for its
 * untagged edges, as a count's row expands into its points. Lengths are the markup's as drawn
 * (`markupEdgeLengths`: not cut by zones, not multiplied, as the list's other quantity cells). A
 * row's length goes in the Length column, else Total length, else after its label; the CSV writes
 * it as that column's plain number.
 */
import {
  edgeChainsOf,
  edgeTagsOfVertex,
  hasTaggableEdges,
  type PdfEdgeTagMarkup,
} from '../model/edge-tags'
import { edgeTagLengths, markupEdgeLengths } from '../takeoff/edge-lengths'
import type { MarkupsListEntry } from './entries'

/** One edge tag row of a markup. */
export interface MarkupsListEdgeTag {
  /** Stable within the markup: `<set id>:<value>`, `untagged`. */
  key: string
  /** "Edge type · Glazing system", "Untagged edges". */
  label: string
  /** Real length, mm. */
  lengthMm: number
}

/** The label of the untagged edges' row. */
export const UNTAGGED_EDGES_ROW = 'Untagged edges'

/**
 * Whether a list entry's row expands into edge tag rows: a measured area, perimeter or Linear with
 * a tag on an edge (a cheap test: no lengths are measured).
 */
export function hasEdgeTagRows(entry: MarkupsListEntry): boolean {
  if (!entry.format || !hasTaggableEdges(entry.markup.kind)) return false
  return edgeChainsOf(entry.markup as PdfEdgeTagMarkup).some((chain) =>
    // An edge's tags are its tags fields' values, or the old `edgeTags`.
    chain.vertices.some((vertex) => {
      const tags = edgeTagsOfVertex(vertex)
      return !!tags && Object.values(tags).some((names) => names.length)
    }),
  )
}

/**
 * The edge tag rows of a list entry: per tag with a length, in set and value order, then the
 * untagged edges; none for a markup without tagged edges or without a scale.
 */
export function markupsListEdgeTags(entry: MarkupsListEntry): MarkupsListEdgeTag[] {
  if (!hasTaggableEdges(entry.markup.kind)) return []
  const lengths = markupEdgeLengths(entry.document, entry.markup)
  if (!lengths) return []
  const tags = edgeTagLengths(entry.document, lengths)
  if (!tags.length) return []
  const out = tags.map(
    (tag): MarkupsListEdgeTag => ({
      key: `${tag.setId}:${tag.value}`,
      label: `${tag.setName} · ${tag.value}`,
      lengthMm: tag.lengthMm,
    }),
  )
  if (lengths.untaggedMm > 0)
    out.push({ key: 'untagged', label: UNTAGGED_EDGES_ROW, lengthMm: lengths.untaggedMm })
  return out
}
