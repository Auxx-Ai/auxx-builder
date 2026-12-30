/**
 * The Checklist section of the PDF sidebar (the Checklist row): the takeoff guide's checklist items
 * and assumptions with their status, beside the Takeoff section. A `SectionRow` with the open
 * count, one `IconButton` (Open the guide, when the Guide tile is lent) and the ⋯ menu;
 * `PressedButtons` Open / All on one line with the search; rows are `TreeRow compact`, the status a
 * Lucide icon in severity colours, an allowance's result as secondary text in tabular figures. A
 * click selects the item: its properties are in the Inspector (the status is never edited here).
 * `CK` opens or closes the section.
 */
import { BookOpen, Link2, MousePointerClick, RefreshCw, Tags } from 'lucide-react'
import { SidebarIcon } from '../../ui/icons/sidebar-icon'
import { type ReactNode, useMemo, useState } from 'react'
import { type ChecklistStatus, CHECKLIST_STATUS_LABELS } from '../../guides'
import { DropdownMenuItem } from '../../ui/components/dropdown-menu'
import { IconButton } from '../../ui/components/icon-button'
import { PressedButtons } from '../../ui/components/pressed-buttons'
import { SectionToolbar, SectionToolbarSearch } from '../../ui/components/section-toolbar'
import { TreeRow } from '../../ui/components/tree-row'
import { TreeRowList } from '../../ui/components/tree-row-list'
import { RowContextMenu, RowMenu, RowMenuItem } from '../../ui/row-menu'
import { Count, countText } from '../panel/count'
import { SectionRow } from '../panel/section-row'
import { usePdfSidebarSectionOpen } from '../panel/sidebar-sections'
import { sameAllowance } from './allowance'
import type { ChecklistRow } from './checklist'
import type { PdfChecklistModel } from './use-checklist'

/** A status as its colour icon (INVENTORY.md batch 16, the five `check-*` icons). */
export function ChecklistStatusIcon({ status }: { status: ChecklistStatus }): ReactNode {
  return <SidebarIcon id={`check-${status}`} />
}

type Shown = 'open' | 'all'
const SHOWN = [
  { value: 'open' as const, label: 'Open' },
  { value: 'all' as const, label: 'All' },
]

/** A number as the takeoff shows it: up to two decimals, grouped. */
export const formatQuantity = (value: number): string =>
  value.toLocaleString(undefined, { maximumFractionDigits: 2 })

/** The row's secondary text: an allowance's result, else the status. */
function secondaryOf(row: ChecklistRow): string {
  const allowance = row.item.status === 'assumed' ? row.item.allowance : undefined
  if (allowance)
    return `${formatQuantity(allowance.quantity)}${allowance.unit ? ` ${allowance.unit}` : ''}`
  return CHECKLIST_STATUS_LABELS[row.item.status]
}

export function ChecklistSection({
  checklist,
  selectedMarkupIds,
  onSelectMarkups,
  onOpenGuide,
}: {
  checklist: PdfChecklistModel
  /** The markups selected on the open PDF: a row links them (Found). */
  selectedMarkupIds: readonly string[]
  onSelectMarkups(ids: string[]): void
  /** Opens the Guide tile; absent: no button. */
  onOpenGuide?: () => void
}) {
  const [open, setOpen] = usePdfSidebarSectionOpen('checklist')
  const [shown, setShown] = useState<Shown>('open')
  const [query, setQuery] = useState('')
  const { view, selectedId } = checklist
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return view.rows.filter(
      (row) =>
        (shown === 'all' || row.item.status === 'open' || row.item.id === selectedId) &&
        (!q || row.title.toLowerCase().includes(q) || row.guideName.toLowerCase().includes(q)),
    )
  }, [view.rows, shown, query, selectedId])
  const changed = view.rows.filter((row) => {
    if (row.item.status !== 'assumed' || !row.entry?.allowance) return false
    const live = checklist.evaluate(row)
    return !!live && live.quantity !== undefined && !sameAllowance(row.item.allowance, live)
  })
  const pdf = checklist.owner.pdf
  const linkable = selectedMarkupIds.filter((id) =>
    pdf.records.markups.some((markup) => markup.id === id),
  )
  const rowMenu = (row: ChecklistRow) => {
    const linked = (row.item.markups ?? []).filter((ref) => checklist.onView(ref))
    return (
      <>
        <RowMenuItem
          disabled={!linkable.length}
          title={linkable.length ? undefined : 'Select markups on the page first.'}
          onSelect={() =>
            void checklist.resolve({
              itemId: row.item.id,
              status: row.item.status === 'open' ? 'found' : row.item.status,
              markups: [...(row.item.markups ?? []), ...checklist.markupRefs(linkable)],
            })
          }
        >
          <Link2 />
          {linkable.length
            ? `Link ${countText(linkable.length, 'selected markup', 'selected markups')}`
            : 'Link selected markups'}
        </RowMenuItem>
        <RowMenuItem
          disabled={!linked.length}
          onSelect={() => onSelectMarkups(linked.map((ref) => ref.markupId))}
        >
          <MousePointerClick />
          Select linked markups
        </RowMenuItem>
      </>
    )
  }
  // What the guides declare and this PDF lacks; also added with every checklist write.
  const missingSets = checklist.missingCategorySets
  const missingSetsText = missingSets
    .map((set) => `${set.name}: ${set.values.join(', ') || '(no values)'}`)
    .join('\n')
  const where = checklist.setName ? `the project “${checklist.setName}”` : 'this PDF'
  return (
    <div className="pdf-checklist" aria-label="Checklist">
      <SectionRow
        sectionId="checklist"
        label="Checklist"
        icon={<SidebarIcon id="checklist" />}
        open={open}
        onToggle={() => setOpen(!open)}
        secondary={
          checklist.ownerProblem ? undefined : (
            <Count
              value={view.summary.open}
              title={`${countText(view.summary.open, 'open item', 'open items')} of ${view.summary.total}`}
            />
          )
        }
        description={`The takeoff guide’s items to find, assume, exclude or ask about, saved on ${where}.`}
        nested
        actions={
          onOpenGuide ? (
            <IconButton variant="ghost" size="icon-xs" label="Open the guide" onClick={onOpenGuide}>
              <BookOpen />
            </IconButton>
          ) : undefined
        }
        menu={
          <>
            <DropdownMenuItem
              disabled={!changed.length}
              onSelect={() => {
                void (async () => {
                  for (const row of changed) await checklist.reevaluate(row)
                })()
              }}
            >
              <RefreshCw />
              {changed.length
                ? `Re-evaluate ${countText(changed.length, 'changed allowance', 'changed allowances')}`
                : 'Allowances are up to date'}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!missingSets.length}
              title={missingSets.length ? missingSetsText : undefined}
              onSelect={() => checklist.addCategorySets()}
            >
              <Tags />
              {missingSets.length
                ? `Add the guide’s category sets (${missingSets.length})`
                : 'The guide’s category sets are added'}
            </DropdownMenuItem>
          </>
        }
        toolbar={
          <SectionToolbar>
            <SectionToolbarSearch
              aria-label="Search the checklist"
              placeholder="Search…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <PressedButtons
              label="Show"
              options={SHOWN}
              value={shown}
              onValueChange={(value) => setShown(value as Shown)}
              className="gap-0"
            />
          </SectionToolbar>
        }
      >
        <div className="flex flex-col gap-1 py-1" data-checklist-section="">
          {checklist.ownerProblem ? (
            // R8: the agent's owner rule names no one project; no checklist is shown or written.
            <p className="panel-empty" data-checklist-owner-problem="">
              {checklist.ownerProblem}
            </p>
          ) : rows.length === 0 ? (
            <p className="panel-empty">
              {view.rows.length === 0
                ? 'No checklist items apply at this phase.'
                : shown === 'open' && !query
                  ? 'Every item is resolved.'
                  : 'No matching items'}
            </p>
          ) : (
            <TreeRowList
              items={rows}
              getKey={(row) => row.item.id}
              renderRow={(row) => {
                const active = row.item.id === selectedId
                const stale = changed.includes(row)
                const menu = rowMenu(row)
                return (
                  <RowContextMenu items={menu}>
                    <TreeRow
                      compact
                      depth={1}
                      rowProps={{
                        'data-checklist-item': row.item.id,
                        'data-checklist-status': row.item.status,
                      }}
                      icon={<ChecklistStatusIcon status={row.item.status} />}
                      label={row.title}
                      secondary={
                        <span className="tabular-nums" data-checklist-secondary="">
                          {secondaryOf(row)}
                          {stale ? ' (changed)' : ''}
                        </span>
                      }
                      ariaLabel={`${row.kindLabel} ${row.title}, ${CHECKLIST_STATUS_LABELS[row.item.status]}`}
                      description={`${row.guideName} · ${row.kindLabel}${row.entry ? `: ${row.entry.summary}` : ''}`}
                      active={active}
                      rowClassName={active ? 'bg-info/20 text-foreground' : undefined}
                      onClick={() => {
                        // The item takes the Inspector: the markup selection is let go.
                        if (!active) onSelectMarkups([])
                        checklist.select(active ? null : row.item.id)
                      }}
                      trailing={
                        <RowMenu label={`Checklist item actions ${row.title}`}>{menu}</RowMenu>
                      }
                    />
                  </RowContextMenu>
                )
              }}
            />
          )}
        </div>
      </SectionRow>
    </div>
  )
}
