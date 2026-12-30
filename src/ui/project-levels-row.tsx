/**
 * One level's row in Project › Levels and grids: saved or proposed. Only a saved level has a
 * reorder grip; a proposal's place comes from the drawings (LR14). Its chevron opens its views
 * (`./project-levels-views.tsx`).
 */
import { Trash2, TriangleAlert } from 'lucide-react'
import type { ReactElement } from 'react'
import type { LevelHeight } from '../persistence/project-levels'
import { type SetDiscipline, SET_DISCIPLINE_LABELS } from '../persistence/set-disciplines'
import { Badge } from './components/badge'
import { Checkbox } from './components/checkbox'
import { SimpleTooltip } from './components/tooltip'
import { TreeRowGrip } from './components/tree-row'
import {
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
  DataTableRowChevron,
  DataTableRowLabel,
} from './data-table'
import { SelectCell, TextCell } from './data-table-cells'
import { LEVEL_STATUS_NAMES } from './level-review-names'
import type { LevelReviewEvidence, LevelReviewRow } from './level-review-port'
import {
  evidenceOfElevation,
  evidenceText,
  type LevelPlace,
  placeOfEvidence,
} from './project-levels-go-to'
import {
  elevationText,
  levelHeightBlankText,
  levelHeightText,
  oddElevation,
  viewCountsText,
} from './project-levels-model'
import { moveMenuEntries, RowMenu, RowMenuItem, RowMenuSeparator } from './row-menu'

/** The row's grip's width: a proposal's row and the heading keep the tick boxes in line. */
export function LevelGripSpace() {
  return <span aria-hidden className="size-6 shrink-0" />
}

/** The Check column's text: a warning cut to its cell, in full on hover. */
export function LevelCheckText({ text }: { text: string }) {
  return (
    <span
      className="flex min-w-0 items-center gap-1 px-2 text-xs text-(--severity-warning-fg)"
      title={text}
    >
      <TriangleAlert aria-hidden className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{text}</span>
    </span>
  )
}

/** A typed cell's commit: the refusal, or null when drafted. */
export interface LevelRowFields {
  name: (text: string) => string | null
  aliases: (text: string) => string | null
  elevation: (discipline: SetDiscipline, text: string) => string | null
  height: (text: string) => string | null
  deductAbove: (text: string) => string | null
  /** A choice's change: refused ones are shown by the page. */
  role: (role: 'floor' | 'reference') => void
  /** Repointed at a level; null: back to the default. */
  upTo: (levelId: string | null) => void
}

/** A row's Floor or Reference, Up to, height and deduct (PLV9 to PLV13). */
export interface LevelRowValues {
  reference: boolean
  /** The level it names by hand (the survivor of a merged one), or null: the default. */
  upToId: string | null
  /** The next floor up, its default; null at the top. */
  defaultUpTo: string | null
  /** The other levels, highest first. */
  upToChoices: readonly { id: string; name: string }[]
  height: LevelHeight
  deductAboveMm: number | null
}

/** A cell with no value: a Reference's, or a rejected level's. */
function NoLevelValue() {
  return <span className="px-2 text-xs text-muted-foreground">–</span>
}

/** A saved level's place among the saved rows shown, and what its menu can do. */
export interface LevelRowSavedActions {
  index: number
  count: number
  onMove: (toIndex: number) => void
  onRemove: () => void
}

/**
 * Where an elevation came from (LR8): hovering shows the sheet and text behind it, and a click on
 * one goes there. In the tooltip, since a click on the cell itself edits the value (LR1).
 */
function ElevationSource({
  readings,
  onGoTo,
  children,
}: {
  readings: readonly LevelReviewEvidence[]
  onGoTo: (place: LevelPlace) => void
  children: ReactElement
}) {
  if (!readings.length) return children
  return (
    <SimpleTooltip
      allowInteraction
      closeOnClick
      contentComponent={
        <span className="flex flex-col items-start gap-0.5" data-testid="project-level-evidence">
          {readings.map((reading) => (
            <button
              key={`${reading.documentId}|${reading.pageId}|${reading.boxMm.minX}|${reading.boxMm.minY}`}
              type="button"
              className="text-left hover:underline"
              onClick={() => onGoTo(placeOfEvidence(reading))}
            >
              {evidenceText(reading)}
            </button>
          ))}
        </span>
      }
    >
      <span className="block min-w-0">{children}</span>
    </SimpleTooltip>
  )
}

const STATUS_TONES = {
  proposed: 'info',
  saved: 'info',
  confirmed: 'neutral',
  rejected: 'neutral',
} as const

export function ProjectLevelRow({
  row,
  disciplines,
  showIndexColumns,
  ticked,
  onTick,
  fields,
  values,
  saved,
  expansion,
  onGoTo,
}: {
  row: LevelReviewRow
  /** The elevation columns. */
  disciplines: readonly SetDiscipline[]
  /** The Views and Check columns, which need the drawing index. */
  showIndexColumns: boolean
  ticked: boolean
  onTick: (ticked: boolean) => void
  fields: LevelRowFields
  values: LevelRowValues
  /** Null for a proposal or a rejected level. */
  saved: LevelRowSavedActions | null
  /** Its chevron over its views (LR3); null: no views can be known (no drawing index). */
  expansion: { open: boolean; onToggle: () => void } | null
  /** A reading behind an elevation clicked (LR8). */
  onGoTo: (place: LevelPlace) => void
}) {
  const rejected = row.status === 'rejected'
  const check = row.checks.join('; ')
  const floor = !rejected && !values.reference
  const { height } = values
  return (
    <DataTableRow
      data-project-level={row.id}
      data-project-level-status={row.status}
      {...(saved ? { 'data-list-drag-row': row.id } : {})}
      className="group/tree-row"
    >
      <DataTableRowLabel>
        <span className="flex min-w-0 items-center gap-1">
          {saved ? <TreeRowGrip label={`Reorder ${row.name}`} /> : <LevelGripSpace />}
          <Checkbox
            aria-label={`Select ${row.name}`}
            checked={ticked}
            data-project-level-select={row.id}
            onCheckedChange={(checked) => onTick(checked === true)}
          />
          {expansion && (
            <DataTableRowChevron
              label={row.name}
              open={expansion.open}
              onToggle={row.views.length ? expansion.onToggle : null}
            />
          )}
          <TextCell
            label={`${row.name} name`}
            value={row.name}
            disabled={rejected}
            onCommit={fields.name}
          />
        </span>
      </DataTableRowLabel>
      <DataTableCell>
        <TextCell
          label={`${row.name} aliases`}
          value={row.aliases.join(', ')}
          placeholder="Other names, separated by commas"
          disabled={rejected}
          onCommit={fields.aliases}
        />
      </DataTableCell>
      <DataTableCell>
        {rejected ? (
          <NoLevelValue />
        ) : (
          <SelectCell
            label={`${row.name} type`}
            value={values.reference ? 'reference' : 'floor'}
            onValueChange={(value) => fields.role(value === 'reference' ? 'reference' : 'floor')}
          >
            <option value="floor">Floor</option>
            <option value="reference">Reference</option>
          </SelectCell>
        )}
      </DataTableCell>
      {disciplines.map((discipline) => {
        const own = row.elevations.find((each) => each.discipline === discipline)
        const odd = !!own && oddElevation(row.elevations, own.elevationMm)
        const text = own ? elevationText(own.elevationMm) : ''
        return (
          <DataTableCell key={discipline} className={odd ? 'font-semibold' : undefined}>
            <ElevationSource
              readings={
                own && own.source !== 'user'
                  ? evidenceOfElevation(row.evidence, discipline, own.elevationMm)
                  : []
              }
              onGoTo={onGoTo}
            >
              <TextCell
                label={`${row.name} ${SET_DISCIPLINE_LABELS[discipline]} elevation`}
                value={text}
                muted={own?.source !== 'user'}
                disabled={rejected}
                noTitle={!!own && own.source !== 'user' && row.evidence.length > 0}
                onCommit={(typed) => fields.elevation(discipline, typed)}
              />
            </ElevationSource>
          </DataTableCell>
        )
      })}
      <DataTableCell>
        {floor ? (
          <SelectCell
            label={`${row.name} up to`}
            value={values.upToId ?? ''}
            onValueChange={(value) => fields.upTo(value || null)}
          >
            <option value="">
              {values.defaultUpTo ? `${values.defaultUpTo} (next floor)` : 'None'}
            </option>
            {values.upToChoices.map((choice) => (
              <option key={choice.id} value={choice.id}>
                {choice.name}
              </option>
            ))}
          </SelectCell>
        ) : (
          <NoLevelValue />
        )}
      </DataTableCell>
      <DataTableCell>
        {floor ? (
          <TextCell
            label={`${row.name} height`}
            value={height.heightMm === null ? '' : elevationText(height.heightMm)}
            display={levelHeightText(height)}
            {...(levelHeightBlankText(height) && { placeholder: levelHeightBlankText(height) })}
            muted={height.source !== 'typed'}
            onCommit={fields.height}
          />
        ) : (
          <NoLevelValue />
        )}
      </DataTableCell>
      <DataTableCell>
        {floor ? (
          <TextCell
            label={`${row.name} deduct above`}
            value={values.deductAboveMm === null ? '' : elevationText(values.deductAboveMm)}
            onCommit={fields.deductAbove}
          />
        ) : (
          <NoLevelValue />
        )}
      </DataTableCell>
      {showIndexColumns && (
        <DataTableCell>
          <span className="px-2 text-xs text-muted-foreground tabular-nums">
            {viewCountsText(row.views)}
          </span>
        </DataTableCell>
      )}
      <DataTableCell>
        <span className="px-2">
          <Badge tone={STATUS_TONES[row.status]}>{LEVEL_STATUS_NAMES[row.status]}</Badge>
        </span>
      </DataTableCell>
      {showIndexColumns && (
        <DataTableCell>{check && <LevelCheckText text={check} />}</DataTableCell>
      )}
      <DataTableLastCell>
        {saved && (
          <RowMenu
            label={`Level actions ${row.name}`}
            entries={moveMenuEntries({
              index: saved.index,
              count: saved.count,
              onMove: saved.onMove,
            })}
          >
            <RowMenuSeparator />
            <RowMenuItem variant="destructive" onSelect={saved.onRemove}>
              <Trash2 />
              Remove level
            </RowMenuItem>
          </RowMenu>
        )}
      </DataTableLastCell>
    </DataTableRow>
  )
}
