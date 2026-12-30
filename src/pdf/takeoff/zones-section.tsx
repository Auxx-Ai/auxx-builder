/**
 * The Zones section of the PDF sidebar: every field a zone can set with its values, each value with
 * the zones giving it, and Named zones, on the rows Categories uses (`field-tree-rows.tsx`, ZS5).
 *
 * - **a field**: a click opens and closes it; Color by and Pattern by are the tab's, shared with
 *   Categories (ZS2); Manage fields… opens the Fields dialog;
 * - **a value**: a click only opens it (ZS4). A target goes through its zones; a + starts Draw zone
 *   on it (ZS14); its menu has Select zones, Rename and Manage fields…;
 * - **a zone**: leads with its sheet (ZS7); a click selects it and goes there (ZS9), its menu has Go
 *   to zone and Isolate zone. A zone giving two fields is under both, and selected highlights both.
 *
 * The search narrows by field, value, sheet number and title, opening rows on its own; nothing is
 * saved here. `visibility` and `locks` are the eye and lock columns of every row; absent: no column.
 * The toolbar holds the search and the filter, This sheet / All sheets (ZS13): the tab's, unsaved,
 * as Categories' This page / All pages. Show only these sheets is a value's menu item (ZS12).
 */
import {
  Crosshair,
  ListFilter,
  Eye,
  MousePointerClick,
  Palette,
  Plus,
  Settings2,
  Hash,
} from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { memo, type ReactNode, type RefObject, useMemo } from 'react'
import { DropdownMenuItem } from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { LayerToggleColumns, LayerToggleSlot } from '../../ui/components/layer-toggles'
import { EmptySection } from '../../ui/components/section'
import { SectionToolbar } from '../../ui/components/section-toolbar'
import { RowHoverActions, TREE_ROW_INDENT_PX, TreeRow } from '../../ui/components/tree-row'
import { COMPACT_ROWS_VIRTUALIZE, TreeRowList } from '../../ui/components/tree-row-list'
import { useExpandScope, useExpandState } from '../../ui/lib/expand/scope'
import { type RowFlags, useRowFlag, useRowFlags } from '../../ui/lib/row-flags'
import {
  RowContextMenu,
  RowMenu,
  RowMenuItem,
  RowMenuRename,
  RowMenuSeparator,
} from '../../ui/row-menu'
import type { PdfBox } from '../../integrations/pdf'
import type { PdfDocument } from '../model/document'
import { Count, countText } from '../panel/count'
import { SectionRow } from '../panel/section-row'
import { usePdfSidebarSectionOpen } from '../panel/sidebar-sections'
import { coverageText } from '../store/coverage-text'
import type { SheetQuery, SheetStoreCascades } from '../store/types'
import { type PdfPageStore, usePdfCurrentPage } from '../workspace/page-store'
import { categorySetsOf } from './categories'
import { FiltersNote, PageScopeFiltersButton, SHEET_SCOPES } from './category-filters'
import type { TakeoffPageScope } from './conditions-filters'
import type { LocateStep } from './condition-locate'
import type { ConditionPlace } from './condition-places'
import {
  choiceRenameKey,
  type FieldPaintRefusal,
  FieldSetRow,
  FieldValueRow,
  GroupLayerToggles,
  type GroupLocks,
  type GroupVisibility,
  TreeSearchField,
  useChoiceRename,
  useMarkupLocate,
  useTreeSearch,
} from './field-tree-rows'
import {
  fieldZonesOf,
  NAMED_ZONES_LABEL,
  narrowedZonePanel,
  scopedZonePanel,
  zoneIdsOf,
  zonePanel,
  type ZonePanelField,
  type ZonePanelValue,
  type ZonePanelZone,
} from './zone-panel'

export const ZONES_SECTION_LABEL = 'Zones'

const NOT_DRAWABLE: FieldPaintRefusal = {
  color: 'A field zones cannot set does not color the page',
  pattern: 'A field zones cannot set does not hatch the page',
  note: 'Zones can no longer set this field',
}

/** The Named zones row's id in the open state (a field's id cannot hold a line break). */
const NAMED_ROW = '\nnamed'

export interface PdfZonesSectionProps {
  /** The view: the fields and their values. */
  document: PdfDocument
  /** Every page's zones (the store's query). */
  sheets: SheetQuery
  /** The store's cascades (a value's rename reaches every page). */
  cascades: SheetStoreCascades
  /** Where the tab's page is read: a + draws there and the target's popover starts there. */
  pageStore: PdfPageStore
  /** The tab whose page it is. */
  presentationId: string
  /** The active tab's selection: a selected zone's rows are marked. */
  selectedIds: readonly string[]
  /** What the rows and counts read: the page being read, or every one. The tab's, unsaved (ZS13). */
  scope: TakeoffPageScope
  onScopeChange: (scope: TakeoffPageScope) => void
  /** The field that colors the active tab; undefined: by condition. Shared with Categories. */
  colorBy: string | undefined
  onColorBy: (setId: string | null) => void
  /** The field that hatches the active tab; undefined: own patterns. Shared with Categories. */
  patternBy?: string | undefined
  onPatternBy?: (setId: string | null) => void
  /** The sticky values of the document: a renamed choice's follows it. */
  sticky: Readonly<Record<string, string>>
  onSticky: (setId: string, name: string | null) => void
  /** A zone's row clicked, or Go to zone (ZS9). */
  onGoToZone: (zoneId: string) => void
  /** Select zones on a value: on any sheet. */
  onSelectZones: (zones: readonly ZonePanelZone[]) => void
  /** Show only these sheets on a value (ZS12): a snapshot of the sheets of its zones. */
  onShowOnlySheets: (value: { name: string; zones: readonly ZonePanelZone[] }) => void
  onIsolateZone: (zoneId: string) => void
  /** Opens the Fields dialog on a field. */
  onManage: (setId: string) => void
  /** Starts Draw zone, on `value` of a field when given (ZS14), as of the page being read. */
  onDrawZone: (value: { fieldId: string; name: string; pageId: string | null } | null) => void
  /** Why Draw zone cannot start now; null: it can. */
  drawReason: string | null
  /** The eye of a zone by id in the tab's hidden set; absent: no eyes. */
  visibility?: GroupVisibility<string>
  /** The lock of a zone by id in the tab's locks; absent: no locks. */
  locks?: GroupLocks<string>
  /** Goes to a page, or to `box` of it. Absent: no target. */
  onLocatePage?: (place: ConditionPlace, box?: PdfBox) => void
  onFlashObjects?: (pageId: string, boxes: readonly PdfBox[]) => void
  onLocateEnd?: () => void
  /** The sidebar's one open target (shared with Takeoff's and Categories'). */
  locateStepRef?: RefObject<LocateStep | null>
}

const valueKey = (fieldId: string, name: string) => choiceRenameKey(fieldId, name)

/**
 * A zone's row. Everything it shows is in its props or its own subscription to the selection, so a
 * selection renders the rows it changes.
 */
const ZoneRow = memo(function ZoneRow({
  fieldId,
  zone,
  depth,
  label,
  selected,
  visibility,
  locks,
  onGoToZone,
  onIsolateZone,
}: {
  fieldId: string
  zone: ZonePanelZone
  depth: number
  label: string
  selected: RowFlags
  visibility: GroupVisibility<string> | undefined
  locks: GroupLocks<string> | undefined
  onGoToZone: (zoneId: string) => void
  onIsolateZone: (zoneId: string) => void
}) {
  const isSelected = useRowFlag(selected, zone.id)
  const menu = (
    <>
      <RowMenuItem onSelect={() => onGoToZone(zone.id)}>
        <Crosshair />
        Go to zone
      </RowMenuItem>
      <RowMenuItem onSelect={() => onIsolateZone(zone.id)}>
        <Eye />
        Isolate zone
      </RowMenuItem>
    </>
  )
  const secondary =
    depth === 1 ? zone.sheetText : zone.others.length ? zone.others.join(' · ') : undefined
  return (
    <RowContextMenu items={menu}>
      <TreeRow
        compact
        depth={depth}
        label={label}
        ariaLabel={`Zone ${label}`}
        active={isSelected}
        rowProps={{
          'data-zone-row': zone.id,
          'data-zone-field-id': fieldId,
          'data-selected': isSelected || undefined,
        }}
        secondary={
          secondary && (
            <span className="truncate text-[10px] text-muted-foreground" title={secondary}>
              {secondary}
            </span>
          )
        }
        onRowClick={() => onGoToZone(zone.id)}
        endActions={
          <RowHoverActions>
            <RowMenu label={`Zone actions ${label}`}>{menu}</RowMenu>
          </RowHoverActions>
        }
        trailing={
          <LayerToggleColumns>
            <LayerToggleSlot />
            <GroupLayerToggles<string>
              items={[zone.id]}
              name={label}
              visibility={visibility}
              locks={locks}
            />
          </LayerToggleColumns>
        }
      />
    </RowContextMenu>
  )
})

/** The app's section; the selection goes on to the rows it changes, past the section's `memo`. */
export function PdfZonesSection({ selectedIds, ...props }: PdfZonesSectionProps) {
  const selected = useRowFlags(useMemo(() => new Set(selectedIds), [selectedIds]))
  return <ZonesSection {...props} selected={selected} />
}

/**
 * Under `memo`, as Categories: it follows the page in view only for This sheet, so scrolling across
 * pages renders no row otherwise; a click reads the page when it happens.
 */
const ZonesSection = memo(function ZonesSection({
  document,
  sheets,
  cascades,
  pageStore,
  presentationId,
  selected,
  scope,
  onScopeChange,
  colorBy,
  onColorBy,
  patternBy,
  onPatternBy,
  sticky,
  onSticky,
  onGoToZone,
  onSelectZones,
  onShowOnlySheets,
  onIsolateZone,
  onManage,
  onDrawZone,
  drawReason,
  visibility,
  locks,
  onLocatePage,
  onFlashObjects,
  onLocateEnd,
  locateStepRef,
}: Omit<PdfZonesSectionProps, 'selectedIds'> & { selected: RowFlags }) {
  const [open, setOpen] = usePdfSidebarSectionOpen('zones')
  const locate = useMarkupLocate({
    sheets,
    pageStore,
    presentationId,
    onLocatePage,
    onFlashObjects,
    onLocateEnd,
    locateStepRef,
  })
  const { query, searching, search, closed: closedRows } = useTreeSearch()
  // Fields and Named zones start open and values closed; during a search all start open, in the
  // search's own state.
  const openValues = useExpandState('open')
  const valueRows = searching ? closedRows : openValues
  const panel = useMemo(() => (open ? zonePanel(sheets, document) : null), [open, sheets, document])
  const pageId = usePdfCurrentPage(pageStore, open && scope === 'page' ? presentationId : null)
  const scoped = useMemo(
    () => (panel && scope === 'page' ? scopedZonePanel(panel, pageId) : panel),
    [panel, scope, pageId],
  )
  const shown = useMemo(() => scoped && narrowedZonePanel(scoped, { query }), [scoped, query])
  // A project speaks of sheets, a plain PDF of pages.
  const inSheets = !!sheets.scope
  const rename = useChoiceRename(document, cascades, (fieldId, from, to) => {
    if (sticky[fieldId] === from) onSticky(fieldId, to)
  })
  const partial = coverageText(sheets.coverage)
  const coloring = colorBy
    ? categorySetsOf(document).find((set) => set.id === colorBy)?.name
    : undefined

  /** The lock and eye of `ids`; empty places on a row with no zones. */
  const layerToggles = (ids: readonly string[], name: string) => (
    <GroupLayerToggles<string>
      items={ids}
      name={name}
      empty={!ids.length}
      visibility={visibility}
      locks={locks}
    />
  )

  const expandScope = useExpandScope({
    nodes: () =>
      (shown?.fields ?? [])
        .flatMap((entry) => [
          {
            id: entry.field.id,
            parentId: null,
            hasChildren: entry.values.length > 0,
            open: closedRows.isOpen(entry.field.id),
          },
          ...entry.values.map((value) => ({
            id: valueKey(entry.field.id, value.name),
            parentId: entry.field.id,
            hasChildren: value.zones.length > 0,
            open: valueRows.isOpen(valueKey(entry.field.id, value.name)),
          })),
        ])
        .concat(
          shown?.named.length
            ? [
                {
                  id: NAMED_ROW,
                  parentId: null,
                  hasChildren: true,
                  open: closedRows.isOpen(NAMED_ROW),
                },
              ]
            : [],
        ),
    apply: (change) => {
      closedRows.apply(change)
      if (!searching) openValues.apply(change)
    },
  })

  const zoneRow = (fieldId: string, zone: ZonePanelZone, depth: number, label: string) => (
    <ZoneRow
      fieldId={fieldId}
      zone={zone}
      depth={depth}
      label={label}
      selected={selected}
      visibility={visibility}
      locks={locks}
      onGoToZone={onGoToZone}
      onIsolateZone={onIsolateZone}
    />
  )

  const valueRow = (entry: ZonePanelField, value: ZonePanelValue) => {
    const { field } = entry
    const key = valueKey(field.id, value.name)
    const renaming = rename.row(key, `Rename ${value.name}`)
    const ids = zoneIdsOf(value.zones)
    const isOpen = valueRows.isOpen(key)
    const menu: ReactNode = (
      <>
        <RowMenuItem disabled={!ids.length} onSelect={() => onSelectZones(value.zones)}>
          <MousePointerClick />
          Select zones
        </RowMenuItem>
        <RowMenuItem
          disabled={!ids.length}
          data-zone-value-show-only=""
          onSelect={() => onShowOnlySheets(value)}
        >
          <ListFilter />
          {inSheets ? 'Show only these sheets' : 'Show only these pages'}
        </RowMenuItem>
        <RowMenuSeparator />
        <RowMenuRename onSelect={() => rename.start(key, value.name)} />
        <RowMenuItem onSelect={() => onManage(field.id)}>
          <Settings2 />
          Manage fields…
        </RowMenuItem>
      </>
    )
    return (
      <FieldValueRow
        color={value.color}
        pattern={value.pattern}
        label={value.name}
        renaming={renaming}
        onStartRename={() => rename.start(key, value.name)}
        menu={menu}
        menuLabel={`Value actions ${value.name}`}
        hoverActions={
          <>
            {locate.button(key, value.name, 'zone', ids)}
            {entry.drawable && (
              <IconButton
                size="icon-xs"
                label={`Draw zone ${value.name}`}
                disabledReason={drawReason ?? undefined}
                data-zone-value-draw=""
                onClick={(event) => {
                  event.stopPropagation()
                  onDrawZone({
                    fieldId: field.id,
                    name: value.name,
                    pageId: pageStore.getPage(presentationId),
                  })
                }}
              >
                <Plus />
              </IconButton>
            )}
          </>
        }
        ariaLabel={`Value ${value.name} of ${field.name}`}
        rowProps={{ 'data-zone-value': value.name, 'data-zone-field-id': field.id }}
        secondary={
          <Count value={value.sheetCount} title={countText(value.sheetCount, 'sheet', 'sheets')} />
        }
        onRowClick={() => valueRows.toggle(key)}
        expandable={ids.length > 0}
        expandId={ids.length > 0 ? key : undefined}
        isOpen={isOpen}
        onToggleOpen={() => valueRows.toggle(key)}
        columns={
          <>
            <LayerToggleSlot />
            {layerToggles(ids, value.name)}
          </>
        }
      >
        {isOpen && value.zones.length > 0 && (
          <TreeRowList
            items={value.zones}
            virtualize={COMPACT_ROWS_VIRTUALIZE}
            getKey={(zone) => `${key}\n${zone.id}`}
            renderRow={(zone) => zoneRow(field.id, zone, 2, zone.sheetText)}
          />
        )}
      </FieldValueRow>
    )
  }

  const fieldRow = (entry: ZonePanelField) => {
    const { field } = entry
    return (
      <FieldSetRow
        set={field}
        icon={<SidebarIcon id="condition-fields" />}
        kindLabel="Field"
        manageLabel="Manage fields…"
        attributes={{
          row: 'data-zone-field',
          colorBy: 'data-zone-field-color-by',
          patternBy: 'data-zone-field-pattern-by',
        }}
        paints={entry.drawable}
        paintRefusal={NOT_DRAWABLE}
        colored={colorBy === field.id}
        hatched={patternBy === field.id}
        onColorBy={onColorBy}
        onPatternBy={onPatternBy}
        onManage={onManage}
        listed={entry.values.length}
        valueCount={entry.valueCount}
        open={closedRows.isOpen(field.id)}
        onToggleOpen={() => closedRows.toggle(field.id)}
        toggles={layerToggles(zoneIdsOf(fieldZonesOf(entry)), field.name)}
      >
        {entry.values.length > 0 && (
          <TreeRowList
            items={entry.values}
            getKey={(value) => value.name}
            renderRow={(value) => valueRow(entry, value)}
          />
        )}
      </FieldSetRow>
    )
  }

  const namedRow = (named: ZonePanelZone[]) => {
    const isOpen = closedRows.isOpen(NAMED_ROW)
    return (
      <TreeRow
        compact
        icon={<SidebarIcon id="zones" />}
        label={NAMED_ZONES_LABEL}
        ariaLabel={NAMED_ZONES_LABEL}
        secondary={<Count value={named.length} title={countText(named.length, 'zone', 'zones')} />}
        secondaryPlacement="title"
        rowProps={{ 'data-zones-named': '' }}
        expandable
        expandId={NAMED_ROW}
        isOpen={isOpen}
        onToggleOpen={() => closedRows.toggle(NAMED_ROW)}
        onClick={() => closedRows.toggle(NAMED_ROW)}
        trailing={
          <LayerToggleColumns>
            <LayerToggleSlot />
            {layerToggles(zoneIdsOf(named), NAMED_ZONES_LABEL)}
          </LayerToggleColumns>
        }
      >
        <TreeRowList
          items={named}
          virtualize={COMPACT_ROWS_VIRTUALIZE}
          getKey={(zone) => zone.id}
          renderRow={(zone) => zoneRow('', zone, 1, zone.name)}
        />
      </TreeRow>
    )
  }

  const zoneCount = scoped?.zoneCount ?? 0
  const firstFieldId = panel?.fields[0]?.field.id ?? ''
  const nothing = !!panel && !panel.fields.length && !panel.named.length
  const rows = [
    ...(shown?.fields ?? []).map((entry) => ({ key: entry.field.id, entry })),
    ...(shown?.named.length ? [{ key: NAMED_ROW, entry: null }] : []),
  ]
  return (
    <div aria-label={ZONES_SECTION_LABEL} data-pdf-zones-section="">
      <SectionRow
        sectionId="zones"
        label={ZONES_SECTION_LABEL}
        icon={<SidebarIcon id="zones" />}
        open={open}
        onToggle={() => setOpen(!open)}
        secondary={
          coloring && !searching ? (
            <span
              className="truncate text-[10px] text-muted-foreground"
              title={`The page is colored by ${coloring}`}
              data-pdf-zones-color-by={colorBy}
            >
              {coloring}
            </span>
          ) : panel ? (
            <Count value={zoneCount} title={partial ?? countText(zoneCount, 'zone', 'zones')} />
          ) : undefined
        }
        description="The zones of the document by field and value. Click a zone to go to it."
        nested
        actions={
          <IconButton
            variant="ghost"
            size="icon-xs"
            label="Draw zone"
            disabledReason={drawReason ?? undefined}
            data-testid="pdf-zones-add"
            onClick={() => onDrawZone(null)}
          >
            <Plus />
          </IconButton>
        }
        toolbar={
          !nothing && (
            <>
              <SectionToolbar>
                <TreeSearchField label="Search zones" query={query} onSearch={search} />
                <PageScopeFiltersButton
                  scope={scope}
                  onChange={onScopeChange}
                  {...(inSheets ? { title: 'Sheets', options: SHEET_SCOPES } : {})}
                  triggerData={{ 'data-zones-filter': true }}
                />
              </SectionToolbar>
              {/* Counts of one sheet are never read as the whole project's (as Categories'). */}
              <FiltersNote
                note={scope === 'page' ? (inSheets ? 'This sheet' : 'This page') : ''}
                data={{ 'data-zones-filters-note': '' }}
              />
              {/* A count of the covered sheets is never read as the project's (L13). */}
              <FiltersNote note={partial ?? ''} data={{ 'data-zones-partial': '' }} />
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
            <DropdownMenuItem onSelect={() => onManage(colorBy ?? firstFieldId)}>
              <Settings2 />
              Manage fields…
            </DropdownMenuItem>
          </>
        }
      >
        {nothing ? (
          // One row's height, indented a level past the section's tree line.
          <div style={{ paddingLeft: `${TREE_ROW_INDENT_PX}px`, paddingBottom: '4px' }}>
            <EmptySection
              orientation="horizontal"
              title="No zones"
              description="Draw zone splits takeoff by region (ZN)"
            />
          </div>
        ) : rows.length ? (
          <div className="contents" {...expandScope}>
            <TreeRowList
              items={rows}
              getKey={(row) => row.key}
              renderRow={(row) => (row.entry ? fieldRow(row.entry) : namedRow(shown?.named ?? []))}
            />
          </div>
        ) : (
          <p className="panel-empty" {...expandScope}>
            No zones match
          </p>
        )}
      </SectionRow>
    </div>
  )
})
