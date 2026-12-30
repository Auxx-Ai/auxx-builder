/**
 * A document's project (until then a document's set, document sets plan): a document has one home
 * project (P1) and may be referenced by others. `projectOf` gives the project every app shows with
 * it: the home, else, for a document only referenced, the project it was opened from or the one
 * shown now when that references it. The tab's current project (D8) and the projects shown most
 * recently stay; the default set per document (D7) and the setting "Open a document's set
 * automatically" (D9) are gone. Neither app's code: the design app, the PDF app and the Estimator
 * all choose through `projectToShow` and `projectOf`.
 *
 * Kept in the browser only: the current project for the tab's session (sessionStorage) and the
 * recent projects in local storage. A failing storage never gets in the way.
 *
 * No React here: the headless agent tools read the rule too (`pnpm boundaries`, headless-imports).
 * The hooks are in `document-set.ts`, which re-exports everything of this one.
 */
import { projectSetOf, rememberProjectSet } from './project-set'
import { browserStorage, readJson, readStored, writeJson, writeStored } from './preference-values'

/**
 * A project holding the document, as `projectsContaining` lists it: `reference` when the document
 * is only referenced there (its home is another project).
 */
export interface DocumentSetEntry {
  id: string
  name: string
  reference?: true
}

const byName = (a: DocumentSetEntry, b: DocumentSetEntry) =>
  a.name.localeCompare(b.name, undefined, { numeric: true })

/**
 * The project among `projects` (those holding the document) to show with it (P1): its home; else,
 * when it is only referenced, `openedFrom` or `shownId` when one of them references it. Null when
 * no project holds it, or none of the referencing ones was opened or shown.
 */
export function chooseProject<T extends DocumentSetEntry>(
  projects: readonly T[],
  context: { openedFrom?: string | null; shownId?: string | null } = {},
): T | null {
  const home = projects.find((project) => !project.reference)
  if (home) return home
  for (const id of [context.openedFrom, context.shownId])
    if (id) {
      const found = projects.find((project) => project.id === id)
      if (found) return found
    }
  return null
}

/** The projects of `projects` that reference the document, other than `shownId`, by name. */
export function referencedInProjects<T extends DocumentSetEntry>(
  projects: readonly T[],
  shownId: string | null,
): T[] {
  return projects.filter((project) => project.reference && project.id !== shownId).sort(byName)
}

// ── The tab's current set (D8) ───────────────────────────────────────────────────────────────

const CURRENT_KEY = 'auxx-current-set'
const RECENT_KEY = 'auxx-recent-sets'
/** The default set per document and the setting of before `PJ-2`: removed when the stores are reset. */
const DEFAULTS_KEY = 'auxx-document-default-set'
const SETTING_KEY = 'auxx-open-document-set'
/** The PDF app's set memory before `DS-1`, read once as the most recent set and removed. */
export const LEGACY_PDF_ACTIVE_SET_KEY = 'auxx-pdf-active-set'
const RECENT_LIMIT = 12

type Listener = () => void
const listeners = new Set<Listener>()
const notify = () => {
  for (const listener of listeners) listener()
}

/** Calls `listener` when the current project changes; returns the unsubscribe. */
export function subscribeDocumentSets(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function tabStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return globalThis.sessionStorage ?? null
  } catch {
    return null
  }
}

let currentMemory: string | null | undefined

/** The set shown in this tab now, or null. */
export function currentSet(): string | null {
  if (currentMemory !== undefined) return currentMemory
  const storage = tabStorage()
  currentMemory = storage
    ? readStored(
        storage,
        CURRENT_KEY,
        (raw) => raw || null,
        () => null,
      )
    : null
  return currentMemory
}

/**
 * `setId` is the set shown in this tab now (null: none); a set shown becomes the most recent.
 * Every app calls this when its set panel or section shows another set.
 */
export function setCurrentSet(setId: string | null): void {
  if (setId) noteRecent(setId)
  if (currentSet() === setId) return
  currentMemory = setId
  const storage = tabStorage()
  if (storage) writeStored(storage, CURRENT_KEY, () => setId ?? '')
  notify()
}

/** The document `documentId` was opened from set `setId` (rule 1), which is now the tab's set. */
export function noteOpenedFromSet(documentId: string, setId: string): void {
  rememberProjectSet(documentId, setId)
  setCurrentSet(setId)
}

// ── Recent sets ──────────────────────────────────────────────────────────────────────────────

const isIdList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && !!id) : []

function migrateLegacyActiveSet(recent: string[]): string[] {
  let legacy: string | null = null
  try {
    legacy = globalThis.localStorage?.getItem(LEGACY_PDF_ACTIVE_SET_KEY) || null
    globalThis.localStorage?.removeItem(LEGACY_PDF_ACTIVE_SET_KEY)
  } catch {
    /* nothing to move */
  }
  if (!legacy || recent.includes(legacy)) return recent
  const next = [legacy, ...recent].slice(0, RECENT_LIMIT)
  writeJson(browserStorage(), RECENT_KEY, next)
  return next
}

/** The sets shown most recently in this browser, newest first. */
export function recentSets(): string[] {
  const recent = readJson(browserStorage(), RECENT_KEY, isIdList, () => [])
  return migrateLegacyActiveSet(recent)
}

function noteRecent(setId: string): void {
  const recent = recentSets()
  if (recent[0] === setId) return
  writeJson(
    browserStorage(),
    RECENT_KEY,
    [setId, ...recent.filter((id) => id !== setId)].slice(0, RECENT_LIMIT),
  )
}

/** Forgets a set everywhere it is remembered (deleted or not found). */
export function forgetSet(setId: string): void {
  writeJson(
    browserStorage(),
    RECENT_KEY,
    recentSets().filter((id) => id !== setId),
  )
  if (currentSet() === setId) setCurrentSet(null)
  else notify()
}

// ── What an app shows ────────────────────────────────────────────────────────────────────────

/** What an app's project panel or section does for the document now shown. */
export interface DocumentSetToShow<T extends DocumentSetEntry> {
  /** The project to show (`chooseProject`); null: leave the shown project as it is. */
  show: T | null
  /** The document's home project when the one shown only references it, else null. */
  home: T | null
  /** The other projects referencing the document, by name ("Referenced in"). */
  referencedIn: T[]
}

/**
 * The project to show with document `documentId`, held by `projects` (its `projectsContaining`),
 * with `shownId` the project the app shows now.
 */
export function projectToShow<T extends DocumentSetEntry>(
  documentId: string,
  projects: readonly T[],
  shownId: string | null = currentSet(),
): DocumentSetToShow<T> {
  const show = chooseProject(projects, { openedFrom: projectSetOf(documentId), shownId })
  return { show, ...projectReferences(projects, show?.id ?? shownId) }
}

/**
 * What the line under a project's header says of the document, with `shownId` the project shown:
 * its home when that is another project, and the other projects referencing it.
 */
export function projectReferences<T extends DocumentSetEntry>(
  projects: readonly T[],
  shownId: string | null,
): { home: T | null; referencedIn: T[] } {
  const home = projects.find((project) => !project.reference) ?? null
  return {
    home: home && home.id !== shownId ? home : null,
    referencedIn: referencedInProjects(projects, shownId),
  }
}

/**
 * The project of document `documentId` among `projects` (its `projectsContaining`) for features
 * that read "the document's project" without showing one (the drawing index, the checklist, guides,
 * the agent's project tools): `chooseProject` with the opened-from record and `shownId` (by default
 * the tab's current project). Null when no project holds it as home and none referencing it was
 * opened or shown.
 */
export function projectOf<T extends DocumentSetEntry>(
  documentId: string,
  projects: readonly T[],
  shownId: string | null = currentSet(),
): T | null {
  return chooseProject(projects, { openedFrom: projectSetOf(documentId), shownId })
}

/** Forgets everything kept here (tests). */
export function forgetDocumentSets(): void {
  currentMemory = undefined
  for (const store of [
    tabStorage(),
    (() => {
      try {
        return globalThis.localStorage
      } catch {
        return null
      }
    })(),
  ])
    for (const key of [
      CURRENT_KEY,
      RECENT_KEY,
      DEFAULTS_KEY,
      SETTING_KEY,
      LEGACY_PDF_ACTIVE_SET_KEY,
    ])
      try {
        ;(store as Storage | null)?.removeItem(key)
      } catch {
        /* nothing kept */
      }
  notify()
}
