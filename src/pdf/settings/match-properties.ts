/**
 * The options of Match properties: a switch per group and Match type. A value that is missing or
 * not a boolean takes its default. Since preferences the options are the preference
 * `pdfMarkup.matchProperties`, synced with the account and still edited only in Match properties'
 * bar; the old key `auxx-pdf-match-properties` (version 1) is read once by the move and no longer
 * written. The `(storage)` signatures stay (`preferenceStoreFor`).
 *
 * The Fields group replaced Rows. A saved `rows: true` keeps Fields on; options all at their
 * defaults were never saved, so a browser that never changed one starts off. Measurement starts off
 * too (CA18): a saved value stays as saved, a missing one takes the default.
 */
import { preferenceStoreFor } from '../../shell/preference-store-for'
import {
  DEFAULT_PDF_MATCH_OPTIONS,
  PDF_MATCH_GROUPS,
  type PdfMatchGroup,
  type PdfMatchOptions,
} from '../commands/match-properties'

const PREFERENCE_ID = 'pdfMarkup.matchProperties'

/** The old key, read once into the preference by the move (`src/shell/preferences/registry.ts`). */
export const PDF_MATCH_OPTIONS_KEY = 'auxx-pdf-match-properties'
export const PDF_MATCH_OPTIONS_VERSION = 1

/** The options of a stored value; anything not valid takes its default. */
export function restoreMatchOptions(value: unknown): PdfMatchOptions {
  const stored =
    value && typeof value === 'object' && (value as { version?: unknown }).version === 1
      ? (value as { groups?: unknown; matchType?: unknown })
      : {}
  const groups = { ...DEFAULT_PDF_MATCH_OPTIONS.groups } as Record<PdfMatchGroup, boolean>
  if (stored.groups && typeof stored.groups === 'object')
    for (const group of PDF_MATCH_GROUPS) {
      const on = (stored.groups as Record<string, unknown>)[group]
      if (typeof on === 'boolean') groups[group] = on
    }
  const old = stored.groups as { fields?: unknown; rows?: unknown } | undefined
  if (old && typeof old === 'object' && typeof old.fields !== 'boolean' && old.rows === true)
    groups.fields = true
  return {
    groups,
    matchType:
      typeof stored.matchType === 'boolean'
        ? stored.matchType
        : DEFAULT_PDF_MATCH_OPTIONS.matchType,
  }
}

export const readMatchOptions = (storage: Pick<Storage, 'getItem'>): PdfMatchOptions => {
  const saved = preferenceStoreFor(storage).get(PREFERENCE_ID, 'pdf')
  return restoreMatchOptions(saved ? { version: PDF_MATCH_OPTIONS_VERSION, ...saved } : null)
}

/** Writes the options; every option at its default is a reset (nothing stays saved). */
export function writeMatchOptions(storage: Pick<Storage, 'setItem'>, options: PdfMatchOptions) {
  const value = restoreMatchOptions({ version: PDF_MATCH_OPTIONS_VERSION, ...options })
  const isDefault =
    value.matchType === DEFAULT_PDF_MATCH_OPTIONS.matchType &&
    PDF_MATCH_GROUPS.every(
      (group) => value.groups[group] === DEFAULT_PDF_MATCH_OPTIONS.groups[group],
    )
  preferenceStoreFor(storage).set(
    PREFERENCE_ID,
    isDefault ? null : { groups: value.groups, matchType: value.matchType },
    'pdf',
  )
}
