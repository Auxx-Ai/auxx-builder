/**
 * Where a design imported from a Revit project came from. The file itself is never kept (RF8): only
 * what names it. The path a computer found it at is that computer's
 * (`src/ui/revit-open/revit-source-paths.ts`), never saved here.
 */
export interface RevitSource {
  /** The `.rvt` file's name as it was imported. */
  fileName: string
  /** Its size in bytes. */
  sizeBytes: number
  /** When Revit last saved it (ms since the epoch), when the reader found it. */
  savedAt?: number
  /**
   * The design was made to be linked into other designs (RLL1): it is read only (RLL2) and is
   * replaced whole by Reload from Revit file… (RLL3).
   */
  linkSource?: boolean
}

/**
 * A Revit element id saved on a type or a library record created by an import of the design's
 * `revitSource` file. A positive integer.
 */
export const isRevitElementId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/**
 * The Source row of a type or library record an import created (RAT10): `Revit · <file> · id <n>`,
 * the design's `revitSource` file name; undefined when it has no Revit element id.
 */
export function revitElementSourceText(
  doc: { revitSource?: RevitSource },
  record: { revitElementId?: number },
): string | undefined {
  if (record.revitElementId === undefined) return undefined
  const file = doc.revitSource?.fileName
  return ['Revit', ...(file ? [file] : []), `id ${record.revitElementId}`].join(' · ')
}
