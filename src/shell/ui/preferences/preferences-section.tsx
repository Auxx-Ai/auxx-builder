/**
 * The Preferences section of the one settings dialog, between the document's section and This
 * device, signed in or out: its sidebar pages from `PREFERENCE_PAGES` with a dot on a page with a
 * changed row, its heading's cloud (synced to the account) or laptop (this device), the shown page,
 * and the search's sidebar filter. Drawn by `ShellSettingsDialog`.
 */
import {
  Cloud,
  Laptop,
  Keyboard,
  Magnet,
  MousePointer2,
  PenLine,
  Power,
  Ruler,
  SlidersHorizontal,
} from 'lucide-react'
import { type ReactNode, useSyncExternalStore } from 'react'
import {
  PREFERENCE_PAGES,
  type PreferencePageId,
  type PreferenceStore,
  preferenceStore,
} from '../../preferences'
import type { SettingsPageEntry } from '../../settings-pages'
import { usePreferencesSaveTarget } from './account'
import { changedPreferencesOfPage, searchPreferences } from './model'
import { KeyboardSettingsPage } from './keyboard/keyboard-page'
import { PreferencesPage, PreferencesSearchResults } from './preferences-page'
import { PresetTiles } from './preset-tiles'

/** The section's id in the dialog's sidebar values (`settingsPageValue`). */
export const PREFERENCES_SECTION = 'preferences'

const PAGE_ICONS: Record<PreferencePageId, ReactNode> = {
  general: <SlidersHorizontal />,
  selection: <MousePointer2 />,
  snapping: <Magnet />,
  units: <Ruler />,
  'pdf-markup': <PenLine />,
  keyboard: <Keyboard />,
  saving: <Power />,
}

/**
 * What a page shows above its cards: Selection & mouse takes the Revit and Bluebeam preset tiles
 * (`preset-tiles.tsx`).
 */
export const PREFERENCE_PAGE_TOPS: Partial<Record<PreferencePageId, () => ReactNode>> = {
  selection: () => <PresetTiles page="selection" />,
}

/** The sidebar's dot beside a page with a changed row (UP9). */
function ChangedDot() {
  return (
    <span
      role="img"
      aria-label="Changed"
      data-preferences-changed
      className="mr-1 block size-1.5 rounded-full bg-info"
    />
  )
}

/** The section's pages for the sidebar, each with its dot while a row of it is changed. */
export function usePreferencesSettingsPages(
  store: PreferenceStore = preferenceStore(),
): SettingsPageEntry[] {
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  return PREFERENCE_PAGES.map((page) => ({
    id: page.id,
    label: page.label,
    icon: PAGE_ICONS[page.id],
    marker: changedPreferencesOfPage(store, page.id).length > 0 ? <ChangedDot /> : undefined,
  }))
}

/** At the section heading's end: where preferences are saved (the cloud or this device). */
export function PreferencesSectionMark({ store }: { store?: PreferenceStore }) {
  const target = usePreferencesSaveTarget(store)
  const title = target.kind === 'account' ? 'Synced to your account' : 'Saved on this device'
  return (
    <span
      className="flex items-center px-1 text-muted-foreground [&_svg]:size-3.5"
      title={title}
      aria-label={title}
      role="img"
      data-testid="preferences-section-mark"
      data-save-target={target.kind}
    >
      {target.kind === 'account' ? <Cloud /> : <Laptop />}
    </span>
  )
}

/** The section's page `pageId` (the first when unknown). */
export function PreferencesSettingsPage({
  pageId,
  flashId,
  close,
}: {
  pageId: string
  flashId?: string | null
  close: () => void
}) {
  const page = PREFERENCE_PAGES.find((entry) => entry.id === pageId) ?? PREFERENCE_PAGES[0]!
  // Keyboard draws its own rows.
  if (page.id === 'keyboard') return <KeyboardSettingsPage key={page.id} />
  return (
    <PreferencesPage
      key={page.id}
      page={page}
      top={PREFERENCE_PAGE_TOPS[page.id]?.()}
      flashId={flashId}
      close={close}
    />
  )
}

/** The search's results in the pane (UP5). */
export function PreferencesSearch({
  query,
  onChoose,
}: {
  query: string
  onChoose: (page: PreferencePageId, rowId: string) => void
}) {
  return <PreferencesSearchResults results={searchPreferences(query)} onChoose={onChoose} />
}

/** The section's page ids with a row matching `query` (the sidebar's filter while searching). */
export function preferencePagesMatching(query: string): ReadonlySet<string> {
  return new Set(searchPreferences(query).map((result) => result.page.id))
}
