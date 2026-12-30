/**
 * The Categories section of the PDF sidebar: every category set with its values, so the sets, their
 * values and how much is unsorted are seen without opening a dialog. Since takeoff fields a set is
 * a choice field and its values its choices (owner decision 6): the rows are the project's choice
 * fields (`categoryPanelSets`), and a rename edits the field. A `SectionRow` beside Takeoff with
 * the set that colors the page as its secondary text; rows are `TreeRow compact` with the builder's
 * row menus (`RowMenu`, a right-click on the row):
 *
 * - **a set** (depth 0, its values nested under it as a Takeoff folder's rows): a click opens and
 *   closes it; its menu colors the page by it (View › Color by, TK17; its zones drawn faintly) or
 *   goes back to Color by condition, and the set coloring the page shows a palette icon; likewise
 *   Pattern by hatches the page by it, with a hash icon;
 * - **a value** (a field only zones use is listed too, as its values are renamed and managed here;
 *   its zones are in the Zones section): its swatch (with its hatch), name and count of takeoff
 *   objects (the edge length for a set used on edges); a click makes it the sticky value of its set
 *   (the Categories chip's value while drawing, TK16) and a second click clears it. A target goes
 *   through its objects one at a time. Menu: Select objects on this page or in the document, Hide
 *   category and Isolate category (a dimmed value has Show category and Isolate category, a hidden
 *   one Show category, and Show all in the set comes while any value is hidden or dimmed), Rename
 *   (the choice in its field, `editField`) and Manage categories… (the Fields dialog);
 * - **(No value)** per set that applies to objects, tinted as a warning when not zero: a click
 *   selects the unsorted objects of the current page; a target goes through them.
 *
 * The toolbar is the Takeoff section's: its search narrows the sets and values by name
 * (`narrowedCategorySets`), sets with matches opening on their own without touching what the user
 * closed, and its Filter button (`category-filters.tsx`) holds This page / All pages (what the
 * counts read), one Set, and Show (Used here, Unsorted). While narrowed, a set's eye and lock act on
 * the rows shown. The sticky values stay listed.
 *
 * Every change goes through the commands the Categories dialog uses (one undo step each); Color by,
 * the filters and the sticky values are the app's (per tab, per document for the session; not
 * saved); the search is the section's own.
 */
import {
  Circle,
  Eye,
  EyeOff,
  Hash,
  MousePointerClick,
  Palette,
  Pin,
  Plus,
  Settings2,
  Tags,
} from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { memo, type ReactNode, type RefObject, useState } from 'react'
import { DropdownMenuItem } from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { LayerToggleColumns, LayerToggleSlot } from '../../ui/components/layer-toggles'
import { EmptySection } from '../../ui/components/section'
import { SectionToolbar } from '../../ui/components/section-toolbar'
import { useExpandScope } from '../../ui/lib/expand/scope'
import { RowHoverActions, TREE_ROW_INDENT_PX, TreeRow } from '../../ui/components/tree-row'
import { COMPACT_ROWS_VIRTUALIZE, TreeRowList } from '../../ui/components/tree-row-list'
import {
  RowContextMenu,
  RowMenu,
  RowMenuItem,
  RowMenuRename,
  RowMenuSeparator,
} from '../../ui/row-menu'
import type { PdfBox } from '../../integrations/pdf'
import { formatMeasureLength } from '../measure/format'
import type { PdfDocument } from '../model/document'
import type { SheetQuery } from '../store/types'
import { type CategoryHideIsolateRequest, categoryValueCommands } from './category-hide-isolate'
import type { EyeState, HideMode } from '../view/hide-isolate'
import { Count, countText } from '../panel/count'
import { SectionRow } from '../panel/section-row'
import { usePdfSidebarSectionOpen } from '../panel/sidebar-sections'
import { type PdfPageStore, usePdfCurrentPage } from '../workspace/page-store'
import type { SheetStoreCascades } from '../store/types'
import { CATEGORIES_LABEL, categorySetsOf } from './categories'
import type { LocateStep } from './condition-locate'
import type { ConditionPlace } from './condition-places'
import {
  categoryFiltersNote,
  CategoryFiltersButton,
  type CategoryFilters,
  FiltersNote,
} from './category-filters'
import {
  type CategoryPanelObjects,
  type CategoryPanelSet,
  type CategoryPanelShown,
  type CategoryPanelValue,
  objectsOnPage,
  NO_ZONE_LABEL,
  scopedObjects,
} from './category-panel'
import {
  inertWhile,
  useCategoryPanelSets,
  useNarrowedCategorySets,
} from './use-category-panel-sets'
import {
  choiceRenameKey as valueKey,
  ColumnToggle,
  FieldSetRow,
  FieldValueRow,
  GroupLayerToggles,
  TreeSearchField,
  useChoiceRename,
  useMarkupLocate,
  useTreeSearch,
} from './field-tree-rows'

export interface PdfCategoriesSectionProps {
  /** The view: the sets and their values. */
  document: PdfDocument
  /** Every page's takeoff (the store's query): the objects, zones and edges counted. */
  sheets: SheetQuery
  /** The store's cascades (a value's rename reaches every page, `PS-1` step 3). */
  cascades: SheetStoreCascades
  /** Where the tab's page is read: the page counts and (No value)'s click. */
  pageStore: PdfPageStore
  /** The tab whose page it is. */
  presentationId: string
  /** The tab's filters (`category-filters.tsx`). */
  filters: CategoryFilters
  onFiltersChange: (patch: Partial<CategoryFilters>) => void
  /** The set that colors the active tab (View › Color by); undefined: by condition. */
  colorBy: string | undefined
  /** Colors the active tab by a set; null: by condition. */
  onColorBy: (setId: string | null) => void
  /** The set that hatches the active tab (View › Pattern by); undefined: own patterns. */
  patternBy?: string | undefined
  /** Hatches the active tab by a set; null: own patterns. Absent: no Pattern by items. */
  onPatternBy?: (setId: string | null) => void
  /** The sticky values of the document, by set id (TK16). */
  sticky: Readonly<Record<string, string>>
  /** Makes `name` the sticky value of `setId`; null clears it. */
  onSticky: (setId: string, name: string | null) => void
  onSelectMarkups: (ids: readonly string[]) => void
  /** Opens the Categories dialog on a set. */
  onManage: (setId: string) => void
  /**
   * The header's + (New category set, as the Categories dialog's): adds a set and opens the
   * dialog on it. Absent: no +.
   */
  onNewSet?: () => void
  onMessage: (message: string | null) => void
  /**
   * Hide category and Isolate category on a value or (No value) of a set that applies to objects
   * (wired by `SG-16`). Absent: no such items.
   */
  onHideIsolateCategory?: (request: CategoryHideIsolateRequest) => void
  /**
   * The tab's hidden set over the values of a set that applies to objects: each value's eye, a
   * set's over its values. Absent: no eyes.
   */
  visibility?: CategoryVisibility
  /** The tab's locks over those values (`pick-locks.ts`). Absent: no locks. */
  locks?: CategoryLocks
  /** Goes to a page, or to `box` of it. Absent: no target. */
  onLocatePage?: (place: ConditionPlace, box?: PdfBox) => void
  /** Flashes objects (page mm) on arrival. */
  onFlashObjects?: (pageId: string, boxes: readonly PdfBox[]) => void
  /** The target's popover closed: the page takes the whole pane again. */
  onLocateEnd?: () => void
  /** The sidebar's one open target (shared with the Takeoff section's): F3 / ⇧F3 step there. */
  locateStepRef?: RefObject<LocateStep | null>
}

/** A value's eye in the tab's hidden set (`value` null: (No value)). */
export interface CategoryVisibility {
  modeOf: (setId: string, value: string | null) => HideMode | null
  /** Dims the values, hides them or shows them. */
  setEye: (setId: string, values: readonly (string | null)[], eye: EyeState) => void
}

/** A value's lock in the tab's locks (`value` null: (No value)). */
export interface CategoryLocks {
  isLocked: (setId: string, value: string | null) => boolean
  setLocked: (setId: string, values: readonly (string | null)[], locked: boolean) => void
}

/** A row nested under its set. */
type ValueRow =
  | { kind: 'value'; key: string; value: CategoryPanelValue }
  | { kind: 'none'; key: string }

/**
 * The objects count's tooltip: in the document, and on the page being read. `pageId` undefined: the
 * tooltip is not about to show, and the page's objects are not counted.
 */
export function objectsTitle(
  objects: CategoryPanelObjects,
  what: string,
  pageId: string | null | undefined,
): string {
  const inDocument = `${countText(objects.ids.length, 'object', 'objects')} ${what}`
  return pageId === undefined
    ? inDocument
    : `${inDocument} (${objectsOnPage(objects, pageId).length} on this page)`
}

/**
 * A count whose tooltip says how many are on the page being read. That is read when the pointer
 * reaches the count, in time for the browser's tooltip, and followed only while it stays: page
 * crossings render no count.
 */
export function PageObjectsCount({
  pageStore,
  presentationId,
  value,
  objects,
  what,
}: {
  pageStore: PdfPageStore
  presentationId: string
  value: number
  objects: CategoryPanelObjects
  what: string
}) {
  const [hovered, setHovered] = useState(false)
  const pageId = usePdfCurrentPage(pageStore, hovered ? presentationId : null)
  return (
    <span onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      <Count value={value} title={objectsTitle(objects, what, hovered ? pageId : undefined)} />
    </span>
  )
}

/** Select objects on this page: mounted with its menu, it follows the page only while open. */
function SelectOnPageItem({
  pageStore,
  presentationId,
  objects,
  onSelect,
}: {
  pageStore: PdfPageStore
  presentationId: string
  objects: CategoryPanelObjects
  onSelect: (ids: readonly string[]) => void
}) {
  const ids = objectsOnPage(objects, usePdfCurrentPage(pageStore, presentationId))
  return (
    <RowMenuItem disabled={!ids.length} onSelect={() => onSelect(ids)}>
      <MousePointerClick />
      Select objects on this page
    </RowMenuItem>
  )
}

/**
 * Under `memo`, as the Conditions section. It follows the page in view only for This page, so
 * scrolling across pages renders no row otherwise; a count's tooltip follows it only under the
 * pointer.
 */
export const PdfCategoriesSection = memo(function CategoriesSection({
  document,
  sheets,
  cascades,
  pageStore,
  presentationId,
  filters,
  onFiltersChange,
  colorBy,
  onColorBy,
  patternBy,
  onPatternBy,
  sticky,
  onSticky,
  onSelectMarkups,
  onManage,
  onNewSet,
  onMessage,
  onHideIsolateCategory,
  visibility,
  locks,
  onLocatePage,
  onFlashObjects,
  onLocateEnd,
  locateStepRef,
}: PdfCategoriesSectionProps) {
  const [open, setOpen] = usePdfSidebarSectionOpen('categories')
  const { query, searching, search, closed: shownSets } = useTreeSearch()
  const { scope, show } = filters
  // Read again for each query (each committed document: counts follow every edit), through a scan
  // that keeps the last answer on screen while a cold one runs. A collapsed set shows no object, so
  // it is scanned when it opens; a filter by use reads every set.
  const scanSetIds = categorySetsOf(document)
    .map((set) => set.id)
    .filter((id) => show !== 'all' || shownSets.isOpen(id))
  const { answer, stale } = useCategoryPanelSets(sheets, document, open, scanSetIds)
  const locate = useMarkupLocate({
    sheets,
    pageStore,
    presentationId,
    onLocatePage,
    onFlashObjects,
    onLocateEnd,
    locateStepRef,
    inert: stale,
  })
  const sets = answer?.sets ?? null
  const setCount = categorySetsOf(document).length
  const pageId = usePdfCurrentPage(pageStore, open && scope === 'page' ? presentationId : null)
  // A set deleted since it was chosen filters nothing.
  const setChoice = sets?.find((entry) => entry.set.id === filters.setId)?.set ?? null
  const setId = setChoice?.id ?? null
  const shown = useNarrowedCategorySets(
    answer,
    document.documentId,
    query,
    { scope, setId, show },
    sticky,
    pageId,
  )
  const narrowed = searching || !!setId || show !== 'all'
  // The sticky value follows its renamed choice. A rename opened before the answer went stale waits
  // for it, with its name typed.
  const rename = useChoiceRename(
    document,
    cascades,
    (fieldId, from, to) => {
      if (sticky[fieldId] === from) onSticky(fieldId, to)
    },
    stale ? 'Categories are updating: try again in a moment.' : null,
  )
  const coloring = colorBy
    ? categorySetsOf(document).find((set) => set.id === colorBy)?.name
    : undefined
  const lengthFormat = document.records.calibrations[0]?.format ?? null
  /**
   * All that the rows of the sets and values do to the document, the selection and the view. They
   * read the answer on screen, so while it is stale these do nothing: the rows stay as they are, a
   * set still opens and closes, and the section's own header acts as ever. New row actions go here.
   */
  const act = inertWhile(stale, {
    onSticky,
    onManage,
    onColorBy,
    onPatternBy,
    onHideIsolateCategory,
    startRename: rename.start,
    setEye: visibility?.setEye,
    setLocked: locks?.setLocked,
    select: (ids: readonly string[], none: string) => {
      if (ids.length) onSelectMarkups(ids)
      else onMessage(none)
    },
  })
  const { select } = act

  /**
   * What `value` of `entry`'s set (null: (No value)) can do now (`categoryValueCommands`), and
   * Show all in the set while any value is hidden or dimmed, the way back for an isolated value,
   * which has no entry itself.
   */
  const hideIsolateItems = (entry: CategoryPanelSet, value: string | null) => {
    const hideIsolate = act.onHideIsolateCategory
    if (!hideIsolate || !entry.objects) return null
    const { id: setId, name: setName } = entry.set
    const values = [...entry.values.map((each) => each.name), null]
    const request = (command: 'hide' | 'isolate'): CategoryHideIsolateRequest => ({
      command,
      setId,
      setName,
      value,
      values,
    })
    const commands = categoryValueCommands(visibility?.modeOf(setId, value) ?? null)
    return (
      <>
        <RowMenuSeparator />
        {visibility && commands.includes('show') && (
          <RowMenuItem onSelect={() => act.setEye?.(setId, [value], 'shown')}>
            <Eye />
            Show category
          </RowMenuItem>
        )}
        {commands.includes('hide') && (
          <RowMenuItem onSelect={() => hideIsolate(request('hide'))}>
            <EyeOff />
            Hide category
          </RowMenuItem>
        )}
        {commands.includes('isolate') && (
          <RowMenuItem onSelect={() => hideIsolate(request('isolate'))}>
            <Eye />
            Isolate category
          </RowMenuItem>
        )}
        {visibility && values.some((each) => visibility.modeOf(setId, each)) && (
          <RowMenuItem onSelect={() => act.setEye?.(setId, values, 'shown')}>
            <Eye />
            {`Show all in ${setName}`}
          </RowMenuItem>
        )}
      </>
    )
  }

  const valueRows = ({ entry, values, noValue }: CategoryPanelShown): ValueRow[] => [
    ...values.map(
      (value): ValueRow => ({ kind: 'value', key: valueKey(entry.set.id, value.name), value }),
    ),
    ...(noValue ? [{ kind: 'none', key: `${entry.set.id}\n` } as const] : []),
  ]

  /**
   * The lock and eye of `values` of `entry`'s set (a value, (No value), or every one on the set's
   * row); empty places on a set of edges only, which hides and locks nothing.
   */
  const layerToggles = (
    entry: CategoryPanelSet,
    values: readonly (string | null)[],
    name: string,
  ) => {
    const setId = entry.set.id
    return (
      <GroupLayerToggles<string | null>
        items={values}
        name={name}
        empty={!entry.objects}
        visibility={
          visibility && {
            modeOf: (value) => visibility.modeOf(setId, value),
            setEye: (items, eye) => act.setEye?.(setId, items, eye),
          }
        }
        locks={
          locks && {
            isLocked: (value) => locks.isLocked(setId, value),
            setLocked: (items, locked) => act.setLocked?.(setId, items, locked),
          }
        }
      />
    )
  }
  /** The values listed of a set, (No value) as null. */
  const listedValues = ({ values, noValue }: CategoryPanelShown): (string | null)[] => [
    ...values.map((value) => value.name),
    ...(noValue ? [null] : []),
  ]

  const toggleSet = shownSets.toggle
  // The expand and collapse keys: the sets shown, in the set the list is showing.
  const expandScope = useExpandScope({
    nodes: () =>
      (shown ?? []).map((row) => ({
        id: row.entry.set.id,
        parentId: null,
        hasChildren: valueRows(row).length > 0,
        open: shownSets.isOpen(row.entry.set.id),
      })),
    apply: shownSets.apply,
  })

  const setRow = (row: CategoryPanelShown) => {
    const { entry } = row
    const { set } = entry
    const children = valueRows(row)
    return (
      <FieldSetRow
        set={set}
        icon={<SidebarIcon id="classification" />}
        kindLabel="Category set"
        manageLabel="Manage categories…"
        attributes={{
          row: 'data-category-set',
          colorBy: 'data-category-set-color-by',
          patternBy: 'data-category-set-pattern-by',
        }}
        paints={entry.objects}
        colored={colorBy === set.id}
        hatched={patternBy === set.id}
        onColorBy={act.onColorBy}
        onPatternBy={act.onPatternBy}
        onManage={act.onManage}
        listed={row.values.length}
        valueCount={entry.values.length}
        // A set that has just opened lists its rows when its scan answers.
        open={shownSets.isOpen(set.id) && !!answer?.scanned.has(set.id)}
        onToggleOpen={() => toggleSet(set.id)}
        toggles={layerToggles(entry, listedValues(row), set.name)}
      >
        {children.length > 0 && (
          <TreeRowList
            items={children}
            virtualize={COMPACT_ROWS_VIRTUALIZE}
            // A rename keeps its draft and focus, and a target its F3, scrolled away.
            keepRendered={(child) => !!rename.row(child.key, '') || locate.isOpen(child.key)}
            getKey={(row) => row.key}
            renderRow={(child) =>
              child.kind === 'value' ? valueRow(entry, child.value) : noValueRow(entry)
            }
          />
        )}
      </FieldSetRow>
    )
  }

  const valueRow = (entry: CategoryPanelSet, value: CategoryPanelValue) => {
    const { set } = entry
    const key = valueKey(set.id, value.name)
    const renaming = rename.row(key, `Rename ${value.name}`)
    const isSticky = sticky[set.id] !== undefined && sticky[set.id] === value.name
    const { ids } = value.objects
    const counted = scopedObjects(value.objects, scope, pageId).length
    const menu = (
      <>
        {entry.objects && (
          <>
            <SelectOnPageItem
              pageStore={pageStore}
              presentationId={presentationId}
              objects={value.objects}
              onSelect={(onPage) => select(onPage, 'No objects of this value on this page.')}
            />
            <RowMenuItem disabled={!ids.length} onSelect={() => select(ids, '')}>
              <MousePointerClick />
              Select objects in the document
            </RowMenuItem>
          </>
        )}
        {hideIsolateItems(entry, value.name)}
        <RowMenuSeparator />
        <RowMenuRename onSelect={() => act.startRename(key, value.name)} />
        <RowMenuItem onSelect={() => act.onManage(set.id)}>
          <Settings2 />
          Manage categories…
        </RowMenuItem>
      </>
    )
    // An edge length has no page: This page does not show the whole document's.
    const lengthText =
      scope === 'all' && value.edgeLengthMm !== null && value.edgeLengthMm > 0 && lengthFormat
        ? formatMeasureLength(value.edgeLengthMm, lengthFormat)
        : null
    const secondary: ReactNode = (
      <span className="flex items-center gap-1">
        {lengthText && (
          <span
            className="text-[10px] text-muted-foreground tabular-nums"
            title="Length of the edges tagged with this value"
          >
            {lengthText}
          </span>
        )}
        {entry.objects && (
          <PageObjectsCount
            pageStore={pageStore}
            presentationId={presentationId}
            value={counted}
            objects={value.objects}
            what="have it"
          />
        )}
      </span>
    )
    return (
      <FieldValueRow
        color={value.color}
        pattern={value.row.record?.fillPattern}
        label={value.name}
        renaming={renaming}
        onStartRename={() => act.startRename(key, value.name)}
        menu={menu}
        menuLabel={`Category actions ${value.name}`}
        hoverActions={locate.button(key, value.name, 'object', entry.objects ? ids : [])}
        ariaLabel={`Category ${value.name} of ${set.name}`}
        description={
          entry.objects
            ? isSticky
              ? 'New takeoff gets this value; click to clear'
              : 'Click to give new takeoff this value'
            : undefined
        }
        active={isSticky}
        rowProps={{
          'data-category-value': value.name,
          'data-category-set-id': set.id,
          'data-sticky': isSticky || undefined,
        }}
        secondary={secondary}
        onRowClick={
          entry.objects ? () => act.onSticky(set.id, isSticky ? null : value.name) : undefined
        }
        columns={
          <>
            {entry.objects ? (
              <ColumnToggle
                on={isSticky}
                label={
                  isSticky
                    ? `Clear ${value.name} for new takeoff`
                    : `Use ${value.name} for new takeoff`
                }
                tooltip={
                  isSticky
                    ? `New takeoff gets ${value.name}: click to clear`
                    : `Give new takeoff ${value.name}`
                }
                icon={<Pin />}
                data={{ 'data-category-sticky-toggle': isSticky ? '' : undefined }}
                onToggle={() => act.onSticky(set.id, isSticky ? null : value.name)}
              />
            ) : (
              <LayerToggleSlot />
            )}
            {layerToggles(entry, [value.name], value.name)}
          </>
        }
      />
    )
  }

  const noValueRow = (entry: CategoryPanelSet) => {
    const objects = entry.noValue ?? { ids: [], pages: [] }
    const { ids } = objects
    const counted = scopedObjects(objects, scope, pageId).length
    const unsorted = counted > 0
    const menu = (
      <>
        <SelectOnPageItem
          pageStore={pageStore}
          presentationId={presentationId}
          objects={objects}
          onSelect={(onPage) => select(onPage, 'No unsorted objects on this page.')}
        />
        <RowMenuItem disabled={!ids.length} onSelect={() => select(ids, '')}>
          <MousePointerClick />
          Select objects in the document
        </RowMenuItem>
        {hideIsolateItems(entry, null)}
        <RowMenuSeparator />
        <RowMenuItem onSelect={() => act.onManage(entry.set.id)}>
          <Settings2 />
          Manage categories…
        </RowMenuItem>
      </>
    )
    return (
      <RowContextMenu items={menu}>
        <TreeRow
          compact
          depth={1}
          icon={<Circle aria-hidden="true" />}
          label={NO_ZONE_LABEL}
          ariaLabel={`${NO_ZONE_LABEL} of ${entry.set.name}`}
          description="Takeoff objects without a value in this set; click to select those on this page"
          rowClassName={unsorted ? 'text-[var(--severity-warning-fg)]' : 'text-muted-foreground'}
          rowProps={{
            'data-category-no-value': entry.set.id,
            'data-unsorted': unsorted || undefined,
          }}
          secondary={
            <PageObjectsCount
              pageStore={pageStore}
              presentationId={presentationId}
              value={counted}
              objects={objects}
              what="without a value"
            />
          }
          onRowClick={() =>
            select(
              objectsOnPage(objects, pageStore.getPage(presentationId)),
              'No unsorted objects on this page.',
            )
          }
          endActions={
            <RowHoverActions>
              {locate.button(`${entry.set.id}\n`, NO_ZONE_LABEL, 'object', ids)}
              <RowMenu label={`Actions ${NO_ZONE_LABEL} of ${entry.set.name}`}>{menu}</RowMenu>
            </RowHoverActions>
          }
          trailing={
            <LayerToggleColumns>
              <LayerToggleSlot />
              {layerToggles(entry, [null], `${NO_ZONE_LABEL} of ${entry.set.name}`)}
            </LayerToggleColumns>
          }
        />
      </RowContextMenu>
    )
  }

  const firstSetId = categorySetsOf(document)[0]?.id ?? null
  const filtersNote = categoryFiltersNote({ scope, setName: setChoice?.name, show })
  const shownCount = shown?.length ?? setCount
  return (
    <div aria-label={CATEGORIES_LABEL} data-pdf-categories-section="">
      <SectionRow
        sectionId="categories"
        label={CATEGORIES_LABEL}
        icon={<SidebarIcon id="classification" />}
        open={open}
        onToggle={() => setOpen(!open)}
        secondary={
          coloring && !narrowed ? (
            <span
              className="truncate text-[10px] text-muted-foreground"
              title={`The page is colored by ${coloring}`}
              data-pdf-categories-color-by={colorBy}
            >
              {coloring}
            </span>
          ) : (
            <Count
              value={narrowed ? shownCount : setCount}
              title={
                narrowed
                  ? `${shownCount} of ${countText(setCount, 'category set', 'category sets')}`
                  : countText(setCount, 'category set', 'category sets')
              }
            />
          )
        }
        description="Category sets and their values. Click a value to give it to new takeoff; a set's menu colors the page by it."
        nested
        actions={
          onNewSet && (
            <IconButton
              variant="ghost"
              size="icon-xs"
              label="New category set"
              data-testid="pdf-categories-add"
              onClick={onNewSet}
            >
              <Plus />
            </IconButton>
          )
        }
        toolbar={
          setCount > 0 && (
            <>
              <SectionToolbar>
                <TreeSearchField label="Search categories" query={query} onSearch={search} />
                <CategoryFiltersButton
                  filters={{ scope, setId, show }}
                  sets={sets?.map((entry) => entry.set) ?? []}
                  onChange={onFiltersChange}
                />
              </SectionToolbar>
              {/* Counts of one page are never read as the whole PDF's (as Takeoff's line). */}
              <FiltersNote note={filtersNote} data={{ 'data-category-filters-note': '' }} />
            </>
          )
        }
        menu={
          <>
            <DropdownMenuItem disabled={!colorBy} onSelect={() => onColorBy(null)}>
              <Palette />
              Color by condition
            </DropdownMenuItem>
            {onPatternBy && (
              <DropdownMenuItem disabled={!patternBy} onSelect={() => onPatternBy(null)}>
                <Hash />
                Pattern by condition
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              disabled={!Object.keys(sticky).length}
              onSelect={() => {
                for (const setId of Object.keys(sticky)) onSticky(setId, null)
              }}
            >
              <Tags />
              Clear sticky values
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onManage(colorBy ?? firstSetId ?? '')}>
              <Settings2 />
              Manage categories…
            </DropdownMenuItem>
          </>
        }
      >
        {!sets?.length ? (
          // One row's height, indented a level past the section's tree line.
          <div style={{ paddingLeft: `${TREE_ROW_INDENT_PX}px`, paddingBottom: '4px' }}>
            <EmptySection orientation="horizontal" title="No category sets" />
          </div>
        ) : shown?.length ? (
          <div className="contents" {...expandScope}>
            {/*
             * Per document: a set of the same id in the next one would otherwise play its closing
             *                 on the last document's rows, and those rows still act.
             */}
            <TreeRowList
              key={document.documentId}
              items={shown}
              getKey={(row) => row.entry.set.id}
              renderRow={setRow}
            />
          </div>
        ) : shown ? (
          <p className="panel-empty" {...expandScope}>
            No categories match
          </p>
        ) : null}
      </SectionRow>
    </div>
  )
})
