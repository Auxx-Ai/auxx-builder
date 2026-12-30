/**
 * A Preferences page: its title and line, where it is saved (*Synced to …* signed in, *Saved on
 * this device · Sign in to sync* signed out), the page's `top` (the preset tiles of Selection &
 * mouse), a card per group and Reset page at its foot while a row is changed. The search's results
 * (`PreferencesSearchResults`) list matching rows grouped by page; choosing one opens its page and
 * flashes the row (UP5).
 */
import { Cloud, Laptop } from 'lucide-react'
import { type ReactNode, useSyncExternalStore } from 'react'
import { PDF_ONLY } from '../../../config/app-edition'
import { Button } from '../../../ui/components/button'
import {
  DOUBLE_CLICK_GROUP,
  DOUBLE_CLICK_PREFERENCE_IDS,
  PREFERENCE_DEFINITIONS,
  type PreferencePage,
  type PreferencePageId,
  type PreferenceStore,
  preferenceStore,
} from '../../preferences'
import { usePreferencesSaveTarget } from './account'
import {
  changedPreferencesOfPage,
  isPreferenceRow,
  type PreferenceRowInfo,
  type PreferenceSearchPage,
  preferenceGroups,
  resetPreferencePage,
} from './model'
import { usePreferencePageExtra } from './page-extras'
import { PreferencesPageRow, SettingsCard } from './preference-row'
import { analyticsOffered } from '../../../analytics/preferences'
import { PrivacySection } from './privacy-section'

/** Where the page's values are saved (the only place sync and sign-in are named, with the heading). */
export function PreferencesSaveLine({ store }: { store?: PreferenceStore }) {
  const target = usePreferencesSaveTarget(store)
  return (
    <span
      className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
      data-testid="preferences-save-target"
      data-save-target={target.kind}
    >
      {target.kind === 'account' ? (
        <>
          <Cloud className="size-3.5" aria-hidden />
          {target.name ? `Synced to ${target.name}` : 'Synced to your account'}
        </>
      ) : (
        <>
          <Laptop className="size-3.5" aria-hidden />
          Saved on this device{!PDF_ONLY && ' · Sign in to sync'}
        </>
      )}
    </span>
  )
}

/** The page's changed rows, re-read on every change of the store. */
function useChangedRows(store: PreferenceStore, page: PreferencePageId) {
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  return changedPreferencesOfPage(store, page)
}

/**
 * Captions the Snap modes rows by their app: two rows of one group share a label (`UP-0` keeps
 * them two ids), so each names its app.
 */
function captionOf(row: PreferenceRowInfo, rows: readonly PreferenceRowInfo[]): ReactNode {
  if (!isPreferenceRow(row)) return undefined
  if (rows.filter((other) => other.label === row.label).length < 2) return undefined
  const apps = PREFERENCE_DEFINITIONS[row.id].apps
  return apps === 'all'
    ? undefined
    : apps.map((app) => (app === 'pdf' ? 'PDF' : 'Builder')).join(' & ')
}

export function PreferencesPage({
  page,
  top,
  flashId,
  close,
  store = preferenceStore(),
}: {
  page: PreferencePage
  /** Above the cards: the page's preset tiles (Selection & mouse). */
  top?: ReactNode
  /** The row the search chose (it flashes once). */
  flashId?: string | null
  close: () => void
  store?: PreferenceStore
}) {
  const changed = useChangedRows(store, page.id)
  const extra = usePreferencePageExtra(page.id)
  return (
    <div className="flex flex-col gap-4" data-testid={`preferences-page-${page.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-xs text-muted-foreground">{page.description}</p>
        <PreferencesSaveLine store={store} />
      </div>
      {top}
      {preferenceGroups(page.id).map((group) => (
        <SettingsCard
          key={group.title}
          title={group.title}
          action={
            group.title === DOUBLE_CLICK_GROUP &&
            DOUBLE_CLICK_PREFERENCE_IDS.some((id) => changed.includes(id)) ? (
              <Button
                variant="ghost"
                size="xs"
                // Inside the title's line height: the card does not move when it shows.
                className="-my-1.5"
                data-testid="preferences-reset-double-click"
                onClick={() => {
                  for (const id of DOUBLE_CLICK_PREFERENCE_IDS) store.reset(id)
                }}
              >
                Reset double-click choices
              </Button>
            ) : undefined
          }
        >
          {group.rows.map((row) => (
            <PreferencesPageRow
              key={row.id}
              row={row}
              caption={captionOf(row, group.rows)}
              flash={flashId === row.id}
              close={close}
            />
          ))}
        </SettingsCard>
      ))}
      {page.id === 'general' && analyticsOffered() && <PrivacySection close={close} />}
      {extra}
      {changed.length > 0 && (
        <div className="flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            data-testid="preferences-reset-page"
            onClick={() => resetPreferencePage(store, page.id)}
          >
            Reset page
          </Button>
        </div>
      )}
    </div>
  )
}

/** The search's results (UP5): matching rows grouped by page; a click opens the page at the row. */
export function PreferencesSearchResults({
  results,
  onChoose,
}: {
  results: readonly PreferenceSearchPage[]
  onChoose: (page: PreferencePageId, rowId: string) => void
}) {
  if (results.length === 0)
    return (
      <p
        className="py-6 text-center text-xs text-muted-foreground"
        data-testid="preferences-no-results"
      >
        No preferences match.
      </p>
    )
  return (
    <div className="flex flex-col gap-4" data-testid="preferences-search-results">
      {results.map(({ page, rows }) => (
        <SettingsCard key={page.id} title={page.label}>
          {rows.map((row) => (
            <button
              key={row.id}
              type="button"
              data-preference-result={row.id}
              className="flex flex-col items-start gap-0.5 px-3 py-2 text-left hover:bg-accent"
              onClick={() => onChoose(page.id, row.id)}
            >
              <span className="text-sm font-medium">{row.label}</span>
              <span className="text-xs text-muted-foreground">{row.description ?? row.group}</span>
            </button>
          ))}
        </SettingsCard>
      ))}
    </div>
  )
}
