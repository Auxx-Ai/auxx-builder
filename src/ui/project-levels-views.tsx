/**
 * The rows under a level in Project › Levels and grids: a view's sheet, title, Level, aspect, level
 * list (PLV8, a typical plan's range corrected for this view), coverage and doubt with Go to, on
 * the table's own columns, and the last row, "At no level", as the Drawing index lists those views.
 * Rendered only while their level is open.
 */
import { useRef, useState } from 'react'
import type { SetDiscipline } from '../persistence/set-disciplines'
import { Badge } from './components/badge'
import { Button } from './components/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import {
  DATA_TABLE_CELL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
  DataTableRowChevron,
  DataTableRowLabel,
} from './data-table'
import { SelectCell } from './data-table-cells'
import { LEVEL_STATUS_NAMES } from './level-review-names'
import type { LevelReviewChoice, LevelReviewView } from './level-review-port'
import { LevelCheckText, LevelGripSpace } from './project-levels-row'

/** What a view's row can do, through the page's draft. */
export interface LevelViewActions {
  levels: readonly LevelReviewChoice[]
  aspects: readonly LevelReviewChoice[]
  coverages: readonly LevelReviewChoice[]
  place: (view: LevelReviewView, levelId: string | null) => void
  /** A view's whole level list set by hand. */
  setLevels: (view: LevelReviewView, levelIds: readonly string[]) => void
  setAspect: (view: LevelReviewView, aspect: string | null) => void
  setCoverage: (view: LevelReviewView, coverage: string | null) => void
  goTo: (view: LevelReviewView) => void
}

/** A tag's choices, with a value the list no longer has as written (`aspectName`'s rule). */
function TagOptions({
  value,
  choices,
}: {
  value: string | null
  choices: readonly LevelReviewChoice[]
}) {
  return (
    <>
      <option value="">—</option>
      {value && !choices.some((each) => each.value === value) && (
        <option value={value}>{value}</option>
      )}
      {choices.map((each) => (
        <option key={each.value} value={each.value}>
          {each.label}
        </option>
      ))}
    </>
  )
}

/** What a view's level list reads in its cell. */
function viewLevelsText(view: LevelReviewView, levels: readonly LevelReviewChoice[]): string {
  const names = levels
    .filter((each) => view.levelIds.includes(each.value))
    .map((each) => each.label)
  if (names.length < 2) return names[0] ?? 'No level'
  return `${names.length} levels: ${names.join(', ')}`
}

/**
 * A view's level list (PLV8): ticks kept here and written as one step when the menu closes, so a run
 * of ticks is one change and never reads a list the review has not caught up with. Escape drops them.
 */
function ViewLevelsCell({
  view,
  name,
  actions,
}: {
  view: LevelReviewView
  name: string
  actions: LevelViewActions
}) {
  const [ticked, setTicked] = useState<readonly string[] | null>(null)
  const dropped = useRef(false)
  const shown = ticked ?? view.levelIds
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((each) => b.includes(each))
  const text = viewLevelsText(view, actions.levels)
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) {
          dropped.current = false
          setTicked(view.levelIds)
          return
        }
        if (ticked && !dropped.current && !same(ticked, view.levelIds))
          actions.setLevels(view, ticked)
        setTicked(null)
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Levels of ${name}`}
          title={text}
          data-project-level-view-levels={view.key}
          className={DATA_TABLE_CELL_CLASS}
        >
          <span className="truncate">{text}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-72 overflow-y-auto"
        onEscapeKeyDown={() => {
          dropped.current = true
        }}
      >
        {actions.levels.map((level) => (
          <DropdownMenuCheckboxItem
            key={level.value}
            checked={shown.includes(level.value)}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(on) =>
              setTicked(
                on === true
                  ? [...shown, level.value]
                  : shown.filter((each) => each !== level.value),
              )
            }
          >
            {level.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Views rendered under a level at a time: a large project's list grows on request (LR15). */
export const LEVEL_VIEWS_SHOWN = 100

/** A level's views, the first `LEVEL_VIEWS_SHOWN` and more on request. */
export function LevelViewRows({
  views,
  disciplines,
  actions,
}: {
  views: readonly LevelReviewView[]
  disciplines: readonly SetDiscipline[]
  actions: LevelViewActions
}) {
  const [limit, setLimit] = useState(LEVEL_VIEWS_SHOWN)
  const left = views.length - limit
  return (
    <>
      {views.slice(0, limit).map((view) => (
        <ProjectLevelViewRow
          key={view.key}
          view={view}
          disciplines={disciplines}
          actions={actions}
        />
      ))}
      {left > 0 && (
        <DataTableRow data-testid="project-levels-more-views">
          <DataTableRowLabel depth={1}>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setLimit((shown) => shown + LEVEL_VIEWS_SHOWN)}
            >
              {`Show ${Math.min(left, LEVEL_VIEWS_SHOWN)} more of ${left}`}
            </Button>
          </DataTableRowLabel>
          <DataTableCell colSpan={disciplines.length + 8} />
          <DataTableLastCell />
        </DataTableRow>
      )}
    </>
  )
}

export function ProjectLevelViewRow({
  view,
  disciplines,
  actions,
}: {
  view: LevelReviewView
  /** The elevation columns: the aspect takes them; Level, Type's; the level list, Up to's three. */
  disciplines: readonly SetDiscipline[]
  actions: LevelViewActions
}) {
  const sheet = [view.sheetNumber, view.number].filter(Boolean).join(' · ') || view.documentName
  const title = view.title ?? 'Plan view'
  const name = `${view.sheetNumber ?? view.documentName} ${title}`
  const noTags = view.takesTags ? undefined : true
  return (
    <DataTableRow data-project-level-view={view.key}>
      <DataTableRowLabel depth={1}>
        <span className={DATA_TABLE_TEXT_CLASS} title={view.documentName}>
          <span className="truncate tabular-nums">{sheet}</span>
        </span>
      </DataTableRowLabel>
      <DataTableCell>
        <span className={DATA_TABLE_TEXT_CLASS} title={title}>
          <span className="truncate">{title}</span>
          {view.range && (
            <span className="shrink-0 text-muted-foreground">
              {view.range.from} to {view.range.to}
            </span>
          )}
        </span>
      </DataTableCell>
      <DataTableCell>
        <SelectCell
          label={`Level of ${name}`}
          value={view.levelId ?? ''}
          onValueChange={(value) => actions.place(view, value || null)}
        >
          <option value="">{view.levelId ? 'From the drawing' : 'No level'}</option>
          {actions.levels.map((level) => (
            <option key={level.value} value={level.value}>
              {level.label}
            </option>
          ))}
        </SelectCell>
      </DataTableCell>
      <DataTableCell colSpan={Math.max(1, disciplines.length)}>
        <SelectCell
          label={`Aspect of ${name}`}
          value={view.aspect ?? ''}
          disabled={noTags}
          onValueChange={(value) => actions.setAspect(view, value || null)}
        >
          <TagOptions value={view.aspect} choices={actions.aspects} />
        </SelectCell>
      </DataTableCell>
      <DataTableCell colSpan={3}>
        <ViewLevelsCell view={view} name={name} actions={actions} />
      </DataTableCell>
      <DataTableCell>
        <SelectCell
          label={`Coverage of ${name}`}
          value={view.coverage ?? ''}
          disabled={noTags}
          onValueChange={(value) => actions.setCoverage(view, value || null)}
        >
          <TagOptions value={view.coverage} choices={actions.coverages} />
        </SelectCell>
      </DataTableCell>
      <DataTableCell>
        {view.confirmed && (
          <span className="px-2">
            <Badge tone="neutral">{LEVEL_STATUS_NAMES.confirmed}</Badge>
          </span>
        )}
      </DataTableCell>
      <DataTableCell>{view.doubt && <LevelCheckText text={view.doubt} />}</DataTableCell>
      <DataTableLastCell>
        <Button
          size="xs"
          variant="ghost"
          aria-label={`Go to ${name}`}
          data-project-level-view-go-to={view.key}
          onClick={() => actions.goTo(view)}
        >
          Go to
        </Button>
      </DataTableLastCell>
    </DataTableRow>
  )
}

/** The last row, "At no level" (the Drawing index's words): its views place them at a level. */
export function ProjectUnplacedRow({
  count,
  open,
  onToggle,
  disciplines,
}: {
  count: number
  open: boolean
  onToggle: () => void
  disciplines: readonly SetDiscipline[]
}) {
  return (
    <DataTableRow data-testid="project-levels-unplaced">
      <DataTableRowLabel>
        <span className="flex min-w-0 items-center gap-1">
          <LevelGripSpace />
          <span aria-hidden className="size-4 shrink-0" />
          <DataTableRowChevron label="views at no level" open={open} onToggle={onToggle} />
          <span className="truncate px-1.5 text-xs">At no level</span>
        </span>
      </DataTableRowLabel>
      <DataTableCell colSpan={5 + disciplines.length} />
      <DataTableCell>
        <span className="px-2 text-xs text-muted-foreground tabular-nums">
          {count} view{count === 1 ? '' : 's'}
        </span>
      </DataTableCell>
      <DataTableCell />
      <DataTableCell>
        <LevelCheckText text="No level: set one on each view" />
      </DataTableCell>
      <DataTableLastCell />
    </DataTableRow>
  )
}
