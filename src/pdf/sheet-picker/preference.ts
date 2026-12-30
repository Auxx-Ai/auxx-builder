/**
 * The view the sheet picker remembers: `auxx-pdf-sheet-picker` version 1 in `localStorage`, per
 * browser and apart from the sidebar's. Only picking many remembers it, default List, Small;
 * picking one opens in Compact each time. A stored value of another version, or one that is not
 * valid, falls back to the default.
 */
import { browserStorage, readJson, writeJson } from '../../shell/preference-values'
import {
  type ItemViewChoice,
  isItemViewMode,
  isItemViewSize,
} from '../../ui/components/item-view-model'

export const PDF_SHEET_PICKER_PREFERENCE_KEY = 'auxx-pdf-sheet-picker'
export const PDF_SHEET_PICKER_PREFERENCE_VERSION = 1

export const SHEET_PICKER_MANY_VIEW: ItemViewChoice = Object.freeze({ mode: 'list', size: 'small' })
export const SHEET_PICKER_ONE_VIEW: ItemViewChoice = Object.freeze({
  mode: 'compact',
  size: 'small',
})

/** The valid stored view, else the default. */
export function restoreSheetPickerView(value: unknown): ItemViewChoice {
  if (!value || typeof value !== 'object') return SHEET_PICKER_MANY_VIEW
  const stored = value as { version?: unknown; mode?: unknown; size?: unknown }
  return stored.version === PDF_SHEET_PICKER_PREFERENCE_VERSION &&
    isItemViewMode(stored.mode) &&
    isItemViewSize(stored.size)
    ? { mode: stored.mode, size: stored.size }
    : SHEET_PICKER_MANY_VIEW
}

export const readSheetPickerView = (
  storage: Pick<Storage, 'getItem'> = browserStorage(),
): ItemViewChoice =>
  readJson(
    storage,
    PDF_SHEET_PICKER_PREFERENCE_KEY,
    restoreSheetPickerView,
    () => SHEET_PICKER_MANY_VIEW,
  )

export const writeSheetPickerView = (
  view: ItemViewChoice,
  storage: Pick<Storage, 'setItem'> = browserStorage(),
): void =>
  writeJson(storage, PDF_SHEET_PICKER_PREFERENCE_KEY, {
    version: PDF_SHEET_PICKER_PREFERENCE_VERSION,
    mode: view.mode,
    size: view.size,
  })
