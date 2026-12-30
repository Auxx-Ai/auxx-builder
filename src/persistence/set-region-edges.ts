/**
 * The Set's edge rules for slab region detection and Fill area (set schema 9): lines the user said
 * are not edges, and the PDF layer names whose lines are annotation.
 *
 *   regionEdges?: {
 *     ignores?: [{ id, documentId?, pageId?, segments?: number[], signature?: string, label?,
 *                  createdAt }],
 *     annotationLayers?: string[]
 *   }
 *
 * - **Not an edge** (one line's cluster): `segments`, the indices of the page's linework, with the
 *   page (`documentId` and `pageId`).
 * - **Ignore similar**: `signature` (`PageEdges.signatureOf`: `shape:<hash>` for a small cluster,
 *   `style:<width>:<stroke>:<fill>:<dash>` for a long line), on one page (with `documentId` and
 *   `pageId`) or on every page of the set's PDFs (neither).
 * - **Annotation layers**: absent reads as the default list (`PDF_REGION_SYMBOLS.annotationLayerNames`).
 *
 * Kept in `src/persistence` beside the set document, which validates it. Pure.
 */
import {
  isNonBlankText,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'

export interface SetEdgeIgnore {
  id: string
  /** The PDF of the page it applies to; absent with `pageId`: every page of the set's PDFs. */
  documentId?: string
  pageId?: string
  /** Not an edge: segment indices of the page's linework (with the page only). */
  segments?: number[]
  /** Ignore similar: the lines' signature (`shape:…` or `style:…`). */
  signature?: string
  /** What was ignored, as the Set panel lists it ("Symbol", "Lines 0.08 mm #000000"). */
  label?: string
  /** ISO 8601. */
  createdAt: string
}

export interface SetRegionEdges {
  /** Present only with at least one. */
  ignores?: SetEdgeIgnore[]
  /** PDF layer names whose lines are annotation (S8); absent: the default list. */
  annotationLayers?: string[]
}

export const SET_REGION_EDGES_KEYS = keysOf<SetRegionEdges>()(['ignores', 'annotationLayers'])
const IGNORE_KEYS = keysOf<SetEdgeIgnore>()([
  'id',
  'documentId',
  'pageId',
  'segments',
  'signature',
  'label',
  'createdAt',
])

/** The longest signature, label and layer name kept. */
const MAX_TEXT = 200

/** The errors of a set's `regionEdges` (absent is valid; never empty). */
export function regionEdgesErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!isPlainObject(value)) return ['The set’s edge rules must be an object.']
  const errors: string[] = []
  if (unsupportedKeys(value, SET_REGION_EDGES_KEYS).length)
    errors.push('The set’s edge rules have unsupported fields.')
  if (value.ignores === undefined && value.annotationLayers === undefined)
    errors.push('The set’s edge rules are absent when there are none, never empty.')
  if (value.ignores !== undefined) {
    if (!Array.isArray(value.ignores) || !value.ignores.length)
      errors.push('The set’s ignored lines must be a list of at least one, or absent.')
    else {
      const ids = new Set<string>()
      value.ignores.forEach((ignore, index) => {
        const where = `Ignored line ${index + 1}`
        if (!isPlainObject(ignore)) {
          errors.push(`${where} must be an object.`)
          return
        }
        if (unsupportedKeys(ignore, IGNORE_KEYS).length)
          errors.push(`${where} has unsupported fields.`)
        if (!isSafeId(ignore.id)) errors.push(`${where} needs a valid id.`)
        else if (ids.has(ignore.id)) errors.push(`${where} repeats the id “${ignore.id}”.`)
        else ids.add(ignore.id)
        const onPage = ignore.documentId !== undefined || ignore.pageId !== undefined
        if (onPage && !(isSafeId(ignore.documentId) && isSafeId(ignore.pageId)))
          errors.push(`${where} needs both its PDF and its page, or neither.`)
        const hasSegments = ignore.segments !== undefined
        const hasSignature = ignore.signature !== undefined
        if (hasSegments === hasSignature)
          errors.push(`${where} needs either its lines or a signature of similar lines.`)
        if (hasSegments) {
          const segments = ignore.segments
          if (
            !Array.isArray(segments) ||
            !segments.length ||
            !segments.every((s) => Number.isInteger(s) && (s as number) >= 0) ||
            new Set(segments).size !== segments.length
          )
            errors.push(`${where} needs a list of distinct line numbers.`)
          if (!onPage) errors.push(`${where} names lines, so it needs its page.`)
        }
        if (
          hasSignature &&
          (!isNonBlankText(ignore.signature) || (ignore.signature as string).length > MAX_TEXT)
        )
          errors.push(`${where} needs a signature.`)
        if (
          ignore.label !== undefined &&
          (typeof ignore.label !== 'string' || ignore.label.length > MAX_TEXT)
        )
          errors.push(`${where} has a label that cannot be saved.`)
        if (typeof ignore.createdAt !== 'string') errors.push(`${where} needs its time.`)
      })
    }
  }
  if (value.annotationLayers !== undefined) {
    const names = value.annotationLayers
    if (
      !Array.isArray(names) ||
      !names.every((name) => isNonBlankText(name) && (name as string).length <= MAX_TEXT)
    )
      errors.push('The set’s annotation layer names must be a list of names.')
  }
  return errors
}

/** `edges` with empty lists dropped; undefined when nothing is left. */
export function compactRegionEdges(edges: SetRegionEdges | undefined): SetRegionEdges | undefined {
  if (!edges) return undefined
  const out: SetRegionEdges = {}
  if (edges.ignores?.length) out.ignores = edges.ignores
  if (edges.annotationLayers) out.annotationLayers = edges.annotationLayers
  return out.ignores || out.annotationLayers ? out : undefined
}
