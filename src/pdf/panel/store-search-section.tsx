/**
 * The search section (docs/tasks/project-sheets-limits; first the project search of
 * project-sheets-review.md): while the left panel's search field holds text, one section shows what
 * the tab's sheet store holds of the query, for a single PDF and a project's Sheets tab alike, in
 * three groups, each with its count: **Sheets** (number and title; a store without register sheets
 * lists **Pages** by label), **Text** (per sheet or page, hits in context) and **Markups** (the
 * Markups List's query and haystack, with the subjects and conditions of the matches as chips). The
 * groups' rows sit at the group row's level (a text hit one level in, under its sheet or page). The
 * field's options (`usePdfSearchOptions`) apply: **Match case** and **Whole word** to every group
 * but Markups, and on a store with register sheets (`capabilities.sheets`) **Include earlier
 * revisions**, from the field's options menu, adds the superseded revisions' sheets, text and
 * snapshot markups, each labelled with its revision. The model is `store-search.ts`.
 *
 * Sheets, Pages and Markups answer at once; Text and the snapshots are read in the background after
 * a short pause in typing, each group shown as it grows, and a new query cancels the run. The text
 * is read again (quietly, the last answer shown meanwhile) when the store's content changes
 * (`onContent`: a single PDF's reader arriving). A click shows the place: a sheet or a page as its
 * page, a text hit at its place, a markup as the Markups List shows it (its sheet loaded, then
 * framed and selected); a row on an earlier revision opens it read-only, or goes to the sheet's
 * current revision where the view does not hold it and says so ("Rev 1 · opens current").
 */
import { ChevronDown, ChevronUp, FileText, LayoutGrid, PenLine, Search } from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { type ReactNode, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { useProjectSheetStorage } from '../../platform/platform-context'
import { DropdownMenuItem } from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { toast } from '../../ui/components/sonner'
import { TreeRow } from '../../ui/components/tree-row'
import { useExpandScope, useExpandState } from '../../ui/lib/expand/scope'
import { TreeRowList } from '../../ui/components/tree-row-list'
import { cn } from '../../ui/lib/utils'
import type { PdfLeftPanelProps } from '../app/ports'
import { usePdfSearchOptions } from '../app/search-mode'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from '../store/types'
import type { PdfPageHighlight } from '../view'
import { Count, countText } from './count'
import { revealTreeRow, scrollRowIntoScroller } from '../../ui/components/tree-row-list'
import type { FindHit } from '../../ui/find-stepping'
import { foldQuery, hitHighlights, hitPoint, type TextHit } from './panel-model'
import {
  earlierNote,
  type ProjectMarkupChip,
  type ProjectMarkupRow,
  type ProjectSearchSheetRow,
  type ProjectTextGroup,
  type ProjectTextHit,
  PROJECT_SEARCH,
  openSearchTarget,
  projectSearchMarkups,
  projectSearchSheets,
  type SearchPageRow,
  type SearchTarget,
  type SearchTargetHost,
  searchProjectText,
  searchSnapshotMarkups,
  storeSearchPages,
  textHitCount,
  viewHoldsRevision,
} from './store-search'
import { SectionRow } from './section-row'
import { usePdfSidebarSectionOpen } from './sidebar-sections'
import { useFindTarget } from './use-find-target'
import { unionBox } from '../view/locate'

/** Waiting time after the last key before the text and the snapshots are read, ms. */
const PROJECT_SEARCH_DELAY_MS = 200

type GroupId = 'sheets' | 'pages' | 'text' | 'markups'

const GROUP_LABELS: Readonly<Record<GroupId, string>> = {
  sheets: 'Sheets',
  pages: 'Pages',
  text: 'Text',
  markups: 'Markups',
}

export interface StoreSearchSectionProps {
  /** The tab's sheet store: its query, register, content and project. */
  store: SheetStore
  /** The left panel's search field. */
  query: string
  /** The tab's view (its setup, the pages and earlier page versions it holds). */
  document: PdfDocument
  /** The page being read: a new list of hits starts at the first hit on or after it. */
  pageId: string | null
  goToPage: PdfLeftPanelProps['goToPage']
  goToMarkup?: PdfLeftPanelProps['goToMarkup']
  onHitChosen?: PdfLeftPanelProps['onHitChosen']
  /** Locates a current text hit (FN26 to FN30: fly and ring); absent: Go to page at its centre. */
  locateText?: PdfLeftPanelProps['locateText']
  /** Opens an earlier revision read-only; absent: earlier hits open the current one. */
  openVersion?(pageId: string): void
  setHighlights(highlights: readonly PdfPageHighlight[]): void
}

/** A row of the section's list. */
type Row =
  | { kind: 'group'; id: GroupId; count: number; more: boolean; busy: boolean }
  | { kind: 'note'; key: string; text: string }
  | { kind: 'sheet'; item: ProjectSearchSheetRow }
  | { kind: 'page'; item: SearchPageRow }
  | { kind: 'textSheet'; group: ProjectTextGroup }
  | { kind: 'hit'; group: ProjectTextGroup; item: ProjectTextHit; index: number }
  | { kind: 'markup'; item: ProjectMarkupRow }

interface Background<T> {
  key: string
  value: T
  done: boolean
}

/** A number per store object: the text search's key changes with the store. */
const storeKeys = new WeakMap<SheetStore, number>()
let storeCount = 0
const storeKey = (store: SheetStore): number => {
  let key = storeKeys.get(store)
  if (key === undefined) storeKeys.set(store, (key = ++storeCount))
  return key
}

export function StoreSearchSection(props: StoreSearchSectionProps) {
  const { store, query, document, goToPage, setHighlights } = props
  const tile = useTileWindow()
  const sheets = store.query
  const [open, setOpen] = usePdfSidebarSectionOpen('text')
  // Earlier revisions only where the store has register sheets (L11).
  const withRevisions = store.capabilities.sheets
  const options = usePdfSearchOptions()
  const includeEarlier = withRevisions && options.includeEarlier
  const { matchCase, wholeWord } = options
  const match = useMemo(() => ({ matchCase, wholeWord }), [matchCase, wholeWord])
  // The content epoch: the store's content changed (a single PDF's reader arrived).
  const [epoch, contentChanged] = useReducer((n: number) => n + 1, 0)
  useEffect(() => store.onContent(contentChanged), [store])
  const [chips, setChips] = useState<{ subjects: string[]; typeIds: string[] }>({
    subjects: [],
    typeIds: [],
  })
  const groups = useExpandState()
  const collapsed = groups.ids
  const folded = foldQuery(query)
  const register = store.register?.() ?? null
  const projectId = store.projectId()
  const storage = useProjectSheetStorage()
  // A page the register does not name: by its label in the view (a single PDF's pages).
  const labelOf = useMemo(() => {
    const labels = new Map(document.pages.map((page) => [page.id, page.label]))
    return (pageId: string) => labels.get(pageId)
  }, [document.pages])

  // At once: the Sheets group (Go to sheet's matcher) or the Pages group, and the current
  // records' Markups group.
  const sheetRows = useMemo(
    () =>
      register ? projectSearchSheets(register.sheets, query, includeEarlier, match) : NO_SHEETS,
    [register, query, includeEarlier, match],
  )
  const pageRows = useMemo(
    () => (register ? NO_PAGES : storeSearchPages(sheets, query, match)),
    [register, sheets, query, match],
  )
  const markups = useMemo(
    () => projectSearchMarkups(sheets, register, query, { ...chips, labelOf }),
    [sheets, register, query, chips, labelOf],
  )

  // In the background: the text, then (with earlier revisions) the snapshots' markups.
  const latest = useRef({ sheets, register, query, document, markups, storage, labelOf })
  latest.current = { sheets, register, query, document, markups, storage, labelOf }
  // Match case searches the query as typed: its key too.
  const textKey = folded
    ? `${matchCase ? query.trim() : folded}|${includeEarlier}|${matchCase}|${wholeWord}|${storeKey(store)}`
    : ''
  // The content epoch the shown text was read at: a new one reads it again, quietly.
  const textEpoch = useRef(epoch)
  const [text, setText] = useState<Background<{ groups: ProjectTextGroup[]; truncated: boolean }>>({
    key: '',
    value: { groups: [], truncated: false },
    done: true,
  })
  const textState = useRef(text)
  textState.current = text
  useEffect(() => {
    if (!textKey) return
    // Again for new content: the last answer stays until the new one is complete.
    const quiet = textState.current.key === textKey && textEpoch.current !== epoch
    textEpoch.current = epoch
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const now = latest.current
      void searchProjectText(now.sheets, now.register, now.query, {
        includeEarlier,
        matchCase,
        wholeWord,
        signal: controller.signal,
        labelOf: now.labelOf,
        ...(quiet
          ? {}
          : {
              onProgress: (groups: ProjectTextGroup[]) => {
                if (!controller.signal.aborted)
                  setText({ key: textKey, value: { groups, truncated: false }, done: false })
              },
            }),
      }).then((value) => {
        if (!controller.signal.aborted) setText({ key: textKey, value, done: true })
      })
    }, PROJECT_SEARCH_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [textKey, epoch])
  const snapshotKey =
    folded && includeEarlier && storage && projectId
      ? `${folded}|${projectId}|${chips.subjects.join('\n')}|${chips.typeIds.join('\n')}`
      : ''
  const [snapshots, setSnapshots] = useState<Background<ProjectMarkupRow[]>>({
    key: '',
    value: [],
    done: true,
  })
  useEffect(() => {
    if (!snapshotKey) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const now = latest.current
      if (!now.storage || !projectId) return
      void searchSnapshotMarkups(
        {
          projectId,
          sheets: now.register,
          setupDocument: now.document,
          storage: now.storage,
        },
        now.query,
        {
          ...chips,
          current: now.markups.rows.map((row) => row.row),
          signal: controller.signal,
        },
      ).then(
        (value) => {
          if (!controller.signal.aborted) setSnapshots({ key: snapshotKey, value, done: true })
        },
        () => {
          if (!controller.signal.aborted) setSnapshots({ key: snapshotKey, value: [], done: true })
        },
      )
    }, PROJECT_SEARCH_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [snapshotKey])

  const textNow = text.key === textKey ? text : null
  const textGroups = textNow?.value.groups ?? NO_GROUPS
  const textBusy = !!textKey && !textNow?.done
  const snapshotNow = snapshotKey && snapshots.key === snapshotKey ? snapshots : null
  const snapshotRows = snapshotKey ? (snapshotNow?.value ?? NO_MARKUPS) : NO_MARKUPS
  const snapshotsBusy = !!snapshotKey && !snapshotNow?.done
  const markupRows = useMemo(
    () => (snapshotRows.length ? [...markups.rows, ...snapshotRows] : markups.rows),
    [markups.rows, snapshotRows],
  )

  // The text hits in one list (Previous / Next hit), those of the view's pages highlighted.
  const hits = useMemo(() => textGroups.flatMap((group) => group.hits), [textGroups])
  const [activeKey, setActiveKey] = useState<string | null>(null)
  useEffect(() => setActiveKey(null), [textKey])
  const viewPages = useMemo(
    () => new Map(document.pages.map((page, index) => [page.id, index + 1])),
    [document.pages],
  )
  const shownHits = useMemo(
    (): TextHit[] =>
      hits.map((item) => ({
        pageId: item.hit.pageId,
        label: item.label,
        number: viewPages.get(item.hit.pageId) ?? 0,
        boxesMm: viewPages.has(item.hit.pageId) ? item.hit.boxesMm : [],
        context: item.hit.context,
      })),
    [hits, viewPages],
  )
  // Find next and previous: in reading order, the register's sheets on a project (Next crosses
  // sheets), the view's pages on a single PDF.
  const sheetPlaces = useMemo(
    () => new Map((register?.sheets ?? []).map((sheet, index) => [sheet.id, index])),
    [register],
  )
  const findHits = useMemo(
    () => storeFindHits(textGroups, register ? sheetPlaces : null, viewPages),
    [textGroups, register, sheetPlaces, viewPages],
  )
  const pageIdRef = useRef(props.pageId)
  pageIdRef.current = props.pageId
  const listRef = useRef<HTMLDivElement>(null)
  const rowsRef = useRef<readonly Row[]>([])
  const find = useFindTarget({
    hits: findHits,
    resetKey: textKey,
    partial: textBusy,
    includeEarlier,
    priority: 1,
    position: () => {
      const pageId = pageIdRef.current
      if (!pageId) return null
      if (register) {
        const sheetId = sheets.scope?.sheetOf(pageId) ?? null
        return sheetId === null ? null : (sheetPlaces.get(sheetId) ?? null)
      }
      const number = viewPages.get(pageId)
      return number === undefined ? null : number - 1
    },
    show: (index) => {
      showHit(index)
      revealFindRow(listRef.current, rowsRef.current, index)
    },
  })
  const activeHit = find.current
  useEffect(
    () => setHighlights(hitHighlights(shownHits, activeHit)),
    [shownHits, activeHit, setHighlights],
  )
  // A phone's panel closes to show the hit chosen in it: the marks outlive it then.
  const hitsStay = useRef(false)
  useEffect(() => () => void (hitsStay.current || setHighlights([])), [setHighlights])

  const host: SearchTargetHost = {
    currentPageOf: (sheetId) => sheets.scope?.currentPageOf(sheetId) ?? null,
    holds: (pageId) => viewHoldsRevision(document, pageId),
    goToPage: (pageId, pointMm) =>
      tile.window.requestAnimationFrame(() => goToPage(pageId, pointMm)),
    ...(props.openVersion ? { openVersion: props.openVersion } : {}),
  }
  const openTarget = (target: SearchTarget) => void openSearchTarget(host, target)
  const showSheet = (item: ProjectSearchSheetRow) => {
    setActiveKey(`sheet:${item.key}`)
    const { match } = item
    if (item.earlier)
      return openTarget({
        sheetId: match.sheetId,
        pageId: match.revision.pageId,
        earlier: item.earlier,
      })
    // As Go to sheet: its current page (`goToPage` widens the scroll's filter when it hides it).
    const pageId = host.currentPageOf(match.sheetId) ?? match.revision.pageId
    host.goToPage(pageId)
  }
  const showPage = (item: SearchPageRow) => {
    setActiveKey(`page:${item.key}`)
    host.goToPage(item.pageId)
  }
  /** Shows a text hit at its place (its sheet loaded, an earlier revision opened read-only). */
  const showHit = (index: number) => {
    const item = hits[index]
    if (!item) return
    setActiveKey(`hit:${index}`)
    const group = textGroups.find((each) => each.hits.includes(item))
    // A current hit is located (fly and ring, again on every step or click); an earlier
    // revision's opens as before.
    const box = unionBox(item.hit.boxesMm)
    const locate = props.locateText
    if (locate && box && !group?.earlier) {
      tile.window.requestAnimationFrame(() => locate(item.hit.pageId, box))
      return
    }
    const point = hitPoint({ ...EMPTY_HIT, boxesMm: item.hit.boxesMm })
    openTarget({
      sheetId: group?.sheetId ?? '',
      pageId: item.hit.pageId,
      ...(point ? { pointMm: point } : {}),
      ...(group?.earlier && group.sheetId ? { earlier: group.earlier } : {}),
    })
  }
  const showMarkup = (item: ProjectMarkupRow) => {
    setActiveKey(`markup:${item.key}`)
    if (item.earlier && item.sheetId)
      return openTarget({ sheetId: item.sheetId, pageId: item.row.pageId, earlier: item.earlier })
    // As the Markups List: the markup's sheet loaded, then shown (and selected) on it.
    const id = item.row.id
    latest.current.sheets.records([id]).then(
      () => (props.goToMarkup ? props.goToMarkup(id) : goToPage(item.row.pageId)),
      (error: unknown) => toast.error(error instanceof Error ? error.message : String(error)),
    )
  }
  const toggleChip = (chip: ProjectMarkupChip) =>
    setChips((current) => {
      const values = current[chip.facet]
      return {
        ...current,
        [chip.facet]: values.includes(chip.value)
          ? values.filter((value) => value !== chip.value)
          : [...values, chip.value],
      }
    })

  // No page has content to search, and none opens on demand (a single PDF before its reader).
  const firstRef = document.pages[0] ? store.refOf(document.pages[0].id) : null
  const noContent = !store.openContent && !!firstRef && store.contentOf(firstRef) === null
  const rows = useMemo((): Row[] => {
    const out: Row[] = []
    const group = (id: GroupId, count: number, more: boolean, busy: boolean) => {
      out.push({ kind: 'group', id, count, more, busy })
      return !collapsed.has(id)
    }
    const limited = <T,>(list: readonly T[]) => list.slice(0, PROJECT_SEARCH.shownRows)
    const rest = (id: GroupId, total: number) => {
      if (total > PROJECT_SEARCH.shownRows)
        out.push({
          kind: 'note',
          key: `${id}:more`,
          text: `${total - PROJECT_SEARCH.shownRows} more: type more of the query to see them`,
        })
    }
    if (register) {
      if (group('sheets', sheetRows.length, false, false)) {
        for (const item of limited(sheetRows)) out.push({ kind: 'sheet', item })
        rest('sheets', sheetRows.length)
        if (!sheetRows.length)
          out.push({ kind: 'note', key: 'sheets:none', text: 'No sheet matches' })
      }
    } else if (group('pages', pageRows.length, false, false)) {
      for (const item of limited(pageRows)) out.push({ kind: 'page', item })
      rest('pages', pageRows.length)
      if (!pageRows.length) out.push({ kind: 'note', key: 'pages:none', text: 'No page matches' })
    }
    const hitCount = textHitCount(textGroups)
    if (group('text', hitCount, !!textNow?.value.truncated, textBusy)) {
      let index = 0
      for (const each of textGroups) {
        out.push({ kind: 'textSheet', group: each })
        for (const item of each.hits) out.push({ kind: 'hit', group: each, item, index: index++ })
      }
      if (!hitCount)
        out.push({
          kind: 'note',
          key: 'text:none',
          text: textBusy ? 'Searching the text…' : noContent ? NOT_OPEN_TEXT : 'No text found',
        })
    }
    if (group('markups', markupRows.length, false, snapshotsBusy)) {
      if (markups.coverage)
        out.push({ kind: 'note', key: 'markups:coverage', text: markups.coverage })
      for (const item of limited(markupRows)) out.push({ kind: 'markup', item })
      rest('markups', markupRows.length)
      if (!markupRows.length && !snapshotsBusy)
        out.push({ kind: 'note', key: 'markups:none', text: 'No markup matches' })
    }
    return out
  }, [
    register,
    sheetRows,
    pageRows,
    textGroups,
    textNow,
    textBusy,
    noContent,
    markupRows,
    markups.coverage,
    snapshotsBusy,
    collapsed,
  ])

  rowsRef.current = rows
  // The expand and collapse keys: the result groups, each open or closed.
  const expandScope = useExpandScope({
    nodes: () =>
      rows.flatMap((row) =>
        row.kind === 'group'
          ? [{ id: row.id, parentId: null, hasChildren: true, open: groups.isOpen(row.id) }]
          : [],
      ),
    apply: groups.apply,
  })
  if (!folded) return null
  const totalHits = hits.length
  const firstCount = register ? sheetRows.length : pageRows.length
  const note = (earlier: { label: string; pageId: string }) =>
    earlierNote(earlier, document, !!props.openVersion)
  const renderRow = (row: Row): ReactNode => {
    switch (row.kind) {
      case 'group': {
        const label = GROUP_LABELS[row.id]
        const count = `${row.count}${row.more ? '+' : ''}`
        return (
          <div data-project-search-group={row.id} data-project-search-count={row.count}>
            <TreeRow
              compact
              icon={GROUP_ICONS[row.id]}
              label={label}
              expandable
              expandId={row.id}
              isOpen={groups.isOpen(row.id)}
              onToggleOpen={() => groups.toggle(row.id)}
              secondary={
                row.busy && row.count === 0 ? (
                  'Searching…'
                ) : (
                  <Count
                    value={count}
                    title={`${label}: ${count}${row.busy ? ', searching' : ''}`}
                  />
                )
              }
              ariaLabel={`${label}, ${count}`}
            />
          </div>
        )
      }
      case 'note':
        return (
          <p
            className="px-6 py-0.5 text-xs text-muted-foreground"
            data-project-search-note={row.key}
          >
            {row.text}
          </p>
        )
      case 'sheet': {
        const { match, earlier } = row.item
        const name = earlier ? `${match.number} ${earlier.label}` : match.number
        return (
          <div data-project-search-sheet={match.number} data-search-result="">
            <TreeRow
              compact
              icon={<SidebarIcon id="doc-sheet" />}
              active={activeKey === `sheet:${row.item.key}`}
              label={name}
              secondary={earlier ? note(earlier) : match.title || undefined}
              ariaLabel={`Sheet ${name}${match.title ? `: ${match.title}` : ''}`}
              onRowClick={() => showSheet(row.item)}
            />
          </div>
        )
      }
      case 'page': {
        const { item } = row
        return (
          <div data-store-search-page={item.pageId} data-search-result="">
            <TreeRow
              compact
              icon={<SidebarIcon id="doc-sheet" />}
              active={activeKey === `page:${item.key}`}
              label={item.label}
              secondary={String(item.number)}
              ariaLabel={`Page ${item.label}`}
              onRowClick={() => showPage(item)}
            />
          </div>
        )
      }
      case 'textSheet': {
        const { group } = row
        const name = group.earlier ? `${group.number} ${group.earlier.label}` : group.number
        return (
          <div data-project-search-text-sheet={group.number}>
            <TreeRow
              compact
              icon={<SidebarIcon id="doc-sheet" />}
              label={group.title ? `${name} · ${group.title}` : name}
              secondary={
                group.earlier ? (
                  note(group.earlier)
                ) : (
                  <Count
                    value={group.hits.length}
                    title={countText(group.hits.length, 'hit', 'hits')}
                  />
                )
              }
              ariaLabel={`${name}: ${countText(group.hits.length, 'hit', 'hits')}`}
            />
          </div>
        )
      }
      case 'hit': {
        const { group, item, index } = row
        const name = group.earlier ? `${item.label} ${group.earlier.label}` : item.label
        return (
          <div
            data-project-search-hit={item.hit.pageId}
            data-find-hit={index}
            data-search-result=""
          >
            <TreeRow
              compact
              depth={1}
              icon={<SidebarIcon id="text-hit" />}
              active={index === activeHit}
              label={item.hit.context}
              ariaLabel={`Text on ${name}: ${item.hit.context}`}
              onRowClick={() => {
                find.showAt(index)
                const box = unionBox(item.hit.boxesMm)
                if (box) hitsStay.current = !!props.onHitChosen?.(item.hit.pageId, box)
              }}
            />
          </div>
        )
      }
      case 'markup': {
        const { item } = row
        const name = item.earlier ? `${item.number} ${item.earlier.label}` : item.number
        const secondary = [item.condition, item.earlier ? note(item.earlier) : name]
          .filter(Boolean)
          .join(' · ')
        return (
          <div data-project-search-markup={item.row.id} data-search-result="">
            <TreeRow
              compact
              icon={<SidebarIcon id="markups-pdf" />}
              active={activeKey === `markup:${item.key}`}
              label={item.label}
              secondary={secondary}
              ariaLabel={`Markup ${item.label} on ${name}`}
              onRowClick={() => showMarkup(item)}
            />
          </div>
        )
      }
    }
  }

  return (
    <SectionRow
      sectionId="text"
      label="Search"
      icon={<SidebarIcon id="find" />}
      open={open}
      onToggle={() => setOpen(!open)}
      secondary={
        textBusy || snapshotsBusy ? (
          'Searching…'
        ) : (
          <Count
            value={firstCount + totalHits + markupRows.length}
            title={[
              register
                ? countText(sheetRows.length, 'sheet', 'sheets')
                : countText(pageRows.length, 'page', 'pages'),
              countText(totalHits, 'text hit', 'text hits'),
              countText(markupRows.length, 'markup', 'markups'),
            ].join(', ')}
          />
        )
      }
      menu={
        <>
          <DropdownMenuItem disabled={totalHits === 0} onSelect={() => find.showAt(0)}>
            <ChevronUp />
            First text hit
          </DropdownMenuItem>
          <DropdownMenuItem disabled={totalHits === 0} onSelect={() => find.showAt(totalHits - 1)}>
            <ChevronDown />
            Last text hit
          </DropdownMenuItem>
        </>
      }
      trailing={
        <>
          <IconButton
            variant="ghost"
            size="icon-xs"
            label="Previous text hit"
            disabled={totalHits === 0}
            onClick={() => find.step(-1)}
          >
            <ChevronUp />
          </IconButton>
          <IconButton
            variant="ghost"
            size="icon-xs"
            label="Next text hit"
            disabled={totalHits === 0}
            onClick={() => find.step(1)}
          >
            <ChevronDown />
          </IconButton>
        </>
      }
    >
      <div
        data-project-search={projectId ?? undefined}
        data-store-search={store.mode}
        className="flex flex-col"
      >
        {markups.chips.length > 0 && (
          <div
            className="flex flex-wrap gap-1 px-2 pb-1"
            role="group"
            aria-label="Markup subjects and conditions"
            data-project-search-chips
          >
            {markups.chips.map((chip) => (
              <button
                key={`${chip.facet}:${chip.value}`}
                type="button"
                aria-pressed={chip.on}
                title={`${chip.facet === 'typeIds' ? 'Condition' : 'Subject'} ${chip.label}: ${countText(chip.count, 'markup', 'markups')}`}
                data-project-search-chip={chip.label}
                className={cn(
                  'max-w-full truncate rounded-md border border-border px-1.5 py-0.5 text-[11px] hover:bg-accent',
                  chip.on && 'border-info bg-info/10 text-foreground',
                )}
                onClick={() => toggleChip(chip)}
              >
                {chip.label}{' '}
                <span className="tabular-nums text-muted-foreground">{chip.count}</span>
              </button>
            ))}
          </div>
        )}
        <div ref={listRef} className="contents" {...expandScope}>
          <TreeRowList
            items={rows}
            getKey={rowKey}
            renderRow={renderRow}
            virtualize={{ rowHeightPx: 24 }}
          />
        </div>
      </div>
    </SectionRow>
  )
}

const GROUP_ICONS: Readonly<Record<GroupId, ReactNode>> = {
  sheets: <LayoutGrid aria-hidden="true" />,
  pages: <FileText aria-hidden="true" />,
  text: <Search aria-hidden="true" />,
  markups: <PenLine aria-hidden="true" />,
}

const NO_GROUPS: ProjectTextGroup[] = []
const NO_SHEETS: ProjectSearchSheetRow[] = []
const NO_PAGES: SearchPageRow[] = []
const NOT_OPEN_TEXT = 'The PDF is not open yet'
const NO_MARKUPS: ProjectMarkupRow[] = []
const EMPTY_HIT = { pageId: '', label: '', number: 0, context: '' }

function rowKey(row: Row): string {
  switch (row.kind) {
    case 'group':
      return `group:${row.id}`
    case 'note':
      return `note:${row.key}`
    case 'sheet':
      return `sheet:${row.item.key}`
    case 'page':
      return `page:${row.item.key}`
    case 'textSheet':
      return `text:${row.group.key}`
    case 'hit':
      return `hit:${row.index}`
    case 'markup':
      return `markup:${row.item.key}`
  }
}

/**
 * The Text group's hits as Find next steps through them: each keyed by its group and place in it
 * (stable while the read adds hits), placed by its sheet's index in the register on a project
 * (`sheetPlaces`), else by its page's in the view; an earlier revision's flagged.
 */
export function storeFindHits(
  groups: readonly ProjectTextGroup[],
  sheetPlaces: ReadonlyMap<string, number> | null,
  viewPages: ReadonlyMap<string, number>,
): FindHit[] {
  return groups.flatMap((group) =>
    group.hits.map((item, n): FindHit => {
      const page = viewPages.get(item.hit.pageId)
      const position = sheetPlaces
        ? group.sheetId === null
          ? null
          : (sheetPlaces.get(group.sheetId) ?? null)
        : page === undefined
          ? null
          : page - 1
      return { key: `${group.key}#${n}`, position, earlier: group.earlier !== null }
    }),
  )
}

/** Scrolls the row of the text hit `index` into view in the section (FN11). */
function revealFindRow(list: HTMLElement | null, rows: readonly Row[], index: number): void {
  // The list's own element (`TreeRowList`); not `instanceof`, which differs in a tile window.
  const inner = list?.firstElementChild as HTMLElement | null | undefined
  if (!inner) return
  const rowIndex = rows.findIndex((row) => row.kind === 'hit' && row.index === index)
  if (rowIndex < 0) return
  const win = inner.ownerDocument.defaultView
  win?.requestAnimationFrame(() => {
    if (revealTreeRow(inner, rowIndex)) return
    const row = inner.querySelector<HTMLElement>(`[data-find-hit="${index}"]`)
    if (row) scrollRowIntoScroller(row)
  })
}
