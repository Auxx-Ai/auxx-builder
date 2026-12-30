/**
 * Hand-off of a design body checked elsewhere (a worker, `design-check-job.ts`) to the library's
 * own check (`checkedDesignBody`): which stored body still needs checking, and the kept result.
 */
import type { AnyDesign } from '../model/design-slot'
import type { CheckedDocument, LibraryCollection, StoredDesignCodec } from './library-store'

/**
 * The stored body of design `id` when the next read of its `document` would check it here: it is
 * not trashed and not checked before at this stored value or revision. Undefined otherwise
 * (missing, trashed or already checked).
 */
export function uncheckedStoredDesign(
  collection: LibraryCollection,
  id: string,
  checked: ReadonlyMap<string, CheckedDocument>,
  designs: StoredDesignCodec,
): unknown {
  const entry = Object.hasOwn(collection.documents, id) ? collection.documents[id] : undefined
  if (!entry || entry.kind !== 'design' || entry.trashed) return undefined
  const stored: unknown = entry.document
  const kept = checked.get(id)
  if (kept?.kind === 'design') {
    const revision = designs.revision(id, stored)
    if (
      kept.document === stored ||
      kept.stored === stored ||
      (revision !== null && kept.revision === revision)
    )
      return undefined
  }
  return stored
}

/** `document`, the check of `stored` made elsewhere, as the library keeps its own checks. */
export function keptDesignCheck(
  designs: StoredDesignCodec,
  id: string,
  stored: unknown,
  document: AnyDesign,
): CheckedDocument {
  return { kind: 'design', stored, revision: designs.revision(id, document), document }
}
