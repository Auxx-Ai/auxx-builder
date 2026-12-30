/**
 * The Set's edge rules as the readers take them: what applies to one page (`regionEdgeInputFor`),
 * the basis a page's `regions` entry, Pick region's page and Fill area's face map are current
 * against (`regionEdgesBasis`), and the edits of the rules (Not an edge, Ignore similar, the
 * annotation layer names). Pure and worker-safe: the regions pass (`./regions-pass.ts`) and the
 * face map job read it.
 *
 * The saved shape is `SetRegionEdges` (`src/persistence/set-region-edges.ts`, set schema 9).
 */
import { PDF_REGION_SYMBOLS } from '../../config/pdf-policy'
import type { SetEdgeIgnore, SetRegionEdges } from '../../persistence/set-region-edges'

/** What a page's readers take of the edge rules (`RegionsInput`'s `ignore`, layers). */
export interface RegionEdgeInput {
  /** Segment indices and signatures ignored on the page; absent: none. */
  ignore?: { segments: number[]; signatures: string[] }
  /** Annotation layer names (S8); absent: the default list. */
  annotationLayers?: string[]
  /** Optional content group ids to their names (the reader's `layers()`); absent: the ids. */
  layerNames?: Record<string, string>
}

/** Whether `ignore` applies to page `pageId` of `documentId`. */
export const ignoreApplies = (ignore: SetEdgeIgnore, documentId: string, pageId: string) =>
  ignore.pageId === undefined || (ignore.documentId === documentId && ignore.pageId === pageId)

/** The ignores of `edges` applying to a page, in order. */
export function ignoresFor(
  edges: SetRegionEdges | null | undefined,
  documentId: string,
  pageId: string,
): SetEdgeIgnore[] {
  return (edges?.ignores ?? []).filter((ignore) => ignoreApplies(ignore, documentId, pageId))
}

/** The readers' input of a page (see `RegionEdgeInput`). */
export function regionEdgeInputFor(
  edges: SetRegionEdges | null | undefined,
  documentId: string,
  pageId: string,
  layerNames?: Record<string, string> | null,
): RegionEdgeInput {
  const segments = new Set<number>()
  const signatures = new Set<string>()
  for (const ignore of ignoresFor(edges, documentId, pageId)) {
    for (const s of ignore.segments ?? []) segments.add(s)
    if (ignore.signature) signatures.add(ignore.signature)
  }
  const out: RegionEdgeInput = {}
  if (segments.size || signatures.size)
    out.ignore = {
      segments: [...segments].sort((a, b) => a - b),
      signatures: [...signatures].sort(),
    }
  if (edges?.annotationLayers) out.annotationLayers = [...edges.annotationLayers]
  if (layerNames && Object.keys(layerNames).length) out.layerNames = { ...layerNames }
  return out
}

const fnv = (text: string) => {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16)
}

/**
 * The basis of a page's readings against the edge rules: empty without ignores and with the
 * default layer names (so entries read before `SYM-4` stay current), else a short hash. The
 * file's layer names are left out: they change only with the file.
 */
export function regionEdgesBasis(input: RegionEdgeInput): string {
  const parts: string[] = []
  if (input.ignore)
    parts.push(`i${input.ignore.segments.join(',')};${input.ignore.signatures.join(';')}`)
  const layers = input.annotationLayers
  const defaults = PDF_REGION_SYMBOLS.annotationLayerNames
  if (layers && (layers.length !== defaults.length || layers.some((n, i) => n !== defaults[i])))
    parts.push(`l${layers.join(',')}`)
  return parts.length ? fnv(parts.join('|')) : ''
}

/** A new ignore's id. */
export const newIgnoreId = () => `ign-${crypto.randomUUID()}`

/** `edges` with `ignore` added (an ignore of the same scope and signature is not added twice). */
export function withIgnore(
  edges: SetRegionEdges | null | undefined,
  ignore: SetEdgeIgnore,
): SetRegionEdges {
  const ignores = edges?.ignores ?? []
  const same =
    ignore.signature !== undefined &&
    ignores.some(
      (other) =>
        other.signature === ignore.signature &&
        other.documentId === ignore.documentId &&
        other.pageId === ignore.pageId,
    )
  return { ...(edges ?? {}), ignores: same ? [...ignores] : [...ignores, ignore] }
}

/** `edges` without the ignore `id`. */
export function withoutIgnore(
  edges: SetRegionEdges | null | undefined,
  id: string,
): SetRegionEdges {
  return { ...(edges ?? {}), ignores: (edges?.ignores ?? []).filter((item) => item.id !== id) }
}

/** `edges` with the annotation layer names `names` (null: back to the default list). */
export function withAnnotationLayers(
  edges: SetRegionEdges | null | undefined,
  names: readonly string[] | null,
): SetRegionEdges {
  const { annotationLayers: _, ...rest } = edges ?? {}
  return names ? { ...rest, annotationLayers: [...names] } : rest
}

/** Layer names typed as a list ("ANNO, SYMB; TEXT"): trimmed, upper case, no repeats. */
export function parseLayerNames(text: string): string[] {
  const out: string[] = []
  for (const part of text.split(/[,;\n]/)) {
    const name = part.trim().toUpperCase()
    if (name && !out.includes(name)) out.push(name)
  }
  return out
}

/** The annotation layer names in effect: the set's, else the default list. */
export const annotationLayersOf = (edges: SetRegionEdges | null | undefined): readonly string[] =>
  edges?.annotationLayers ?? PDF_REGION_SYMBOLS.annotationLayerNames

/** A signature in words, for the chip and the Set panel. */
export function signatureLabel(signature: string): string {
  if (signature.startsWith('shape:')) return 'Symbols of this shape'
  const [, width, stroke, fill, dash] = signature.split(':')
  const parts = [`Lines ${width ?? '?'} mm`]
  if (stroke && stroke !== '-') parts.push(stroke)
  if (fill && fill !== '-') parts.push(`filled ${fill}`)
  if (dash === 'dash') parts.push('dashed')
  return parts.join(', ')
}

/** An ignore in words: what and where. */
export function ignoreLabel(
  ignore: SetEdgeIgnore,
  pageName: (documentId: string, pageId: string) => string | null,
): string {
  const what = ignore.segments
    ? `${ignore.label ?? 'Line'} (${ignore.segments.length} line${ignore.segments.length === 1 ? '' : 's'})`
    : (ignore.label ?? signatureLabel(ignore.signature ?? ''))
  const where =
    ignore.documentId && ignore.pageId
      ? (pageName(ignore.documentId, ignore.pageId) ?? 'one page')
      : 'every page'
  return `${what}, ${where}`
}
