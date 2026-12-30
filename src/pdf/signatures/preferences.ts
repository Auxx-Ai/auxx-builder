/**
 * Signature preferences: what the Signature tool and the Signatures dialog remember per browser, in
 * `localStorage` (`auxx-pdf-signature-preferences`, version 1) with this tab's memory as the
 * fallback when storage is missing or refuses:
 *
 * - `dateFormat`: how the date under a placed signature is written (the dialog's list page);
 * - `lastUsed`: the signature and mark the tool was last armed with (`SI` arms it again);
 * - `showName`, `showDate`: the action bar's Name and Date toggles, off until switched on.
 *
 * An invalid stored field falls back to its default on its own; the others are kept.
 *
 * Since the preferences delivery `dateFormat` is the registry's `units.signatureDateFormat` (null:
 * the browser language's format), followed live; the old key keeps the remembered state
 * (`lastUsed`, `showName`, `showDate`, UP16) and its `dateFormat` is read once by the move and no
 * longer written.
 */
import { useSyncExternalStore } from 'react'
import { isOneOf, isPlainObject, isSafeId } from '../../model/validation'
import { preferenceStoreFor } from '../../shell/preference-store-for'
import { browserStorage, readJson, writeJson } from '../../shell/preference-values'
import type { PreferenceStore } from '../../shell/preferences'
import { PDF_SIGNATURE_MARK_ROLES, type PdfSignatureMarkRole } from '../model/stamp'

export const PDF_SIGNATURE_PREFERENCES_KEY = 'auxx-pdf-signature-preferences'
export const PDF_SIGNATURE_PREFERENCES_VERSION = 1

/**
 * The date formats, shown for October 12, 2026 as `Oct 12, 2026` (`medium`), `10/12/2026` (`us`),
 * `12.10.2026` (`eu`) and `2026-10-12` (`iso`).
 */
export const PDF_SIGNATURE_DATE_FORMATS = ['medium', 'us', 'eu', 'iso'] as const
export type PdfSignatureDateFormat = (typeof PDF_SIGNATURE_DATE_FORMATS)[number]

/** The signature and mark the tool was last armed with. */
export interface PdfSignatureLastUsed {
  signatureId: string
  mark: PdfSignatureMarkRole
}

export interface PdfSignaturePreferences {
  dateFormat: PdfSignatureDateFormat
  /** Null until a signature was used; it may name a signature deleted since. */
  lastUsed: PdfSignatureLastUsed | null
  /** The Name toggle: the signer's name is placed under the mark. */
  showName: boolean
  /** The Date toggle: the day of placing is placed under the mark. */
  showDate: boolean
}

/** The old key's fields still written: the remembered state, not the date format. */
interface StoredPreferences extends Omit<PdfSignaturePreferences, 'dateFormat'> {
  version: typeof PDF_SIGNATURE_PREFERENCES_VERSION
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const two = (n: number): string => String(n).padStart(2, '0')

/**
 * `date` as text in `format`, from its local date parts (the day the user sees on the clock, not
 * the UTC day). Written out here, not by `Intl`, so the text is the same in every browser; month
 * names are English. Day and month take two digits in the numeric forms.
 */
export function formatSignatureDate(date: Date, format: PdfSignatureDateFormat): string {
  const year = date.getFullYear()
  const month = date.getMonth()
  const day = date.getDate()
  if (format === 'us') return `${two(month + 1)}/${two(day)}/${year}`
  if (format === 'eu') return `${two(day)}.${two(month + 1)}.${year}`
  if (format === 'iso') return `${year}-${two(month + 1)}-${two(day)}`
  return `${MONTHS[month]} ${day}, ${year}`
}

/** The formats for a select: each with `date` (today) written in it as its label. */
export function dateFormatOptions(
  date: Date = new Date(),
): { value: PdfSignatureDateFormat; label: string }[] {
  return PDF_SIGNATURE_DATE_FORMATS.map((value) => ({
    value,
    label: formatSignatureDate(date, value),
  }))
}

/** Languages and regions that write dates year first. */
const ISO_LANGUAGES: readonly string[] = ['sv', 'ja', 'zh', 'ko', 'hu', 'lt']
const ISO_LOCALES: readonly string[] = ['en-ca', 'fr-ca']

/** European languages, which write dates day first. */
const EU_LANGUAGES: readonly string[] = [
  ...['de', 'fr', 'es', 'it', 'pt', 'nl', 'da', 'nb', 'nn', 'no', 'fi', 'is', 'pl', 'cs', 'sk'],
  ...['sl', 'hr', 'sr', 'bs', 'mk', 'bg', 'ro', 'el', 'tr', 'et', 'lv', 'ru', 'uk', 'be', 'ca'],
  ...['eu', 'gl', 'lb', 'sq', 'mt'],
]

/**
 * The date format a browser locale (`navigator.language`) starts with:
 *
 * - `iso` where dates are written year first: Swedish, Japanese, Chinese, Korean, Hungarian,
 *   Lithuanian, and Canada (`en-CA`, `fr-CA`);
 * - `eu` for the other European languages (German, French, Spanish, Polish…): day first. Those
 *   that write `12/10/2026` get the dots too, as no numeric form here is closer;
 * - `medium` for English (`en-US`, `en-GB`, `en-AU`…) and everything else: with the month as a
 *   word it cannot be read as another day, whatever order the reader expects.
 *
 * `us` is never a default: `10/12/2026` reads as December 10 outside the United States, so it is
 * chosen by hand.
 */
export function defaultDateFormat(locale: string | null | undefined): PdfSignatureDateFormat {
  const tag = (locale ?? '').trim().toLowerCase().replace(/_/g, '-')
  const [language, ...rest] = tag.split('-')
  // The region is the first two-letter subtag after the language (`zh-Hant-TW`: `tw`).
  const region = rest.find((part) => part.length === 2)
  if (region && ISO_LOCALES.includes(`${language}-${region}`)) return 'iso'
  if (ISO_LANGUAGES.includes(language)) return 'iso'
  if (EU_LANGUAGES.includes(language)) return 'eu'
  return 'medium'
}

/** The browser's locale, or null where there is none (tests, a worker without `navigator`). */
export function browserLocale(): string | null {
  try {
    return typeof navigator === 'undefined' ? null : navigator.language || null
  } catch {
    return null
  }
}

/** The preferences of a browser that stored none. */
export function defaultSignaturePreferences(
  locale: string | null = browserLocale(),
): PdfSignaturePreferences {
  return { dateFormat: defaultDateFormat(locale), lastUsed: null, showName: false, showDate: false }
}

const restoreLastUsed = (value: unknown): PdfSignatureLastUsed | null =>
  isPlainObject(value) &&
  isSafeId(value.signatureId) &&
  isOneOf(PDF_SIGNATURE_MARK_ROLES, value.mark)
    ? { signatureId: value.signatureId, mark: value.mark }
    : null

/** The valid fields of a stored value; every other field takes its default. */
export function restoreSignaturePreferences(
  value: unknown,
  locale: string | null = browserLocale(),
): PdfSignaturePreferences {
  const defaults = defaultSignaturePreferences(locale)
  if (!isPlainObject(value) || value.version !== PDF_SIGNATURE_PREFERENCES_VERSION) return defaults
  return {
    dateFormat: isOneOf(PDF_SIGNATURE_DATE_FORMATS, value.dateFormat)
      ? value.dateFormat
      : defaults.dateFormat,
    lastUsed: restoreLastUsed(value.lastUsed),
    showName: typeof value.showName === 'boolean' ? value.showName : defaults.showName,
    showDate: typeof value.showDate === 'boolean' ? value.showDate : defaults.showDate,
  }
}

/** The date format in force: the registry's, else the one `locale` starts with. */
const dateFormatOf = (store: PreferenceStore, locale: string | null): PdfSignatureDateFormat =>
  store.get('units.signatureDateFormat', 'pdf') ?? defaultDateFormat(locale)

function readWith(
  storage: Pick<Storage, 'getItem'>,
  store: PreferenceStore,
  locale: string | null,
): PdfSignaturePreferences {
  const state = readJson(
    storage,
    PDF_SIGNATURE_PREFERENCES_KEY,
    (value) => restoreSignaturePreferences(value, locale),
    () => defaultSignaturePreferences(locale),
  )
  return { ...state, dateFormat: dateFormatOf(store, locale) }
}

function writeWith(
  storage: Pick<Storage, 'setItem'>,
  store: PreferenceStore,
  preferences: PdfSignaturePreferences,
  locale: string | null,
): void {
  const stored: StoredPreferences = {
    version: PDF_SIGNATURE_PREFERENCES_VERSION,
    lastUsed: preferences.lastUsed,
    showName: preferences.showName,
    showDate: preferences.showDate,
  }
  writeJson(storage, PDF_SIGNATURE_PREFERENCES_KEY, stored)
  // Only a changed format is written, so toggling Name or Date saves no format of the language's.
  if (preferences.dateFormat !== dateFormatOf(store, locale))
    store.set('units.signatureDateFormat', preferences.dateFormat, 'pdf')
}

export function readSignaturePreferences(
  storage: Pick<Storage, 'getItem'>,
  locale: string | null = browserLocale(),
): PdfSignaturePreferences {
  return readWith(storage, preferenceStoreFor(storage), locale)
}

/**
 * Saves the remembered state in the old key and a changed date format in the registry (Reset in
 * Preferences follows the language again).
 */
export function writeSignaturePreferences(
  storage: Pick<Storage, 'setItem'>,
  preferences: PdfSignaturePreferences,
  locale: string | null = browserLocale(),
): void {
  writeWith(storage, preferenceStoreFor(storage), preferences, locale)
}

/** The preferences of this tab, saved on every change and shared with React. */
export interface PdfSignaturePreferencesStore {
  get(): PdfSignaturePreferences
  /** Replaces the preferences and saves them (kept for this tab when storage refuses). */
  set(preferences: PdfSignaturePreferences): void
  /** Changes the named fields and keeps the others. */
  update(change: Partial<PdfSignaturePreferences>): void
  /** Reads the preferences from storage again (another tab wrote them). */
  reload(): void
  subscribe(listener: () => void): () => void
}

export function createPdfSignaturePreferences(
  storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
  locale: string | null = browserLocale(),
): PdfSignaturePreferencesStore {
  const registry = preferenceStoreFor(storage)
  let current: PdfSignaturePreferences | null = null
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const get = () => {
    current ??= readWith(storage, registry, locale)
    return current
  }
  // The date format changed in Preferences, another tab or another device.
  registry.subscribe(() => {
    if (current === null) return
    const dateFormat = dateFormatOf(registry, locale)
    if (dateFormat === current.dateFormat) return
    current = { ...current, dateFormat }
    notify()
  })
  const set = (preferences: PdfSignaturePreferences) => {
    // Through `restore`, so an invalid value from a caller is never kept or stored.
    current = restoreSignaturePreferences(
      { ...preferences, version: PDF_SIGNATURE_PREFERENCES_VERSION },
      locale,
    )
    writeWith(storage, registry, current, locale)
    notify()
  }
  return {
    get,
    set,
    update: (change) => set({ ...get(), ...change }),
    reload() {
      current = readWith(storage, registry, locale)
      notify()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

let shared: PdfSignaturePreferencesStore | null = null

/** The app's signature preferences (browser storage), with other tabs' writes followed. */
export function pdfSignaturePreferences(): PdfSignaturePreferencesStore {
  if (shared) return shared
  const store = createPdfSignaturePreferences()
  shared = store
  if (typeof window !== 'undefined')
    window.addEventListener('storage', (event) => {
      if (event.key === PDF_SIGNATURE_PREFERENCES_KEY) store.reload()
    })
  return store
}

/** The preferences in a component (re-renders on every change). */
export function usePdfSignaturePreferences(
  store: PdfSignaturePreferencesStore = pdfSignaturePreferences(),
): PdfSignaturePreferences {
  return useSyncExternalStore(store.subscribe, store.get, store.get)
}
