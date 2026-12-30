/**
 * What an imported markup keeps of its source annotation (schema 5, brief decisions 3 and 4):
 * `markup.imported`. Until the markup is edited (`editedSinceImport` false) Export writes the
 * original annotation dictionary and appearance back unchanged; after an edit it writes our keys
 * and appearance plus the keys of `extra` that do not conflict with the edit.
 */

/**
 * The source annotation of an imported markup.
 *
 * - `annotationRef`: the annotation's indirect reference in the source PDF (`source.assetId`'s
 *   bytes), as `"<object> <generation> R"` (for example `"12 0 R"`). Export of an untouched markup
 *   copies this object from the original file.
 * - `nm`: the annotation's `/NM` (Bluebeam always writes one), `null` when the file has none. Export
 *   keeps it as the markup's `/NM` so groups (`/GroupNesting`) and replies keep resolving.
 * - `extra`: the keys we do not model, as one serialized PDF dictionary (`"<< /BSIColumnData [...]
 *   /GroupNesting [...] >>"`; `"<<>>"` when none), with indirect references resolved inline. Export
 *   parses it into the new file's context (pdf-lib) and writes its keys back.
 * - `appearanceAssetId`: the original appearance (`/AP /N`) copied into the asset store as a
 *   one-page PDF, only when the markup has unmodeled drawing keys (line style, pattern, rich text,
 *   curves, `/Shape`); absent otherwise. Drawn instead of our appearance until edited.
 * - `editedSinceImport`: set by the markup command funnel when a command changes the markup's
 *   geometry or style; status, comments, layer and group changes leave it false.
 * - `valueText`: an imported measurement's value as the file states it (`/Contents`), so the Markups
 *   List can show where our value differs by more than display precision (B4). Absent otherwise.
 */
export interface PdfImportedAnnotation {
  annotationRef: string
  nm: string | null
  extra: string
  appearanceAssetId?: string
  editedSinceImport: boolean
  valueText?: string
}

/** `extra` with no unmodeled keys. */
export const EMPTY_IMPORTED_EXTRA = '<<>>'

const ANNOTATION_REF = /^(\d+) (\d+) R$/

/** An annotation reference as saved: `"<object> <generation> R"`, object ≥ 1. */
export function isAnnotationRef(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = ANNOTATION_REF.exec(value)
  return !!match && Number(match[1]) >= 1 && Number.isSafeInteger(Number(match[1]))
}

export function formatAnnotationRef(objectNumber: number, generation = 0): string {
  return `${objectNumber} ${generation} R`
}

/** The object and generation numbers of a saved reference, or `null` when it is not one. */
export function parseAnnotationRef(
  ref: string,
): { objectNumber: number; generation: number } | null {
  if (!isAnnotationRef(ref)) return null
  const [objectNumber, generation] = ref.split(' ').map(Number)
  return { objectNumber, generation }
}

/** A serialized PDF dictionary as `extra` saves it (only the outer delimiters are checked here). */
export const isImportedExtra = (value: unknown): value is string =>
  typeof value === 'string' && value.trimStart().startsWith('<<') && value.trimEnd().endsWith('>>')

/**
 * The markup with `editedSinceImport` set; the same object when it was not imported or is already
 * marked. For the markup command funnel (geometry and style changes only).
 */
export function markEditedSinceImport<M extends { imported?: PdfImportedAnnotation }>(
  markup: M,
): M {
  if (!markup.imported || markup.imported.editedSinceImport) return markup
  return { ...markup, imported: { ...markup.imported, editedSinceImport: true } }
}

/** Whether Export writes the markup's original dictionary and appearance back unchanged. */
export const isUntouchedImport = (markup: { imported?: PdfImportedAnnotation }): boolean =>
  !!markup.imported && !markup.imported.editedSinceImport

/**
 * A copy of a markup that is a new annotation (copy and paste, Copy, Array, Tool Chest stamping):
 * without `imported`, so Export never writes the original annotation twice.
 */
export function withoutImported<M extends { imported?: PdfImportedAnnotation }>(markup: M): M {
  if (!markup.imported) return markup
  const { imported: _imported, ...rest } = markup
  return rest as M
}
