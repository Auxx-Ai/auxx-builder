/**
 * The documents `saveProject` added as references (P1), by the project it returned: kept beside
 * the saved object so the caller can tell the user. Out of `library-store.ts` for its size.
 */

/** A document `saveProject` added as a reference because another project is its home. */
export interface ProjectReferenceNote {
  documentId: string
  name: string
  /** The home project's name. */
  home: string
}
/** The notes per saved project object (`library-store.ts` writes them). */
export const referenceNotes = new WeakMap<object, ProjectReferenceNote[]>()

/**
 * The documents `saveProject` added as references (P1) when it saved `saved` (the project it
 * returned); empty when none. "A-Arch.pdf belongs to 100 Main St; added as a reference."
 */
export const referencedOnSave = (saved: object): readonly ProjectReferenceNote[] =>
  referenceNotes.get(saved) ?? []

/** The message for `notes` (`referencedOnSave`), or null when empty. */
export function referenceNotice(notes: readonly ProjectReferenceNote[]): string | null {
  if (!notes.length) return null
  return notes
    .map(
      (note) =>
        `${note.name || 'A document'} belongs to ${note.home || 'another project'}; added as a reference.`,
    )
    .join(' ')
}
