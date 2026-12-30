/**
 * The save status and autosave delays shared by the design session (`session.ts`) and the PDF
 * session (`src/pdf/session`). Design-free, so the PDF chunk does not load the building model.
 */
export type SaveStatus = { state: 'saved' | 'saving' | 'failed' | 'conflict'; message?: string }
/** Autosave waits this long after the last commit, so a burst of edits writes once. */
export const AUTOSAVE_DELAY_MS = 500
/**
 * The autosave delay in a WebDriver-controlled browser: the browser suite waits for `Saved` after
 * most edits (over 800 waits), and the full delay made each one cost at least half a second.
 */
export const AUTOSAVE_DELAY_UNDER_TEST_MS = 50

/** The autosave delay of this browser: shorter under WebDriver. */
export const autosaveDelayMs = (): number =>
  typeof navigator !== 'undefined' && navigator.webdriver
    ? AUTOSAVE_DELAY_UNDER_TEST_MS
    : AUTOSAVE_DELAY_MS
