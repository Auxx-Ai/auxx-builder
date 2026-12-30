/**
 * The shared sheet picker's content: the same in every place, only its options differ. A search row
 * with Level, Issue, Preview and the view menu; discipline chips; the list (`ItemView`, only the
 * rows in view rendered); a footer. It keeps its own filter and ticks and never touches the Sheets
 * section's. Usually opened through `SheetPickerPopover` (`./sheet-picker-popover.tsx`).
 *
 * ```tsx
 * <SheetPicker
 *   {...tabSheetPickerSource(tab)}        // noun, entries, levelOrder, issueOrder (`./entries.ts`)
 *   many
 *   placeholder="Search, or type S2.01-S2.05…"
 *   groupBy="discipline"
 *   currentCode="S"
 *   initialTicked={entryIdsOfPages(entries, selectedPageIds)}
 *   noteOf={noteOf}                       // memoized
 *   applyLabel={(count) => `Paste on ${count} sheets`}
 *   onApply={(picked) => paste(picked.map((row) => row.entry.pageId))}
 * />
 * ```
 *
 * - **`many`:** ticks, Shift-click ranges, a heading's box, Tick all, Clear, the action in the footer
 *   with ⌘/Ctrl Enter, the typed range row. **One:** a click or Enter calls `onApply([row])`.
 * - **`allowNoTicks`** (with `many`): the action works with nothing ticked, for a caller where no
 *   sheets is an answer (Edit sheets… of a collection). Off: it waits for a tick.
 * - **`noteOf(entry, { ticked, view })`** (memoize it; SPK8) gives a row its note:
 *   `{ text?, warn?, refused?, current? }`. `warn` is amber with a warning and counted in the footer
 *   among ticks (`warningLabel`); `refused` is the reason a row is greyed and cannot be picked or
 *   ticked; `current` marks the row chosen already with a check. `ticked` is there for a rule that
 *   warns only once ticked (SPK9), `view` for a note of one view (the row's, when it is one).
 * - **Views (SPK2):** give entries `views`; a picked row then has `row.view`. A row with several
 *   (`row.hasViews`) only opens, and is never applied.
 * - **`likely`:** `{ id, reason }` of entries, a group first while not searching (SPK11).
 * - **`renderPreview(row)`** adds the Preview button and pane (`previewDefault` shows it at once),
 *   with the row pointed at, else the row arrowed to, else the first row. With it, a touch only shows
 *   a row and **Use** in the footer picks it (SPK11).
 * - **`openOn`:** the row chosen already: its sheet opened, the list scrolled to it, ↑ ↓ going on from
 *   it; it is not pointed at (no `onPoint`).
 * - **`onPoint(row | null)`** hears the row hovered or arrowed to, and null at the end (SPK3, the live
 *   overlay on the page). A stable function, please.
 * - **`renderPicture(entry, box)`** draws a thumbnail; default `renderStoredSheetPicture`, which reads
 *   sheet files' stored pictures. A plain PDF passes `pagesSheetPictures(source)`.
 * - **`footer`** adds to the footer's row, before the action.
 * - **Keys** (focus stays in the search field): ↑ ↓ point, Enter uses or ticks (or takes the typed
 *   range), ⌘/Ctrl Enter applies, Esc clears the query first and then falls through to close
 *   (`handleRef`'s `escape`, which the popover calls).
 * - **The view** picking many is remembered (SPK5, `./preference.ts`); picking one opens in Compact.
 *   Group by is per opening, from `groupBy`.
 * - **Hooks:** `data-sheet-picker`, `data-sheet-picker-row=<row key>`, `data-sheet-picker-count`,
 *   `data-sheet-picker-range`, `data-sheet-picker-apply`, `data-sheet-picker-chip=<discipline key>`,
 *   `data-sheet-picker-preview-button`, `data-sheet-picker-collections`.
 * - **`collections`** (`SheetPickerSource`): a dropdown after the chips, the list only, from All
 *   sheets, its choice the picker's own. Ticks outlive it, as any filter (SPK6).
 */
import {
  Check,
  CornerDownLeft,
  LayoutGrid,
  PanelRight,
  Search,
  TriangleAlert,
  X,
} from 'lucide-react'
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { Button } from '../../ui/components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../ui/components/dropdown-menu'
import { ItemTile, TileBadge } from '../../ui/components/item-tile'
import {
  ItemView,
  type ItemViewGroup,
  type ItemViewHandle,
  type ItemViewRenderContext,
} from '../../ui/components/item-view'
import { ItemViewMenuGroups } from '../../ui/components/item-view-menu'
import type { ItemViewChoice, ItemViewSize } from '../../ui/components/item-view-model'
import { KbdSubmit } from '../../ui/components/kbd'
import { TreeRow } from '../../ui/components/tree-row'
import { cn } from '../../ui/lib/utils'
import { CollectionsDropdown } from '../panel/sheets-section/collections-dropdown'
import type { SheetCollectionChoice } from '../project/sheet-collections'
import {
  canApplyTicks,
  filterSheetPickerEntries,
  hiddenTickCount,
  initialSheetPickerTicks,
  LIKELY_GROUP,
  queryWords,
  rowsTickState,
  type SheetPickerEntry,
  type SheetPickerGroup,
  type SheetPickerGroupBy,
  type SheetPickerLikely,
  type SheetPickerRow,
  type SheetPickerView,
  sheetPickerFacets,
  sheetPickerGroups,
  sheetPickerRowTitle,
  shownSheetPickerRows,
  tickableRowCount,
  tickedSheetPickerRows,
  typedSheetRange,
  warningTickCount,
  withRangeTicked,
  withRowsTicked,
  withRowToggled,
} from './model'
import { readSheetPickerView, SHEET_PICKER_ONE_VIEW, writeSheetPickerView } from './preference'
import { type RenderSheetPicture, renderStoredSheetPicture } from './sheet-picture'

export interface SheetPickerNote {
  /** On the row's right. */
  text?: string
  /** Amber with a warning; counted in the footer among ticks. */
  warn?: boolean
  /** Why the row cannot be picked: it is greyed, this in place of `text`. */
  refused?: string
  /** The row chosen already: a check, and `aria-current` on the row. */
  current?: boolean
}

export type SheetPickerNoteOf = (
  entry: SheetPickerEntry,
  state: { ticked: boolean; view?: SheetPickerView | undefined },
) => SheetPickerNote | null | undefined

export interface SheetPickerHandle {
  /** Esc: clears a query and answers true; false when there is none, and the host closes. */
  escape(): boolean
  /** Into the search field. */
  focus(): void
}

export interface SheetPickerProps {
  /** Ticks and a footer action; else a click or Enter picks one. */
  many: boolean
  /** "sheet" on a project, "page" on a plain PDF. */
  noun: 'sheet' | 'page'
  entries: readonly SheetPickerEntry[]
  placeholder: string
  /** Group by at opening; default none. */
  groupBy?: SheetPickerGroupBy
  /** The discipline code whose group comes first. */
  currentCode?: string | null
  /** The level whose group comes first. */
  currentLevel?: string | null
  levelOrder?: readonly string[]
  issueOrder?: readonly string[]
  /** The project's sheet collections; absent or empty: no dropdown (SC16). */
  collections?: readonly SheetCollectionChoice[]
  noteOf?: SheetPickerNoteOf
  likely?: readonly SheetPickerLikely[]
  /** Entry ids ticked at opening; refused ones are left out. */
  initialTicked?: readonly string[]
  /** The row chosen already (see the file comment): its entry's id and its row key. */
  openOn?: { entryId: string; rowKey: string } | null
  /** The pane beside the list; absent: no Preview button. */
  renderPreview?: (row: SheetPickerRow | null) => ReactNode
  previewDefault?: boolean
  onPoint?: (row: SheetPickerRow | null) => void
  renderPicture?: RenderSheetPicture
  /** The footer's action; default "Use 3 sheets". */
  applyLabel?: (count: number) => string
  /** The footer's warning count; default "2 with a warning". */
  warningLabel?: (count: number) => string
  /** Picking many: Apply also with no ticks (see the file comment). Default off. */
  allowNoTicks?: boolean
  /** Picked rows: the row chosen, or the ticked sheets in list order. */
  onApply: (picked: readonly SheetPickerRow[]) => void
  /** In the footer's row, before the action. */
  footer?: ReactNode
  handleRef?: Ref<SheetPickerHandle>
}

/** The list's row heights, CSS px, as the first estimate of its virtualizer. */
const ROW_HEIGHT: Readonly<Record<ItemViewSize | 'compact', number>> = {
  compact: 28,
  tiny: 40,
  small: 56,
  medium: 72,
  large: 104,
}
/** A sheet's picture in List, landscape as sheets are. */
const ROW_PICTURE: Readonly<Record<ItemViewSize, { widthPx: number; heightPx: number }>> = {
  tiny: { widthPx: 44, heightPx: 28 },
  small: { widthPx: 68, heightPx: 44 },
  medium: { widthPx: 92, heightPx: 60 },
  large: { widthPx: 132, heightPx: 85 },
}
const CHIP_ON = 'border-info bg-info/10'
const NO_NOTE: SheetPickerNote = Object.freeze({})
const NO_IDS: readonly string[] = Object.freeze([])
const getRowKey = (row: SheetPickerRow) => row.key
const toggled = (set: ReadonlySet<string>, id: string) => {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}

function FilterMenu({
  label,
  value,
  choices,
  onChange,
  onCloseAutoFocus,
}: {
  label: string
  value: string | null
  choices: readonly string[]
  onChange: (value: string | null) => void
  onCloseAutoFocus: (event: Event) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-sheet-picker-filter={label.toLowerCase()}
          className={cn(
            'rounded-md border border-border px-1.5 py-0.5 text-[11px] font-medium hover:bg-accent',
            value && CHIP_ON,
          )}
        >
          {value ?? label} ▾
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-h-72 overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        <DropdownMenuRadioGroup
          value={value ?? ''}
          onValueChange={(next) => onChange(next === '' ? null : next)}
        >
          <DropdownMenuRadioItem value="">Any {label.toLowerCase()}</DropdownMenuRadioItem>
          {choices.map((choice) => (
            <DropdownMenuRadioItem key={choice} value={choice}>
              {choice}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A row's note on its right: the refusal, or the text, amber when it warns. */
function NoteText({ note }: { note: SheetPickerNote }) {
  if (note.refused) return <span className="text-xs text-muted-foreground">{note.refused}</span>
  if (!note.text && !note.current) return null
  return (
    <span
      className={cn(
        'flex items-center gap-1 text-xs',
        note.warn ? 'text-warning' : 'text-muted-foreground',
      )}
    >
      {note.warn && <TriangleAlert className="size-3" />}
      {note.current && <Check className="size-3" />}
      {note.text}
    </span>
  )
}

export function SheetPicker({
  many,
  noun,
  entries,
  placeholder,
  groupBy: initialGroupBy = 'none',
  currentCode,
  currentLevel,
  levelOrder,
  issueOrder,
  collections,
  noteOf,
  likely,
  initialTicked = NO_IDS,
  openOn = null,
  renderPreview,
  previewDefault = false,
  onPoint,
  renderPicture = renderStoredSheetPicture,
  applyLabel,
  warningLabel,
  allowNoTicks = false,
  onApply,
  footer,
  handleRef,
}: SheetPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<ItemViewHandle>(null)
  const [query, setQuery] = useState('')
  const [disciplines, setDisciplines] = useState<ReadonlySet<string>>(() => new Set())
  const [level, setLevel] = useState<string | null>(null)
  const [issue, setIssue] = useState<string | null>(null)
  const [collectionId, setCollectionId] = useState<string | null>(null)
  const [groupBy, setGroupBy] = useState<SheetPickerGroupBy>(initialGroupBy)
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(openOn ? [openOn.entryId] : []),
  )
  const [view, setView] = useState<ItemViewChoice>(() =>
    many ? readSheetPickerView() : SHEET_PICKER_ONE_VIEW,
  )
  const [activeKey, setActiveKey] = useState<string | null>(openOn?.rowKey ?? null)
  const [pointedKey, setPointedKey] = useState<string | null>(null)
  const [preview, setPreview] = useState(previewDefault)
  /** A row shown by a touch, waiting for Use (SPK11). */
  const [tappedKey, setTappedKey] = useState<string | null>(null)
  const anchorKey = useRef<string | null>(null)
  const pointerType = useRef<string | null>(null)

  const noteFor = useCallback(
    (entry: SheetPickerEntry, ticked: boolean, view?: SheetPickerView): SheetPickerNote =>
      noteOf?.(entry, { ticked, view }) ?? NO_NOTE,
    [noteOf],
  )
  const isRefused = useCallback(
    (entry: SheetPickerEntry) => !!noteFor(entry, false).refused,
    [noteFor],
  )
  const [ticks, setTicks] = useState<ReadonlySet<string>>(() =>
    initialSheetPickerTicks(entries, initialTicked, isRefused),
  )

  useImperativeHandle(
    handleRef,
    () => ({
      escape() {
        const inputValue = inputRef.current?.value ?? ''
        if (!inputValue) return false
        setQuery('')
        setActiveKey(null)
        return true
      },
      focus() {
        inputRef.current?.focus()
      },
    }),
    [],
  )

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const facets = useMemo(
    () => sheetPickerFacets(entries, { levelOrder, issueOrder }),
    [entries, levelOrder, issueOrder],
  )
  const hasDisciplines = facets.disciplines.length > 0
  const collection = collections?.find((each) => each.id === collectionId) ?? null
  const collectionSheetIds = collection?.sheetIds
  const collectionSet = useMemo(
    () => (collectionSheetIds ? new Set(collectionSheetIds) : null),
    [collectionSheetIds],
  )
  const range = useMemo(
    () => (many ? typedSheetRange(query, entries) : null),
    [many, query, entries],
  )
  const filtered = useMemo(
    () =>
      filterSheetPickerEntries(
        entries,
        { query, disciplines, level, issue, collection: collectionSet },
        range ? new Set(range) : null,
      ),
    [entries, query, disciplines, level, issue, collectionSet, range],
  )
  const groups = useMemo(
    () =>
      sheetPickerGroups({
        entries: filtered,
        groupBy,
        words: range ? [] : queryWords(query),
        ranged: !!range,
        expanded,
        closed,
        icons: view.mode === 'icons',
        currentCode,
        currentLevel,
        levelOrder,
        likely,
      }),
    [
      filtered,
      groupBy,
      range,
      query,
      expanded,
      closed,
      view.mode,
      currentCode,
      currentLevel,
      levelOrder,
      likely,
    ],
  )
  const groupById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups])
  const itemGroups: ItemViewGroup<SheetPickerRow>[] = useMemo(
    () => groups.map((group) => ({ id: group.id, items: group.rows, open: group.open })),
    [groups],
  )
  const shown = useMemo(() => shownSheetPickerRows(groups), [groups])
  const shownByKey = useMemo(() => new Map(shown.map((row) => [row.key, row])), [shown])
  const active = activeKey === null ? null : (shownByKey.get(activeKey) ?? null)
  const pointed = pointedKey === null ? null : (shownByKey.get(pointedKey) ?? null)
  const tapped = tappedKey === null ? null : (shownByKey.get(tappedKey) ?? null)

  // It opens on what is already ticked, not at the top of the list (SPK6).
  const revealed = useRef(false)
  useEffect(() => {
    if (revealed.current) return
    revealed.current = true
    const input = inputRef.current
    const first =
      shown.find((row) => ticks.has(row.entry.id)) ??
      shown.find((row) => row.key === openOn?.rowKey)
    if (first && input)
      ownerWindow(input).requestAnimationFrame(() => listRef.current?.reveal(first.key))
  }, [shown, ticks, openOn])

  // The caller's live overlay follows the row; it ends with the picker.
  const pointedRow = useRef(pointed)
  pointedRow.current = pointed
  const pointHeard = pointed?.key ?? null
  useEffect(() => {
    onPoint?.(pointedRow.current)
  }, [pointHeard, onPoint])
  useEffect(() => {
    if (!onPoint) return
    return () => onPoint(null)
  }, [onPoint])

  const tickedRows = useMemo(() => tickedSheetPickerRows(entries, ticks), [entries, ticks])
  const tickCount = tickedRows.length
  const hiddenTicks = hiddenTickCount(tickedRows, shown)
  const warnings = warningTickCount(tickedRows, (entry) => !!noteFor(entry, true).warn)
  const shownTickable = useMemo(() => tickableRowCount(shown, isRefused), [shown, isRefused])
  const shownState = useMemo(
    () => rowsTickState(shown, ticks, isRefused),
    [shown, ticks, isRefused],
  )
  const rangeCount = useMemo(() => {
    if (!range) return 0
    const inRange = new Set(range)
    return entries.filter((entry) => inRange.has(entry.id) && !isRefused(entry)).length
  }, [range, entries, isRefused])
  const plural = (count: number) => `${count} ${noun}${count === 1 ? '' : 's'}`

  const toggle = (row: SheetPickerRow, shift: boolean) => {
    if (isRefused(row.entry)) return
    setTicks((before) =>
      withRowToggled(before, shown, row.key, shift ? anchorKey.current : null, isRefused),
    )
    anchorKey.current = row.key
  }
  const choose = (row: SheetPickerRow, shift = false) => {
    if (row.hasViews) {
      setExpanded((before) => toggled(before, row.entry.id))
      return
    }
    if (isRefused(row.entry) || noteFor(row.entry, false, row.view).refused) return
    if (many) {
      toggle(row, shift)
      return
    }
    // A touch cannot hover: with a preview to look at, a tap only shows the row (SPK11).
    if (renderPreview && pointerType.current === 'touch') {
      setPointedKey(row.key)
      setActiveKey(row.key)
      setTappedKey(row.key)
      return
    }
    onApply([row])
  }
  const takeRange = () => {
    if (!range || rangeCount === 0) return
    setTicks((before) => withRangeTicked(before, entries, range, isRefused))
    setQuery('')
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      if (event.defaultPrevented || !query) return
      event.preventDefault()
      event.stopPropagation()
      setQuery('')
      setActiveKey(null)
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (shown.length === 0) return
      const at = active ? shown.indexOf(active) : -1
      const step = event.key === 'ArrowDown' ? 1 : -1
      const next = shown[Math.max(0, Math.min(shown.length - 1, at + step))]
      if (!next) return
      setActiveKey(next.key)
      setPointedKey(next.key)
      listRef.current?.reveal(next.key)
      return
    }
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (many && (event.metaKey || event.ctrlKey)) {
      if (canApplyTicks(tickCount, allowNoTicks)) onApply(tickedRows)
      return
    }
    if (range) {
      takeRange()
      return
    }
    const row = active ?? shown[0]
    if (row) {
      pointerType.current = null
      choose(row)
    }
  }

  const renderGroupHeader = (group: ItemViewGroup<SheetPickerRow>) => {
    const info: SheetPickerGroup | undefined = groupById.get(group.id)
    if (!info?.label) return null
    const tickable = tickableRowCount(info.rows, isRefused)
    return (
      <TreeRow
        compact
        icon={
          <span className="w-4 text-center text-[10px] font-semibold" aria-hidden>
            {info.code}
          </span>
        }
        label={info.label}
        secondary={<span className="text-muted-foreground tabular-nums">{info.count}</span>}
        expandable
        isOpen={group.open}
        onToggleOpen={() => setClosed((before) => toggled(before, group.id))}
        selectable={many && info.id !== LIKELY_GROUP && tickable > 0}
        selected={rowsTickState(info.rows, ticks, isRefused)}
        selectionLabel={`Tick all of ${info.label}`}
        onSelectChange={(value) =>
          setTicks((before) => withRowsTicked(before, info.rows, value, isRefused))
        }
        rowProps={{ 'data-sheet-picker-group': info.id }}
      />
    )
  }

  const renderRow = (row: SheetPickerRow, context: ItemViewRenderContext) => {
    const { entry } = row
    const isTicked = ticks.has(entry.id)
    const own = noteFor(entry, isTicked, row.view)
    const note = !own.refused && row.likely ? { text: row.likely } : own
    const title = sheetPickerRowTitle(row)
    const pointerEnter = (event: { pointerType: string }) => {
      if (event.pointerType !== 'touch') setPointedKey(row.key)
    }
    if (context.mode === 'icons')
      return (
        <div
          data-sheet-picker-row={row.key}
          onPointerEnter={pointerEnter}
          className={cn(note.refused && 'opacity-50')}
        >
          <ItemTile
            boxPx={context.boxPx}
            picture={renderPicture(entry, { widthPx: context.boxPx, heightPx: context.boxPx })}
            caption={entry.number}
            captionContent={
              // SPK13: the number on line one, the title on line two.
              <span
                className="block"
                title={[entry.number, title, note.refused ?? note.text].filter(Boolean).join('\n')}
                onClick={(event) => choose(row, event.shiftKey)}
              >
                <span className="block truncate font-medium">{entry.number}</span>
                <span className="block truncate text-muted-foreground">{title}</span>
              </span>
            }
            tooltip={[entry.number, title, note.refused ?? note.text].filter(Boolean).join('\n')}
            badges={
              note.warn && !note.refused
                ? {
                    topLeft: (
                      <TileBadge>
                        <TriangleAlert className="size-3 text-warning" />
                      </TileBadge>
                    ),
                  }
                : {}
            }
            current={activeKey === row.key || !!own.current}
            selected={many ? isTicked : false}
            selecting={many}
            {...(many
              ? {
                  onSelectChange: (_: boolean, modifiers: { shift: boolean }) =>
                    toggle(row, modifiers.shift),
                  selectionLabel: `Tick ${entry.number}`,
                }
              : {})}
            onClick={(event) => choose(row, event.shiftKey)}
          />
        </div>
      )
    const secondary = row.hasViews ? (
      <span className="text-xs text-muted-foreground">{entry.views?.length} views</span>
    ) : note.refused || note.text || note.current ? (
      <NoteText note={note} />
    ) : !many && row.view && entry.discipline ? (
      // Other view… (SPK10): the row's discipline on its right.
      <span className="text-xs text-muted-foreground">{entry.discipline.label}</span>
    ) : undefined
    return (
      <div onPointerEnter={pointerEnter}>
        <TreeRow
          compact={context.mode === 'compact'}
          depth={row.nested ? 1 : 0}
          active={activeKey === row.key}
          disabled={!!note.refused}
          {...(note.refused ? { description: note.refused } : {})}
          selectable={many}
          selecting={many}
          selected={many ? isTicked : false}
          selectionLabel={`Tick ${entry.number}`}
          toggleSelectionOnRowClick={many && !row.hasViews}
          onSelectChange={many ? (_, modifiers) => toggle(row, modifiers.shift) : undefined}
          onRowClick={() => choose(row)}
          expandable={row.hasViews}
          isOpen={!!row.open}
          onToggleOpen={row.hasViews ? () => choose(row) : undefined}
          label={
            context.mode === 'list' ? (
              <span className="flex min-w-0 items-center gap-2">
                {renderPicture(entry, ROW_PICTURE[context.size])}
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{entry.number}</span>
                  <span className="truncate text-xs text-muted-foreground">{title}</span>
                </span>
              </span>
            ) : (
              <span className="flex min-w-0 items-center gap-1.5">
                {!row.nested && <span className="shrink-0 font-medium">{entry.number}</span>}
                <span className="truncate text-muted-foreground">{title}</span>
              </span>
            )
          }
          secondary={secondary}
          rowProps={{
            'data-sheet-picker-row': row.key,
            ...(own.current ? { 'aria-current': 'true' } : {}),
          }}
        />
      </div>
    )
  }

  // The keys work from the search field: a menu of the picker hands the focus back there.
  const focusSearch = (event: Event) => {
    event.preventDefault()
    inputRef.current?.focus()
  }
  const filtersOn = disciplines.size > 0 || !!level || !!issue || !!collection
  const previewOn = preview && !!renderPreview
  const previewRow = pointed ?? active ?? shown.find((row) => !row.hasViews) ?? null
  const looksAt = !!renderPreview || !!onPoint

  return (
    <div
      className="flex min-h-0 max-w-full flex-1"
      data-sheet-picker
      onPointerDownCapture={(event) => {
        pointerType.current = event.pointerType
      }}
    >
      <div className="flex min-h-0 w-[460px] min-w-0 shrink flex-col">
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border/60 pl-3 pr-1.5">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActiveKey(null)
              setTappedKey(null)
            }}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            aria-label={placeholder}
            className="m-0 h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-sm shadow-none outline-hidden placeholder:text-muted-foreground"
          />
          {query && (
            <Button variant="ghost" size="icon-sm" aria-label="Clear" onClick={() => setQuery('')}>
              <X />
            </Button>
          )}
          {(facets.levels.length > 0 || facets.issues.length > 0) && (
            <span className="flex shrink-0 items-center gap-1">
              {facets.levels.length > 0 && (
                <FilterMenu
                  label="Level"
                  value={level}
                  choices={facets.levels}
                  onChange={setLevel}
                  onCloseAutoFocus={focusSearch}
                />
              )}
              {facets.issues.length > 0 && (
                <FilterMenu
                  label="Issue"
                  value={issue}
                  choices={facets.issues}
                  onChange={setIssue}
                  onCloseAutoFocus={focusSearch}
                />
              )}
            </span>
          )}
          {renderPreview && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-pressed={preview}
              title="Preview"
              className={cn(preview && 'bg-accent')}
              onClick={() => setPreview(!preview)}
              data-sheet-picker-preview-button
            >
              <PanelRight />
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" title="View" data-sheet-picker-view>
                <LayoutGrid />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={focusSearch}>
              <ItemViewMenuGroups
                view={view}
                onChange={(next) => {
                  setView(next)
                  if (many) writeSheetPickerView(next)
                }}
              />
              {hasDisciplines && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>Group by</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={groupBy}
                    onValueChange={(next) => setGroupBy(next as SheetPickerGroupBy)}
                  >
                    <DropdownMenuRadioItem value="discipline">Discipline</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="level">Level</DropdownMenuRadioItem>
                    <DropdownMenuRadioItem value="none">None</DropdownMenuRadioItem>
                  </DropdownMenuRadioGroup>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {(hasDisciplines || !!collections?.length) && (
          <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border/60 px-3 py-1.5">
            {facets.disciplines.map((each) => (
              <button
                key={each.key}
                type="button"
                aria-pressed={disciplines.has(each.key)}
                title={`${each.label}: ${each.count}`}
                data-sheet-picker-chip={each.key}
                className={cn(
                  'min-w-7 rounded-md border border-border px-1.5 py-0.5 text-[11px] font-medium tabular-nums hover:bg-accent',
                  disciplines.has(each.key) && CHIP_ON,
                )}
                onClick={() => setDisciplines((before) => toggled(before, each.key))}
              >
                {each.code}
              </button>
            ))}
            {!!collections?.length && (
              <CollectionsDropdown
                collections={collections}
                active={collection}
                onPick={setCollectionId}
                hook="data-sheet-picker-collections"
                onCloseAutoFocus={focusSearch}
              />
            )}
          </div>
        )}
        {range && (
          <button
            type="button"
            className="flex h-9 shrink-0 items-center gap-2 border-b border-border/60 bg-info/10 px-3 text-left text-sm"
            onClick={takeRange}
            data-sheet-picker-range
          >
            <span className="min-w-0 flex-1 truncate">
              Tick {plural(rangeCount)}: {query}
            </span>
            <CornerDownLeft className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        )}
        <div
          className="min-h-0 flex-1 overflow-y-auto px-1 py-1"
          onPointerLeave={(event) => {
            if (event.pointerType !== 'touch') setPointedKey(null)
          }}
        >
          {groups.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">
              No {noun}s match{filtersOn ? ' these filters' : ''}
            </p>
          ) : (
            <ItemView
              groups={itemGroups}
              getId={getRowKey}
              mode={view.mode}
              size={view.size}
              handleRef={listRef}
              listVirtualize={{
                rowHeightPx: view.mode === 'list' ? ROW_HEIGHT[view.size] : ROW_HEIGHT.compact,
                minRows: 60,
              }}
              renderGroupHeader={renderGroupHeader}
              renderItem={renderRow}
            />
          )}
        </div>
        {/* The footer: the count and, picking many, the action. */}
        <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-t border-border/60 px-3 py-1.5 text-xs text-muted-foreground">
          {many ? (
            <>
              <span className="font-medium text-foreground tabular-nums" data-sheet-picker-count>
                {plural(tickCount)}
              </span>
              {hiddenTicks > 0 && <span>· {hiddenTicks} not shown</span>}
              {warnings > 0 && (
                <span className="flex items-center gap-1 text-warning">
                  <TriangleAlert className="size-3" />
                  {warningLabel?.(warnings) ?? `${warnings} with a warning`}
                </span>
              )}
              {shownTickable > 0 && (
                <button
                  type="button"
                  className="underline-offset-2 hover:underline"
                  onClick={() =>
                    setTicks((before) =>
                      withRowsTicked(before, shown, shownState !== true, isRefused),
                    )
                  }
                >
                  {shownState === true ? 'Untick shown' : `Tick all ${shownTickable}`}
                </button>
              )}
              {tickCount > 0 && (
                <button
                  type="button"
                  className="underline-offset-2 hover:underline"
                  onClick={() => setTicks(new Set())}
                >
                  Clear
                </button>
              )}
              {footer}
              <Button
                size="sm"
                className="ml-auto"
                disabled={!canApplyTicks(tickCount, allowNoTicks)}
                onClick={() => onApply(tickedRows)}
                data-sheet-picker-apply
              >
                {applyLabel?.(tickCount) ?? `Use ${plural(tickCount)}`}
                <KbdSubmit variant="inline" size="sm" className="ml-1" />
              </Button>
            </>
          ) : (
            <>
              <span className="tabular-nums" data-sheet-picker-count>
                {filtered.length} of {entries.length} {noun}s
              </span>
              {footer}
              {tapped ? (
                <Button
                  size="sm"
                  className="ml-auto"
                  onClick={() => onApply([tapped])}
                  data-sheet-picker-apply
                >
                  Use
                </Button>
              ) : (
                <span className="ml-auto">
                  ↑↓ {looksAt ? 'preview' : 'move'} · ↵ use · Esc back
                </span>
              )}
            </>
          )}
        </div>
      </div>
      {previewOn && (
        <div className="flex min-h-0 w-[420px] min-w-0 shrink flex-col border-l border-border/60 p-2">
          {renderPreview?.(previewRow)}
        </div>
      )}
    </div>
  )
}
