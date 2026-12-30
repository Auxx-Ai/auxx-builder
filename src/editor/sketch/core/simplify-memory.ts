/**
 * The special tools' remembered values per browser: one stored object per app (`auxx-pdf-simplify`
 * in the PDF app, `auxx-sketch-simplify` in the builder's sessions), version 1, a number per value
 * tool. A stored value of another version, or one that is not a positive number, falls back to the
 * policy's default.
 */
import { browserStorage, readJson, writeJson } from '../../../shell/preference-values'
import {
  restoreSimplifyTools,
  type SimplifyToolMemory,
  type SimplifyToolValues,
} from './simplify-meta'

export const PDF_SIMPLIFY_TOOLS_KEY = 'auxx-pdf-simplify'
/** The PDF app's values on uncalibrated pages, in page mm (no real lengths to read there). */
export const PDF_SIMPLIFY_PAPER_TOOLS_KEY = 'auxx-pdf-simplify-paper'
export const SKETCH_SIMPLIFY_TOOLS_KEY = 'auxx-sketch-simplify'

/** The values kept in this browser's storage under `key`. */
export function storedSimplifyTools(key: string, defaults: SimplifyToolValues): SimplifyToolMemory {
  return {
    read: () =>
      readJson(
        browserStorage(),
        key,
        (value) => restoreSimplifyTools(value, defaults),
        () => ({ ...defaults }),
      ),
    write: (values) => writeJson(browserStorage(), key, { version: 1, ...values }),
  }
}
