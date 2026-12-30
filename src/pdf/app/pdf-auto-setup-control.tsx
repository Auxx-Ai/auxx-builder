import { WandSparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { PDF_AUTO_SETUP } from '../../config/pdf-policy'
import { StatusBarItem } from '../../shell/ui/status-bar'
import { Button } from '../../ui/components/button'
import { Checkbox } from '../../ui/components/checkbox'
import { GlowHalo } from '../../ui/components/glow-halo'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '../../ui/components/popover'
import { ScrollArea } from '../../ui/components/scroll-area'
import { TreeRow } from '../../ui/components/tree-row'
import { TreeRowList } from '../../ui/components/tree-row-list'
import {
  DATA_TABLE_LABEL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  DataTableCell,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from '../../ui/data-table'
import { FieldInputAdapter } from '../../ui/field-input-adapter'
import { cn } from '../../ui/lib/utils'
import { useCheckRange } from '../../ui/row-selection'
import {
  type AutoSetup,
  type AutoSetupSelection,
  type AutoSetupStep,
  autoSetupChosenRows,
  autoSetupCountsText,
  autoSetupHasWork,
  autoSetupRowApplicable,
  autoSetupRowTicked,
  autoSetupStepTicked,
  autoSetupTooltip,
} from '../auto-setup/model'
import type { AutoSetupReviewKind, AutoSetupRow, AutoSetupStepKind } from '../auto-setup/step'
import type { PdfDocument } from '../model/document'
import { PdfDialog, PdfDialogActions, PdfDialogBody } from '../settings/dialog-parts'
import { volumeSplitOfferText } from '../volume-split/offer'
import { levelMergeOfferText } from '../auto-setup/level-merge-offer'
import { VOLUME_SPLIT_WORK_REASON } from '../volume-split/run'

/**
 * Auto-setup in the PDF app's bottom bar, after Reveal Hidden: a wand, **Auto-setup** and the count
 * of the steps with work, disabled with the reason while there is nothing to apply (AS1), glowing
 * blue to teal above its right end while there is work the user has not seen (AS2, AS3). Its
 * popover above the bar lists one row per step (checkbox, name, counts, Review…), notes pages the
 * index is still reading, and applies the ticked rows of the ticked steps in one undo step. A
 * narrow bar shows the icon and the count only.
 *
 * Review… opens the step's own dialog through `onOpenDialog` (Detect scales, Batch Link, Page
 * labels), or the review table of its rows here, whose ticks and picks the popover keeps.
 *
 * When the PDF is a volume of several disciplines, the popover leads with **Split by discipline: 5
 * files** and its Review… (`onReviewSplit`, the split dialog), apart from Apply, noting that
 * Auto-setup then runs on each file; a volume with work shows the row disabled with the reason
 * (VS5). When levels of the PDF's project look like one level, a row says so ("LEVEL P8 and LEVEL
 * B8 look like the same level") with Review… (`onReviewLevelMerge`, Project › Levels and grids);
 * nothing is merged from here.
 */
export interface PdfAutoSetupControlProps {
  setup: AutoSetup | null
  /** New work not yet seen: the glow (AS2, AS3). */
  glow: boolean
  /** The glow's hue still moves. */
  animate: boolean
  /** The PDF is in a set (the scope line: links across the set, AS8). */
  inSet?: boolean
  /** The PDF the review table reads page labels from. */
  document: PdfDocument | null
  /** The popover opened: the work is seen. */
  onOpened: () => void
  /** Applies the selection as one undo step; the refusal, or null when applied. */
  onApply: (selection: AutoSetupSelection) => string | null
  /** Opens an existing dialog of the app for a step's Review…, with the step's rows. */
  onOpenDialog?: (review: Exclude<AutoSetupReviewKind, 'table'>, step: AutoSetupStep) => void
  /** The split row's Review…: opens Split by discipline on the PDF. */
  onReviewSplit?: () => void
  /** The levels row's Review…: opens Project › Levels and grids (LM3). */
  onReviewLevelMerge?: () => void
}

/** The popover's ticks and picks over the rows' defaults. */
interface Picks {
  /** Steps unticked (or ticked) by hand. */
  steps: Partial<Record<AutoSetupStepKind, boolean>>
  ticks: Record<string, boolean>
  choices: Record<string, string>
}

const NO_PICKS: Picks = { steps: {}, ticks: {}, choices: {} }

/** The selection Apply writes from the popover's picks. */
export function autoSetupSelectionOf(setup: AutoSetup, picks: Picks): AutoSetupSelection {
  const rows = { ticks: picks.ticks, choices: picks.choices }
  return {
    ...rows,
    steps: setup.steps
      .filter((step) => picks.steps[step.kind] !== false && autoSetupStepTicked(step, rows))
      .map((step) => step.kind),
  }
}

export function PdfAutoSetupControl({
  setup,
  glow,
  animate,
  inSet = false,
  document,
  onOpened,
  onApply,
  onOpenDialog,
  onReviewSplit,
  onReviewLevelMerge,
}: PdfAutoSetupControlProps) {
  const [open, setOpen] = useState(false)
  const [picks, setPicks] = useState<Picks>(NO_PICKS)
  const [review, setReview] = useState<AutoSetupStepKind | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Step kinds and page groups (`${step}:${page}`) opened in the popover. */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const work = autoSetupHasWork(setup)
  const tooltip = autoSetupTooltip(setup)
  const count = setup?.count ?? 0
  const selection = useMemo(
    () => (setup ? autoSetupSelectionOf(setup, picks) : null),
    [setup, picks],
  )
  const chosen = setup && selection ? autoSetupChosenRows(setup, selection) : null
  const canApply = !!chosen && !('refusal' in chosen)
  const reviewed = review ? setup?.steps.find((step) => step.kind === review) : undefined

  const apply = (next: AutoSetupSelection) => {
    const refusal = onApply(next)
    setError(refusal)
    if (refusal) return false
    setPicks(NO_PICKS)
    setOpen(false)
    return true
  }
  const rowPicks = { ticks: picks.ticks, choices: picks.choices }
  const tickStep = (step: AutoSetupStep, on: boolean) =>
    setPicks((current) => {
      const ticks = { ...current.ticks }
      // Ticking a step with nothing ticked ticks its rows that need no pick.
      if (on && !autoSetupStepTicked(step, { ticks: current.ticks, choices: current.choices }))
        for (const row of step.rows)
          if (autoSetupRowApplicable(row) && row.kind !== 'choose') ticks[row.id] = true
      return { ...current, ticks, steps: { ...current.steps, [step.kind]: on } }
    })
  /** Ticks rows by hand; ticking one on ticks its step again. */
  const tickRows = (step: AutoSetupStep, rows: readonly AutoSetupRow[], on: boolean) =>
    setPicks((current) => {
      const ticks = { ...current.ticks }
      for (const row of rows) ticks[row.id] = on
      return {
        ...current,
        ticks,
        steps: on ? { ...current.steps, [step.kind]: true } : current.steps,
      }
    })
  const toggleExpanded = (key: string) =>
    setExpanded((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })

  return (
    <>
      <Popover
        open={open && work}
        onOpenChange={(next) => {
          setOpen(next)
          setError(null)
          if (next) onOpened()
        }}
      >
        <span className="relative isolate inline-flex min-w-0 items-stretch">
          {glow && work && (
            <GlowHalo colors={PDF_AUTO_SETUP.glow} placement="above-end" animate={animate} />
          )}
          <PopoverTrigger asChild>
            <StatusBarItem
              aria-label="Auto-setup"
              data-testid="status-auto-setup"
              data-glow={glow && work ? (animate ? 'moving' : 'still') : undefined}
              tooltip={tooltip}
              disabledReason={work ? undefined : tooltip}
            >
              <WandSparkles aria-hidden="true" />
              <span className="max-[800px]:hidden">Auto-setup</span>
              {count > 0 && (
                <span
                  data-testid="status-auto-setup-count"
                  className="rounded-full bg-info px-1.5 text-[10px] leading-4 font-medium text-white tabular-nums"
                >
                  {count}
                </span>
              )}
            </StatusBarItem>
          </PopoverTrigger>
        </span>
        {setup && (
          <PopoverContent
            side="top"
            align="start"
            className="w-[26rem] gap-0 p-0"
            data-testid="pdf-auto-setup-popover"
          >
            <PopoverHeader className="px-3 pt-3 pb-2">
              <PopoverTitle>Auto-setup from the drawing index</PopoverTitle>
              <PopoverDescription>
                {inSet ? 'This PDF · links across the project' : 'This PDF'}
              </PopoverDescription>
            </PopoverHeader>
            {setup.split && (
              <div className="flex flex-col gap-px border-b px-2 pb-1" data-auto-setup-split>
                <TreeRow
                  compact
                  connector={false}
                  label={volumeSplitOfferText(setup.split)}
                  description={setup.split.blocked ? VOLUME_SPLIT_WORK_REASON : undefined}
                  disabled={!!setup.split.blocked}
                  rowProps={{ 'data-auto-setup-split-row': '' }}
                  trailing={
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={!!setup.split.blocked || !onReviewSplit}
                      data-auto-setup-split-review
                      onClick={() => {
                        setOpen(false)
                        onReviewSplit?.()
                      }}
                    >
                      Review…
                    </Button>
                  }
                />
                <p className="px-2 pb-1 text-muted-foreground text-xs">
                  {setup.split.blocked
                    ? VOLUME_SPLIT_WORK_REASON
                    : 'Split first: Auto-setup then runs on each file.'}
                </p>
              </div>
            )}
            {setup.levelMerge && (
              <div className="flex flex-col gap-px border-b px-2 pb-1" data-auto-setup-level-merge>
                <TreeRow
                  compact
                  connector={false}
                  label={levelMergeOfferText(setup.levelMerge)}
                  description={setup.levelMerge.pairs.map((pair) => pair.detail).join('; ')}
                  rowProps={{ 'data-auto-setup-level-merge-row': '' }}
                  trailing={
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={!onReviewLevelMerge}
                      data-auto-setup-level-merge-review
                      onClick={() => {
                        setOpen(false)
                        onReviewLevelMerge?.()
                      }}
                    >
                      Review…
                    </Button>
                  }
                />
                <p className="px-2 pb-1 text-muted-foreground text-xs">
                  Merge or dismiss in Levels and grids; nothing is merged without your click.
                </p>
              </div>
            )}
            <ScrollArea className="min-h-0 shrink" viewportClassName="max-h-[50dvh]" noFade>
              <div className="flex flex-col gap-px px-2 pb-1">
                {setup.steps.map((step) => (
                  <AutoSetupStepRow
                    key={step.kind}
                    step={step}
                    document={document}
                    ticked={picks.steps[step.kind] !== false && autoSetupStepTicked(step, rowPicks)}
                    picks={picks}
                    open={expanded.has(step.kind)}
                    onToggleOpen={() => toggleExpanded(step.kind)}
                    expanded={expanded}
                    onToggleGroup={toggleExpanded}
                    onTickStep={(on) => tickStep(step, on)}
                    onTickRows={(rows, on) => tickRows(step, rows, on)}
                    onReview={() => {
                      if (step.review === 'table') setReview(step.kind)
                      else {
                        setOpen(false)
                        onOpenDialog?.(step.review, step)
                      }
                    }}
                  />
                ))}
              </div>
            </ScrollArea>
            {setup.state === 'indexing' && (
              <p className="px-3 pb-1 text-muted-foreground text-xs" role="status">
                The drawing index is still reading pages ({setup.indexedPages} of {setup.pageCount}
                ); more may follow.
              </p>
            )}
            <div className="flex items-center gap-2 border-t px-3 py-2">
              {error && (
                <p role="alert" className="min-w-0 flex-1 text-xs text-destructive">
                  {error}
                </p>
              )}
              <Button
                variant="outline"
                size="sm"
                className="ml-auto"
                disabled={!canApply}
                data-testid="pdf-auto-setup-apply"
                onClick={() => selection && apply(selection)}
              >
                Apply
              </Button>
            </div>
          </PopoverContent>
        )}
      </Popover>
      {reviewed && setup && (
        <AutoSetupReviewDialog
          step={reviewed}
          document={document}
          picks={picks}
          onPicks={setPicks}
          onClose={() => setReview(null)}
          onApply={(only) => {
            const done = apply({ steps: [reviewed.kind], only, choices: picks.choices })
            if (done) setReview(null)
          }}
          error={error}
        />
      )}
    </>
  )
}

/** A row's kind as the review shows it. */
const ROW_KIND_TEXT: Record<AutoSetupRow['kind'], string> = {
  add: 'Add',
  replace: 'Replace',
  update: 'Update',
  choose: 'Choose',
  skipped: 'Skipped',
}

/** A page's label (or number) in `document`; a dash for a document-wide row. */
function pageLabelOf(document: PdfDocument | null, pageId: string | null): string {
  if (!pageId || !document) return '–'
  const index = document.pages.findIndex((page) => page.id === pageId)
  return index < 0 ? '–' : document.pages[index].label || String(index + 1)
}

/** A row can be ticked now: it writes something, and a choose row has its pick. */
function rowTickable(row: AutoSetupRow, picks: Picks): boolean {
  return (
    autoSetupRowApplicable(row) && (row.kind !== 'choose' || picks.choices[row.id] !== undefined)
  )
}

/** Several rows' tick: all, some or none of those that can be ticked. */
function ticksOf(rows: readonly AutoSetupRow[], picks: Picks): boolean | 'indeterminate' {
  const rowPicks = { ticks: picks.ticks, choices: picks.choices }
  const tickable = rows.filter((row) => rowTickable(row, picks))
  const on = tickable.filter((row) => autoSetupRowTicked(row, rowPicks)).length
  if (!on) return false
  return on === tickable.length ? true : 'indeterminate'
}

/** The rows of a step by page, in their order; document-wide rows under "Document". */
function rowsByPage(step: AutoSetupStep): { pageId: string | null; rows: AutoSetupRow[] }[] {
  const groups = new Map<string | null, AutoSetupRow[]>()
  for (const row of step.rows) {
    const own = groups.get(row.pageId)
    if (own) own.push(row)
    else groups.set(row.pageId, [row])
  }
  return [...groups].map(([pageId, rows]) => ({ pageId, rows }))
}

/** What a row says in the popover: its suggestion, else its note. */
const rowText = (row: AutoSetupRow) => row.suggestion ?? row.note ?? row.key

/**
 * One step of the popover (a compact `TreeRow`): its tick, name, counts and Review…; expanded, its
 * rows by page, a page with one row as that row and a page with several as a group of them.
 */
function AutoSetupStepRow({
  step,
  document,
  ticked,
  picks,
  open,
  onToggleOpen,
  expanded,
  onToggleGroup,
  onTickStep,
  onTickRows,
  onReview,
}: {
  step: AutoSetupStep
  document: PdfDocument | null
  ticked: boolean
  picks: Picks
  open: boolean
  onToggleOpen: () => void
  expanded: ReadonlySet<string>
  onToggleGroup: (key: string) => void
  onTickStep: (on: boolean) => void
  onTickRows: (rows: readonly AutoSetupRow[], on: boolean) => void
  onReview: () => void
}) {
  const applicable = step.rows.some(autoSetupRowApplicable)
  const stepOn = picks.steps[step.kind] !== false
  const rowPicks = { ticks: picks.ticks, choices: picks.choices }
  const groups = open ? rowsByPage(step) : []
  // Shift-click ticks the rows shown between the last one ticked and it (not those of a closed page).
  const shownRows = groups.flatMap((group) =>
    group.rows.length === 1 || expanded.has(`${step.kind}:${group.pageId ?? 'document'}`)
      ? group.rows
      : [],
  )
  const checkRange = useCheckRange(shownRows.map((row) => row.id))
  const leaf = (row: AutoSetupRow, depth: number, label: string, secondary: string) => (
    <TreeRow
      key={row.id}
      compact
      depth={depth}
      label={label}
      secondary={secondary}
      secondaryClassName="min-w-0 shrink truncate"
      description={row.note}
      selectable
      selecting
      selected={stepOn && autoSetupRowTicked(row, rowPicks)}
      disabled={!rowTickable(row, picks)}
      selectionLabel={`Apply ${row.suggestion ?? row.key}`}
      toggleSelectionOnRowClick
      onSelectChange={(on, modifiers) => {
        const ids = checkRange.rows(row.id, on, modifiers)
        onTickRows(
          shownRows.filter((each) => ids.includes(each.id) && rowTickable(each, picks)),
          on,
        )
      }}
      rowProps={{ 'data-auto-setup-row': row.id }}
    />
  )
  return (
    <TreeRow
      compact
      connector={false}
      label={step.name}
      secondary={autoSetupCountsText(step)}
      secondaryClassName="tabular-nums"
      selectable
      selecting
      selected={ticked}
      disabled={!applicable}
      selectionLabel={step.name}
      onSelectChange={onTickStep}
      expandable={step.rows.length > 0}
      isOpen={open}
      onToggleOpen={onToggleOpen}
      rowProps={{ 'data-auto-setup-step': step.kind }}
      trailing={
        <Button
          variant="ghost"
          size="xs"
          disabled={!step.rows.length}
          data-auto-setup-review={step.kind}
          onClick={onReview}
        >
          Review…
        </Button>
      }
    >
      {groups.length > 0 && (
        <TreeRowList
          items={groups}
          getKey={(group) => group.pageId ?? 'document'}
          renderRow={(group) => {
            const page = group.pageId ? pageLabelOf(document, group.pageId) : 'Document'
            if (group.rows.length === 1) return leaf(group.rows[0], 1, page, rowText(group.rows[0]))
            const key = `${step.kind}:${group.pageId ?? 'document'}`
            const tick = ticksOf(group.rows, picks)
            return (
              <TreeRow
                compact
                depth={1}
                label={page}
                secondary={String(group.rows.length)}
                secondaryClassName="tabular-nums"
                selectable
                selecting
                selected={stepOn ? tick : false}
                disabled={!group.rows.some((row) => rowTickable(row, picks))}
                selectionLabel={`Apply page ${page}`}
                onSelectChange={(on) =>
                  onTickRows(
                    group.rows.filter((row) => rowTickable(row, picks)),
                    on,
                  )
                }
                expandable
                isOpen={expanded.has(key)}
                onToggleOpen={() => onToggleGroup(key)}
                rowProps={{ 'data-auto-setup-page': key }}
              >
                {expanded.has(key) && (
                  <TreeRowList
                    items={group.rows}
                    getKey={(row) => row.id}
                    renderRow={(row) => leaf(row, 2, rowText(row), ROW_KIND_TEXT[row.kind])}
                  />
                )}
              </TreeRow>
            )
          }}
        />
      )}
    </TreeRow>
  )
}

/**
 * The review table of one step's rows (AS5): a check column (with a header tick for every row),
 * Page, Now, Suggested (a pick for a choose row), the kind and the note. Ticks and picks go back to
 * the popover; Apply writes this step's ticked rows alone.
 */
function AutoSetupReviewDialog({
  step,
  document,
  picks,
  onPicks,
  onClose,
  onApply,
  error,
}: {
  step: AutoSetupStep
  document: PdfDocument | null
  picks: Picks
  onPicks: (update: (current: Picks) => Picks) => void
  onClose: () => void
  onApply: (rowIds: readonly string[]) => void
  error: string | null
}) {
  const rowPicks = { ticks: picks.ticks, choices: picks.choices }
  const ticked = step.rows.filter((row) => autoSetupRowTicked(row, rowPicks)).map((row) => row.id)
  const all = ticksOf(step.rows, picks)
  const tick = (rows: readonly AutoSetupRow[], on: boolean) =>
    onPicks((current) => {
      const ticks = { ...current.ticks }
      for (const row of rows) ticks[row.id] = on
      return { ...current, ticks }
    })
  return (
    <PdfDialog
      open
      onOpenChange={(next) => !next && onClose()}
      size="3xl"
      title={`Auto-setup: ${step.name}`}
      description="What Auto-setup would write from the drawing index. Ticked rows are written in one undo step; values set by hand are kept unless their row is ticked."
    >
      <PdfDialogBody>
        <DataTable
          label={step.name}
          storageKey="auxx:pdf-auto-setup-review:column-widths"
          scrollClassName="max-h-[55dvh]"
          columns={[
            {
              key: 'apply',
              heading: (
                <span className="flex justify-center">
                  <Checkbox
                    aria-label="Apply every row"
                    checked={all}
                    disabled={!step.rows.some((row) => rowTickable(row, picks))}
                    onCheckedChange={(on) =>
                      tick(
                        step.rows.filter((row) => rowTickable(row, picks)),
                        on === true,
                      )
                    }
                  />
                </span>
              ),
              width: 36,
              minWidth: 36,
            },
            { key: 'page', heading: 'Page', width: 140 },
            { key: 'current', heading: 'Now', width: 200 },
            { key: 'suggestion', heading: 'Suggested', width: 260 },
            { key: 'kind', heading: 'Kind', width: 90 },
          ]}
          last={{ heading: 'Note', minWidth: 160 }}
        >
          <tbody>
            {step.rows.map((row) => (
              <DataTableRow key={row.id} data-auto-setup-row={row.id}>
                <DataTableRowLabel className="pe-0">
                  <div className={cn(DATA_TABLE_LABEL_CLASS, 'justify-center')}>
                    <Checkbox
                      aria-label={`Apply ${row.suggestion ?? row.key}`}
                      checked={autoSetupRowTicked(row, rowPicks)}
                      disabled={!rowTickable(row, picks)}
                      onCheckedChange={(on) => tick([row], on === true)}
                    />
                  </div>
                </DataTableRowLabel>
                <DataTableCell>
                  <span className={DATA_TABLE_TEXT_CLASS}>
                    <span className="truncate">{pageLabelOf(document, row.pageId)}</span>
                  </span>
                </DataTableCell>
                <DataTableCell>
                  <span className={DATA_TABLE_TEXT_CLASS}>
                    {row.current ?? <span className="text-muted-foreground">None</span>}
                  </span>
                </DataTableCell>
                <DataTableCell>
                  {row.kind === 'choose' && row.choices?.length ? (
                    <FieldInputAdapter
                      kind="select"
                      aria-label={`Pick for ${row.key}`}
                      value={picks.choices[row.id] ?? ''}
                      onValueChange={(value) =>
                        onPicks((current) => {
                          const choices = { ...current.choices }
                          if (value) choices[row.id] = value
                          else delete choices[row.id]
                          return {
                            ...current,
                            choices,
                            ticks: { ...current.ticks, [row.id]: !!value },
                          }
                        })
                      }
                    >
                      <option value="">Choose…</option>
                      {row.choices.map((choice) => (
                        <option key={choice.id} value={choice.id}>
                          {choice.text}
                        </option>
                      ))}
                    </FieldInputAdapter>
                  ) : (
                    <span className={DATA_TABLE_TEXT_CLASS}>
                      {row.suggestion ?? <span className="text-muted-foreground">–</span>}
                    </span>
                  )}
                </DataTableCell>
                <DataTableCell>
                  <span className={DATA_TABLE_TEXT_CLASS}>{ROW_KIND_TEXT[row.kind]}</span>
                </DataTableCell>
                <DataTableLastCell>
                  <span className={cn(DATA_TABLE_TEXT_CLASS, 'text-muted-foreground')}>
                    <span className="truncate">{row.note ?? ''}</span>
                  </span>
                </DataTableLastCell>
              </DataTableRow>
            ))}
          </tbody>
        </DataTable>
      </PdfDialogBody>
      <PdfDialogActions
        error={error}
        onCancel={onClose}
        submitLabel="Apply"
        submitDisabled={ticked.length === 0}
        onSubmit={() => onApply(ticked)}
      />
    </PdfDialog>
  )
}
