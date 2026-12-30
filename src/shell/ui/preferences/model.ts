/**
 * The Preferences section's pure parts: a page's rows grouped into cards, whether a page has a
 * changed row (the sidebar's dot and Reset page), and the search that filters the sidebar and lists
 * matching rows grouped by page. No React.
 */
import {
  PREFERENCE_PAGES,
  type PreferenceId,
  type PreferencePage,
  type PreferencePageId,
  type PreferenceStore,
  preferenceDefinition,
  preferencesOfPage,
} from '../../preferences'

/**
 * A row as the page and the search see it: a registry definition, or an action row of the page
 * that holds no value (`PREFERENCE_ACTION_ROWS`).
 */
export interface PreferenceRowInfo {
  id: string
  page: PreferencePageId
  group: string
  label: string
  description?: string
}

/**
 * Rows that open what they name instead of holding a value: Signatures › Manage… (the signatures
 * stay on the device until the follow-up).
 */
export const PREFERENCE_ACTION_ROWS: readonly PreferenceRowInfo[] = [
  {
    id: 'pdfMarkup.signatures',
    page: 'pdf-markup',
    group: 'Markups',
    label: 'Signatures',
    description: 'Your saved signatures and initials, kept in this browser.',
  },
]

/** The row holds a preference (not an action row). */
export const isPreferenceRow = (
  row: PreferenceRowInfo,
): row is PreferenceRowInfo & {
  id: PreferenceId
} => preferenceDefinition(row.id) !== undefined

/** A page's shown rows in order: the registry's, then its action rows. */
export function rowsOfPage(page: PreferencePageId): PreferenceRowInfo[] {
  return [...preferencesOfPage(page), ...PREFERENCE_ACTION_ROWS.filter((row) => row.page === page)]
}

/** One card of a page (UP7): the group's title and its rows. */
export interface PreferenceGroup {
  title: string
  rows: PreferenceRowInfo[]
}

/** A page's rows as cards, in the order their groups first appear. */
export function preferenceGroups(page: PreferencePageId): PreferenceGroup[] {
  const groups: PreferenceGroup[] = []
  for (const row of rowsOfPage(page)) {
    const group = groups.find((entry) => entry.title === row.group)
    if (group) group.rows.push(row)
    else groups.push({ title: row.group, rows: [row] })
  }
  return groups
}

/**
 * The row has a value set by hand (UP9: the dot filled): a saved value, the account's signed in or
 * this device's signed out. A split row counts, its two values being the person's. A device
 * override is the This device chip's (UP11), not the dot's.
 */
export function isPreferenceChanged(store: PreferenceStore, id: PreferenceId): boolean {
  return Object.hasOwn(store.snapshot().values, id)
}

/** Ids of `page`'s shown rows with a changed value: the sidebar's dot and Reset page (UP9). */
export function changedPreferencesOfPage(
  store: PreferenceStore,
  page: PreferencePageId,
): PreferenceId[] {
  return preferencesOfPage(page)
    .map((definition) => definition.id as PreferenceId)
    .filter((id) => isPreferenceChanged(store, id))
}

/** Reset page (UP9): every shown row of `page` back to its default (overrides stay, UP11). */
export function resetPreferencePage(store: PreferenceStore, page: PreferencePageId): void {
  for (const definition of preferencesOfPage(page)) store.reset(definition.id as PreferenceId)
}

/** A search's words, lowercased; an empty query has none. */
export function searchWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean)
}

/** Every word of the query is in one of `texts` (case-insensitive). */
export function matchesSearch(words: readonly string[], texts: readonly (string | undefined)[]) {
  if (words.length === 0) return true
  const haystack = texts.filter(Boolean).join(' ').toLowerCase()
  return words.every((word) => haystack.includes(word))
}

/** Rows of one page matching a search. */
export interface PreferenceSearchPage {
  page: PreferencePage
  rows: PreferenceRowInfo[]
}

/**
 * The search (UP5): the pages with a row whose label, description or group holds every word, each
 * with those rows, in sidebar order. A page whose own name matches lists all its rows.
 */
export function searchPreferences(query: string): PreferenceSearchPage[] {
  const words = searchWords(query)
  if (words.length === 0) return []
  return PREFERENCE_PAGES.flatMap((page) => {
    const all = rowsOfPage(page.id)
    const rows = matchesSearch(words, [page.label])
      ? all
      : all.filter((row) => matchesSearch(words, [row.label, row.description, row.group]))
    return rows.length > 0 ? [{ page, rows }] : []
  })
}
