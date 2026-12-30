/**
 * Search mode in the PDF app: on while the left panel's search field holds a query (on a PDF tab; a
 * board's search is its own), also after the focus has gone back to the page; it ends with Esc, by
 * clearing the field or by closing the left panel. The app sets it from its query
 * (`setPdfSearchQuery`); the keymap reads `isPdfSearchModeActive` for its search-mode bindings
 * (`while: 'search'`, FN15, connected by the integrator).
 *
 * Find next and Find previous step through the text hits of the search section that registered
 * last with the highest priority (`registerPdfFindTarget`): the tab's own search (the single PDF's
 * or the project's) over the set's. The target publishes its counter (`3 of 47`) and the last
 * step's wrap note, which the field's counter and the status bar chip read.
 *
 * The store is the shell's (`src/shell/search-mode.ts`, `createSearchMode('pdf')`), which the
 * estimate's sidebar search shares; these are its PDF names.
 */
import {
  createSearchMode,
  FIND_WRAP_NOTE_MS,
  type FindTarget,
  type SearchFieldOptions,
  type SearchModeState,
  useSearchMode,
  useSearchOptions,
} from '../../shell/search-mode'
import type { FindCount, FindWrap } from '../../ui/find-stepping'

export type PdfSearchModeState = SearchModeState
export type PdfSearchFieldOptions = SearchFieldOptions
export type PdfFindTarget = FindTarget

/** How long the wrap note stays in the chip, ms. */
export const PDF_FIND_WRAP_NOTE_MS = FIND_WRAP_NOTE_MS

/** The PDF app's search mode (its `search` key mode in the `pdf` scope). */
export const pdfSearchMode = createSearchMode('pdf')

/** Search mode now. */
export const getPdfSearchMode = (): PdfSearchModeState => pdfSearchMode.get()

/** Search mode is on (FN3): what the keymap's `while: 'search'` bindings ask. */
export const isPdfSearchModeActive = (): boolean => pdfSearchMode.isActive()

/** Hears every change of search mode, its counter and its note. */
export const subscribePdfSearchMode = (listener: () => void): (() => void) =>
  pdfSearchMode.subscribe(listener)

/**
 * Search mode as the PDF keymap's `search` key mode (FN2, FN15): set now and on every change, so
 * ⌘/Ctrl G is Find next while it lasts and Group outside it, in the key engine, the find keys and
 * every menu, tooltip and ribbon key (`applyKeymap`). The PDF app binds it while mounted; the
 * returned unbinding turns the mode off.
 */
export const bindPdfSearchKeyMode = (): (() => void) => pdfSearchMode.bindKeyMode()

/**
 * The app's query (null or blank: off). A new query drops the wrap note; the counter stays the
 * target's to publish.
 */
export const setPdfSearchQuery = (query: string | null): void => pdfSearchMode.setQuery(query)

/** Changes some of the search field's options. */
export const setPdfSearchOptions = (change: Partial<PdfSearchFieldOptions>): void =>
  pdfSearchMode.setOptions(change)

/** The search field's options in a component (the field's toggles, the search sections). */
export const usePdfSearchOptions = (): PdfSearchFieldOptions => useSearchOptions(pdfSearchMode)

/**
 * What ends search mode (FN3, FN6: clears the query and its highlights, the focus back to the
 * page): the app's, called by Esc, the chip's Esc and the field's Esc. Returns the unregistration.
 */
export const setPdfSearchModeEnd = (end: (() => void) | null): (() => void) =>
  pdfSearchMode.setEnd(end)

/** Ends search mode (Esc); false when it was not on. */
export const endPdfSearchMode = (): boolean => pdfSearchMode.end()

/**
 * A search section's stepping (`priority`: the tab's own search 1, the set's 0). Returns the
 * unregistration; `publish` sets the counter the field and the chip show while it is the target.
 */
export const registerPdfFindTarget = (
  target: PdfFindTarget,
  priority: number,
): { publish(count: FindCount | null): void; unregister(): void } =>
  pdfSearchMode.registerTarget(target, priority)

/**
 * Find next (`1`) or Find previous (`-1`) in search mode (FN11): the current target steps and
 * shows its hit. False when search mode is off or there is no hit.
 */
export const stepPdfFind = (step: 1 | -1): boolean => pdfSearchMode.step(step)

/**
 * The wrap of a step (any of a target's: the keys, the field's ▲ ▼, the section's buttons): its
 * note stays in the chip for `PDF_FIND_WRAP_NOTE_MS` (FN11); null drops it.
 */
export const notePdfFindWrap = (wrap: FindWrap): void => pdfSearchMode.noteWrap(wrap)

/** Search mode in a component (the field's counter, the status bar chip). */
export const usePdfSearchMode = (): PdfSearchModeState => useSearchMode(pdfSearchMode)

/**
 * Whether Esc ends search mode now (FN6: one layer per press): only with search mode on and
 * nothing else that takes Esc first, a running tool or session (Select text, a drawing tool, Edit
 * sketch, Edit form, a modify tool, Match properties, Edit group). The selection comes after
 * search mode (FN5: search mode wins over a selection).
 */
export const searchModeTakesEscape = (input: { active: boolean; busy: boolean }): boolean =>
  input.active && !input.busy

/** For tests: back to off, no targets. */
export const resetPdfSearchModeForTests = (): void => pdfSearchMode.reset()
