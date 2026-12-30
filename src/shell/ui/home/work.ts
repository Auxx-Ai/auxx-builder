/**
 * The work the home screen's doors hold: the last documents sorted by app, with the project and the
 * day of each. Pure.
 */
import type { SwitchDocumentKind } from '../app-switcher'
import type { WelcomeRecentDocument } from '../welcome-card'

/** A document on the home screen. */
export interface HomeWork extends WelcomeRecentDocument {
  /** The recent project it belongs to; absent: none known. */
  project?: string
  /** When it was last opened, else changed (ISO 8601). */
  at?: string
}

/** The rows of one door. */
export const SHELF_ROWS = 3

/** The app a document opens in: cost books are the Estimator's, families the builder's. */
export const appOfWork = (kind: HomeWork['kind']): SwitchDocumentKind =>
  kind === 'cost-book' ? 'estimate' : kind

/** What the home screen reads of a library row. */
interface LibraryRow {
  id: string
  name: string
  kind: string
  trashed: boolean
  modifiedAt: string | null
  cloud?: unknown
  role?: 'family' | 'template'
}

const KINDS: readonly string[] = ['design', 'pdf', 'estimate', 'cost-book']
const isWorkKind = (kind: string): kind is HomeWork['kind'] => KINDS.includes(kind)

/**
 * The documents to show, newest first: those opened last (`recent`), then what else is in this
 * device's library by the day it changed, so a door is not empty only because the last documents
 * were all of another app. Cloud documents come from `recent` alone, which knows whether they can
 * still be opened. `library` is already left to the workspace.
 */
export function homeWork({
  recent,
  library,
  openedAt,
  projectOf,
  open,
}: {
  recent: readonly WelcomeRecentDocument[]
  library: readonly LibraryRow[]
  openedAt: ReadonlyMap<string, string>
  /** The project's name by document id. */
  projectOf: ReadonlyMap<string, string>
  open: (kind: HomeWork['kind'], id: string) => void
}): HomeWork[] {
  const rows = new Map(library.map((row) => [row.id, row]))
  const known = (id: string | undefined): Pick<HomeWork, 'project' | 'at'> => {
    if (!id) return {}
    const project = projectOf.get(id)
    const at = openedAt.get(id) ?? rows.get(id)?.modifiedAt
    return { ...(project && { project }), ...(at && { at }) }
  }
  const listed = new Set(recent.map((document) => document.libraryId))
  const rest = library
    .filter((row) => !row.trashed && !row.cloud && row.role !== 'template' && !listed.has(row.id))
    .sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? ''))
    .flatMap(({ id, name, kind, role }): HomeWork[] =>
      isWorkKind(kind)
        ? [
            {
              key: id,
              name,
              kind,
              libraryId: id,
              ...(role === 'family' && { role }),
              ...known(id),
              open: () => open(kind, id),
            },
          ]
        : [],
    )
  return [...recent.map((document) => ({ ...document, ...known(document.libraryId) })), ...rest]
}

/** The documents of each app's door, at most `SHELF_ROWS`. */
export const shelfOf = (work: readonly HomeWork[], app: SwitchDocumentKind): HomeWork[] =>
  work.filter(({ kind }) => appOfWork(kind) === app).slice(0, SHELF_ROWS)

/** The day of `iso` as a person says it: Today, Yesterday, Monday, Dec 18, Dec 18, 2025. */
export function homeDay(iso: string, now: Date): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const dayOf = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())
  const ago = (dayOf(now) - dayOf(at)) / 86_400_000
  if (ago === 0) return 'Today'
  if (ago === 1) return 'Yesterday'
  if (ago > 1 && ago < 7) return at.toLocaleDateString('en-US', { weekday: 'long' })
  return at.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  })
}
