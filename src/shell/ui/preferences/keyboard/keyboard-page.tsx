/**
 * Preferences › Keyboard, in the page layout of UP7:
 *
 * - its line and where it is saved; *Based on Revit · 2 changed*, **Import ▾** (`.auxxkeys` file…,
 *   Revit keyboard shortcuts (XML)…) and **Export** (`KB-2`'s `files.ts`), **Reset page**;
 * - a search by command name, with the ⌨ toggle a key pressed into it finds the command that owns
 *   it; the filters All, Builder, PDF, Estimator and Changed (Help › Keyboard shortcuts opens the
 *   page on the open app's, `openKeyboardSettings`);
 * - the keys not in effect (*Not applied*), then the rows grouped by ribbon tab and group
 *   (`KeyboardRowView`), the reserved keys of no command, and **Mouse and tool keys**, the apps'
 *   fixed gesture rows (`registerKeyGestures`), read-only.
 */
import { ChevronDown, Download, Keyboard, Search, Upload } from 'lucide-react'
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { ownerWindow } from '../../../../app-windows/owner'
import { INTERACTION_DEFAULTS } from '../../../../config/editor-policy'
import { Button } from '../../../../ui/components/button'
import { IconButton } from '../../../../ui/components/icon-button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../../ui/components/dropdown-menu'
import { Kbd } from '../../../../ui/components/kbd'
import { PressedButtons } from '../../../../ui/components/pressed-buttons'
import { toast } from '../../../../ui/components/sonner'
import { HelpKeys } from '../../../../ui/help-keys'
import { cn } from '../../../../ui/lib/utils'
import { formatBinding, type KeyBinding } from '../../../actions/keys'
import { APP_KEY_SCOPES, type AppKeyScope } from '../../../keyboard/bindings'
import { resetAllRows } from '../../../keyboard/editing'
import {
  exportAuxxKeys,
  importAuxxKeysFile,
  importRevitXmlFile,
  type KeymapImportPreview,
} from '../../../keyboard/files'
import {
  keyboardPageRequest,
  subscribeKeyboardPageRequest,
} from '../../../keyboard/settings-keyboard'
import { keyGestures } from '../../../keyboard/tables'
import { type PreferenceStore, preferenceStore } from '../../../preferences/store'
import { usePreferencesSaveTarget } from '../account'
import { SettingsCard, SettingsRow } from '../preference-row'
import { PreferencesSaveLine } from '../preferences-page'
import { KeyboardImportPreview } from './import-preview'
import { KeyboardRowView } from './keyboard-row'
import {
  APP_LABELS,
  basedOnText,
  filterKeyboardRows,
  groupKeyboardRows,
  KEYBOARD_FILTERS,
  type KeyboardFilter,
  notAppliedText,
  UNOWNED_RESERVED_KEYS,
} from './model'
import { createShortcutRecorder, type ShortcutRecorder } from './recorder'
import { useKeyboardData } from './use-keyboard'
import { SearchClearButton } from '../../../../ui/components/search-clear'

/** The last opening's filter the page has taken (a later visit by the sidebar shows All). */
let takenSerial = 0

/** The filter an opening asked for (Help › Keyboard shortcuts) not taken yet. */
function requestedFilter(): KeyboardFilter | null {
  const request = keyboardPageRequest()
  return request.serial > takenSerial ? request.filter : null
}

/** Takes that filter (once). */
function takeRequestedFilter(): KeyboardFilter | null {
  const filter = requestedFilter()
  takenSerial = keyboardPageRequest().serial
  return filter
}

/** Runs a file call of `KB-2`; an error is a toast. */
async function runFileCall<T>(call: () => T | Promise<T>): Promise<T | undefined> {
  try {
    return await call()
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'The shortcuts could not be read.')
    return undefined
  }
}

/** Import ▾ and Export (`KB-2`'s functions); an import's preview goes to `onPreview`. */
function KeyboardFileButtons({ onPreview }: { onPreview: (preview: KeymapImportPreview) => void }) {
  const auxx = useRef<HTMLInputElement>(null)
  const revit = useRef<HTMLInputElement>(null)
  const take =
    (call: (file: File) => Promise<KeymapImportPreview>) =>
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      if (file) void runFileCall(() => call(file)).then((preview) => preview && onPreview(preview))
    }
  return (
    <div className="flex items-center gap-1">
      <input
        ref={auxx}
        type="file"
        accept=".auxxkeys,application/json"
        hidden
        data-testid="keyboard-import-auxxkeys"
        onChange={take(importAuxxKeysFile)}
      />
      <input
        ref={revit}
        type="file"
        accept=".xml,text/xml,application/xml"
        hidden
        data-testid="keyboard-import-revit"
        onChange={take(importRevitXmlFile)}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" data-testid="keyboard-import">
            <Upload /> Import <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => auxx.current?.click()}>
            .auxxkeys file…
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => revit.current?.click()}>
            Revit keyboard shortcuts (XML)…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        size="sm"
        variant="outline"
        data-testid="keyboard-export"
        onClick={() => void runFileCall(() => exportAuxxKeys())}
      >
        <Download /> Export
      </Button>
    </div>
  )
}

/**
 * The search field: command names, or with ⌨ on the key pressed into it (two letters within the
 * chord window make a chord; Backspace clears, Escape turns ⌨ off).
 */
function KeyboardSearch({
  query,
  onQuery,
  keyMode,
  onKeyMode,
  searchKey,
  onSearchKey,
}: {
  query: string
  onQuery: (query: string) => void
  keyMode: boolean
  onKeyMode: (on: boolean) => void
  searchKey: KeyBinding | null
  onSearchKey: (key: KeyBinding | null) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState('')
  useEffect(() => {
    if (!keyMode) return
    const recorder: ShortcutRecorder = createShortcutRecorder({
      windowMs: INTERACTION_DEFAULTS.chordWindowMs,
      onPending: setPending,
      onCommit: onSearchKey,
    })
    // Before the dialog's Escape: the capture phase of the field's window.
    const field = input.current
    const win = ownerWindow(field)
    const onKey = (event: KeyboardEvent) => {
      if (!field || field.ownerDocument.activeElement !== field || event.isComposing) return
      if (event.key === 'Tab') return
      event.preventDefault()
      event.stopPropagation()
      const press = recorder.press(event)
      if (press === 'cancel') onKeyMode(false)
      else if (press === 'clear' || press === 'pending') onSearchKey(null)
    }
    win.addEventListener('keydown', onKey, true)
    return () => {
      recorder.dispose()
      setPending('')
      win.removeEventListener('keydown', onKey, true)
    }
  }, [keyMode, onKeyMode, onSearchKey])
  const shown = keyMode ? pending || (searchKey ? formatBinding(searchKey) : '') : query
  return (
    <div className="relative flex min-w-48 flex-1 items-center">
      <Search className="pointer-events-none absolute left-2 size-3.5 text-muted-foreground" />
      <input
        ref={input}
        type="search"
        value={shown}
        readOnly={keyMode}
        placeholder={keyMode ? 'Press a key…' : 'Search commands or press a key…'}
        aria-label={keyMode ? 'Press a key to find its command' : 'Search commands'}
        data-testid="keyboard-search"
        className="h-7 w-full rounded-md border bg-transparent pr-14 pl-7 text-sm outline-none focus-visible:border-ring"
        onChange={(event) => onQuery(event.currentTarget.value)}
      />
      {/* Left of the key button; while finding by key the field is read-only. */}
      <SearchClearButton value={keyMode ? '' : shown} floating className="right-7" />
      <IconButton
        size="icon-xs"
        className="absolute right-1"
        label="Find a command by its key"
        tooltip="Press a key to find the command that has it"
        aria-pressed={keyMode}
        data-testid="keyboard-search-by-key"
        data-pressed={keyMode || undefined}
        onClick={() => {
          onSearchKey(null)
          onKeyMode(!keyMode)
          input.current?.focus()
        }}
      >
        <Keyboard className={cn(keyMode && 'text-info')} />
      </IconButton>
    </div>
  )
}

/** The fixed gesture rows of the apps the filter shows (each once). */
function gestureRows(filter: KeyboardFilter) {
  const scopes: readonly AppKeyScope[] =
    filter === 'all' || filter === 'changed' ? APP_KEY_SCOPES : [filter]
  const seen = new Set<string>()
  return scopes.flatMap((scope) =>
    keyGestures(scope).flatMap((row) => {
      const id = `${row.keys}\u0000${row.text}`
      if (seen.has(id)) return []
      seen.add(id)
      return [{ ...row, scope }]
    }),
  )
}

/**
 * Every command is ~730 rows of chips, buttons and menus (~18,000 elements): mounted at once they
 * froze the dialog for seconds. A longer list mounts its rows only as they come near the pane's
 * view (a row-high placeholder until then; a row once seen stays). A short one (a search, Changed)
 * mounts every row, so what it lists is always there to use.
 */
const LAZY_ROWS_ABOVE = 80
/** A row of a label over its caption (`SettingsRow`), with the card's divider. */
const ROW_PLACEHOLDER_PX = 53
/** How far beyond the pane's view rows mount ahead of the scroll. */
const LAZY_ROWS_MARGIN = '800px 0px'

interface LazyRows {
  /** Null until the observer is made (placeholders wait). */
  readonly observe: ((element: Element, show: () => void) => () => void) | null
}

const WAITING: LazyRows = { observe: null }

const LazyRowsContext = createContext<LazyRows | null>(null)

/** One observer for the page's rows, on the pane's scroll viewport. */
function useLazyRows(page: React.RefObject<HTMLElement | null>, on: boolean): LazyRows | null {
  const lazyOn = on && typeof IntersectionObserver !== 'undefined'
  const [lazy, setLazy] = useState<LazyRows | null>(null)
  useEffect(() => {
    if (!lazyOn) {
      setLazy(null)
      return
    }
    const root = page.current?.closest('[data-slot="scroll-area-viewport"]') ?? null
    const shows = new Map<Element, () => void>()
    // The page's own window's observer (the Settings dialog may be in a tile window).
    const observer = new (ownerWindow(page.current).IntersectionObserver)(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          shows.get(entry.target)?.()
          shows.delete(entry.target)
          observer.unobserve(entry.target)
        }
      },
      { root, rootMargin: LAZY_ROWS_MARGIN },
    )
    setLazy({
      observe: (element, show) => {
        shows.set(element, show)
        observer.observe(element)
        return () => {
          shows.delete(element)
          observer.unobserve(element)
        }
      },
    })
    return () => observer.disconnect()
  }, [page, lazyOn])
  return lazyOn ? (lazy ?? WAITING) : null
}

/** A row mounted once near the view (see `LAZY_ROWS_ABOVE`). */
function LazyRow({ children }: { children: ReactNode }) {
  const lazy = useContext(LazyRowsContext)
  const place = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (!lazy?.observe || seen || !place.current) return
    return lazy.observe(place.current, () => setSeen(true))
  }, [lazy, seen])
  if (!lazy || seen) return children
  return <div ref={place} aria-hidden style={{ height: ROW_PLACEHOLDER_PX }} />
}

export function KeyboardSettingsPage({ store = preferenceStore() }: { store?: PreferenceStore }) {
  const data = useKeyboardData(store)
  const signedIn = usePreferencesSaveTarget(store).kind === 'account'
  const [filter, setFilter] = useState<KeyboardFilter>(() => requestedFilter() ?? 'all')
  const request = useSyncExternalStore(
    subscribeKeyboardPageRequest,
    keyboardPageRequest,
    keyboardPageRequest,
  )
  useEffect(() => {
    const asked = takeRequestedFilter()
    if (asked && request.serial > 0) setFilter(asked)
  }, [request])
  const [preview, setPreview] = useState<KeymapImportPreview | null>(null)
  const [query, setQuery] = useState('')
  const [keyMode, setKeyMode] = useState(false)
  const [searchKey, setSearchKey] = useState<KeyBinding | null>(null)
  const shown = useMemo(
    () =>
      filterKeyboardRows(data.rows, {
        filter,
        query,
        key: keyMode ? searchKey : null,
      }),
    [data.rows, filter, query, keyMode, searchKey],
  )
  const groups = useMemo(() => groupKeyboardRows(shown, data.tables), [shown, data.tables])
  const changedCount = data.rows.filter((row) => row.changed).length
  const preset = data.state.value.preset ?? 'auxx'
  const notApplied = data.rows.flatMap((row) => row.notApplied.map((entry) => ({ row, entry })))
  const gestures = gestureRows(filter)
  const searching = keyMode ? !!searchKey : query.trim() !== ''
  const page = useRef<HTMLDivElement>(null)
  const lazy = useLazyRows(page, shown.length > LAZY_ROWS_ABOVE)
  return (
    <div ref={page} className="flex flex-col gap-4" data-testid="preferences-page-keyboard">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-xs text-muted-foreground">Shortcuts for every command.</p>
        <PreferencesSaveLine store={store} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1 text-sm" data-testid="keyboard-based-on">
          {basedOnText(preset, changedCount)}
        </span>
        <KeyboardFileButtons onPreview={setPreview} />
        {changedCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            data-testid="keyboard-reset-page"
            onClick={() => data.write(resetAllRows(data.state))}
          >
            Reset page
          </Button>
        )}
      </div>
      {preview && <KeyboardImportPreview preview={preview} onDone={() => setPreview(null)} />}
      <div className="flex flex-wrap items-center gap-2">
        <KeyboardSearch
          query={query}
          onQuery={setQuery}
          keyMode={keyMode}
          onKeyMode={setKeyMode}
          searchKey={searchKey}
          onSearchKey={setSearchKey}
        />
        <PressedButtons
          label="Show"
          className="text-xs"
          options={KEYBOARD_FILTERS.map((entry) => ({ value: entry.id, label: entry.label }))}
          value={filter}
          onValueChange={setFilter}
        />
      </div>
      {notApplied.length > 0 && (
        <SettingsCard title="Not applied" testId="keyboard-not-applied-list">
          {notApplied.map(({ row, entry }) => (
            <div
              key={`${row.id}:${entry.scope}:${formatBinding(entry.binding)}`}
              className="px-3 py-2 text-xs"
            >
              <span className="font-medium">{row.label}</span>
              <span className="text-muted-foreground">
                {' · '}
                {APP_LABELS[entry.scope]}: {notAppliedText(entry, data.tables)}
              </span>
            </div>
          ))}
        </SettingsCard>
      )}
      {data.loading && data.rows.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted-foreground">Reading the commands…</p>
      ) : groups.length === 0 ? (
        <p
          className="py-6 text-center text-xs text-muted-foreground"
          data-testid="keyboard-no-results"
        >
          {keyMode && searchKey
            ? `No command has ${formatBinding(searchKey)}.`
            : 'No commands match.'}
        </p>
      ) : (
        <LazyRowsContext.Provider value={lazy}>
          {groups.map((group) => (
            <SettingsCard key={group.id} title={group.title} testId={`keyboard-group-${group.id}`}>
              {group.rows.map((row) => (
                <LazyRow key={row.id}>
                  <KeyboardRowView data={data} row={row} signedIn={signedIn} />
                </LazyRow>
              ))}
            </SettingsCard>
          ))}
        </LazyRowsContext.Provider>
      )}
      {!searching && (
        <>
          <SettingsCard title="Reserved" testId="keyboard-reserved">
            {UNOWNED_RESERVED_KEYS.map((reserved) => (
              <SettingsRow
                key={formatBinding(reserved.binding)}
                label={reserved.why[0]!.toUpperCase() + reserved.why.slice(1)}
                caption="All"
                control={
                  <span className="flex items-center gap-1 opacity-60">
                    <Kbd variant="outline">{formatBinding(reserved.binding)}</Kbd>
                  </span>
                }
              />
            ))}
          </SettingsCard>
          {gestures.length > 0 && (
            <SettingsCard title="Mouse and tool keys" testId="keyboard-gestures">
              {gestures.map((row) => (
                <div
                  key={`${row.scope}:${row.keys}:${row.text}`}
                  className="flex items-center gap-3 px-3 py-2"
                >
                  <span className="min-w-0 flex-1 text-sm">
                    {row.text}
                    {(filter === 'all' || filter === 'changed') && (
                      <span className="block text-xs text-muted-foreground">
                        {APP_LABELS[row.scope]}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0">
                    <HelpKeys keys={row.keys} />
                  </span>
                </div>
              ))}
            </SettingsCard>
          )}
        </>
      )}
    </div>
  )
}
