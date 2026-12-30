import { browserStorage, readJson, writeJson } from './preference-storage'
import { SectionStateStore, withRecentEntry } from './section-state'

/**
 * The Inspectors' remembered sections (panel state plan): per browser, not per document, one key
 * shared by the scopes of the three apps (`builder.inspector`, `pdf.inspector`,
 * `estimator.inspector`). An entry is `"<scope>/<id>": open` and exists only while the user's
 * choice differs from the section's default; at most `INSPECTOR_SECTIONS_LIMIT` entries, the least
 * recently written dropped first. A missing or unreadable value reads as no entries.
 */
export const INSPECTOR_SECTIONS_KEY = 'auxx-inspector-sections-v1'
export const INSPECTOR_SECTIONS_VERSION = 1
export const INSPECTOR_SECTIONS_LIMIT = 300

/** Saved choices by `"<scope>/<id>"`, in the order they were written (oldest first). */
export type InspectorSectionChoices = Readonly<Record<string, boolean>>

const EMPTY: InspectorSectionChoices = Object.freeze({})

/** The stored value's entries that are booleans, the most recent `INSPECTOR_SECTIONS_LIMIT`. */
export function parseInspectorSections(value: unknown): InspectorSectionChoices {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return EMPTY
  const sections = (value as Record<string, unknown>).sections
  if (!sections || typeof sections !== 'object' || Array.isArray(sections)) return EMPTY
  const entries = Object.entries(sections).filter(
    (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
  )
  return Object.fromEntries(entries.slice(-INSPECTOR_SECTIONS_LIMIT))
}

export function readInspectorSections(storage: Pick<Storage, 'getItem'>): InspectorSectionChoices {
  return readJson(storage, INSPECTOR_SECTIONS_KEY, parseInspectorSections, () => EMPTY)
}

export function writeInspectorSections(
  storage: Pick<Storage, 'setItem'>,
  sections: InspectorSectionChoices,
): void {
  writeJson(storage, INSPECTOR_SECTIONS_KEY, { version: INSPECTOR_SECTIONS_VERSION, sections })
}

/**
 * `choices` after the user opened or collapsed section `key` whose default is `defaultOpen` at
 * the moment of the click: a choice that differs from it is saved as the most recent entry; the
 * default removes the entry. The same object when nothing changes.
 */
export function withSectionChoice(
  choices: InspectorSectionChoices,
  key: string,
  open: boolean,
  defaultOpen: boolean,
): InspectorSectionChoices {
  if (open === defaultOpen) {
    if (!(key in choices)) return choices
    return withRecentEntry(choices, key, undefined, INSPECTOR_SECTIONS_LIMIT)
  }
  if (choices[key] === open) return choices
  return withRecentEntry(choices, key, open, INSPECTOR_SECTIONS_LIMIT)
}

/** The Inspectors' saved section choices, read once and written once per task after changes. */
export class InspectorSectionsStore extends SectionStateStore<InspectorSectionChoices> {
  constructor(
    storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
    schedule?: (flush: () => void) => void,
  ) {
    super({
      read: () => readInspectorSections(storage),
      write: (value) => writeInspectorSections(storage, value),
      openOf: (value, key) => value[key],
      schedule,
    })
  }

  /** Records the user's choice for section `key` (see `withSectionChoice`). */
  readonly choose = (key: string, open: boolean, defaultOpen: boolean) =>
    this.update((value) => withSectionChoice(value, key, open, defaultOpen))
}

let shared: InspectorSectionsStore | undefined

/** The store of this browser tab, shared by the apps' Inspectors; made on first use. */
export function inspectorSectionsStore(): InspectorSectionsStore {
  shared ??= new InspectorSectionsStore()
  return shared
}
