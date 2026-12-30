import type { DocumentKind, LibraryEntry } from '../persistence/library-entry'
import type { LibraryPlace } from './library-places'

/** The place of the library that lists a kind of document. */
const PLACE_OF_KIND: Partial<Record<DocumentKind, LibraryPlace>> = {
  design: 'designs',
  pdf: 'pdfs',
  estimate: 'estimates',
  'cost-book': 'cost-books',
}

/**
 * Where the library opens on a phone and a tablet, whose first screen has no sidebar to say there
 * is more: Projects, or with none the documents opened last (`recents`, their library ids), else
 * the list the newest document is in.
 */
export function openingPlace(
  asked: LibraryPlace,
  entries: readonly LibraryEntry[],
  recents: readonly string[],
): LibraryPlace {
  if (asked !== 'sets') return asked
  const live = entries.filter((entry) => !entry.trashed && !entry.role)
  if (live.some((entry) => entry.kind === 'project' && !entry.archived)) return asked
  const opened = new Set(recents)
  if (live.some((entry) => opened.has(entry.id))) return 'recents'
  const newest = live
    .filter((entry) => PLACE_OF_KIND[entry.kind])
    .sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''))[0]
  return newest ? PLACE_OF_KIND[newest.kind]! : asked
}
