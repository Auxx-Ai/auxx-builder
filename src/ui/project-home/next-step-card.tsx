/**
 * The Next step card heading the project overview: Drawings, Template, Takeoff and Estimate in a
 * row, the current one with a title, a sentence and the card's only primary button; levels to
 * confirm, conditions to sort and source changes as chips only while there is something to do
 * (`next-step.ts`). It stays for the life of the project (NS10) unless a person hides it, and the
 * overview's ⋯ brings it back (NS9). It replaces the setup card (WB76) and the Estimate card (EF5).
 * The takeoff is read once, after the page has painted, and only while the card shows with sheets
 * in the project (NS15).
 */
import { Circle, CircleCheck, CircleDot, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ProjectDocument } from '../../persistence/project-document'
import type { EstimateOverview } from '../../shell/estimate-link'
import { requestProjectDialog } from '../../shell/project-dialog-request'
import { takeoffPorts } from '../../takeoff/contract/ports'
import { TAKEOFF_UNSORTED_ELEMENT } from '../../takeoff/contract/reader'
import { openInWorkbook } from '../../takeoff/contract/tile'
import { Button } from '../components/button'
import { toast } from '../components/sonner'
import { cn } from '../lib/utils'
import type { ProjectEstimateRow } from '../project-workspace'
import { chooseProjectTemplate } from './choose-template'
import type { NewInProjectKind } from './new-in-project'
import {
  NO_TAKEOFF,
  type NextAction,
  type NextButton,
  nextStep,
  nextStepHidden,
  type NextStepTakeoff,
  setNextStepHidden,
  takeoffCounts,
} from './next-step'
import { formatMoney } from './parts'

/** The read waits this long, so the page paints first (as the Summary's totals block does). */
const TAKEOFF_READ_DELAY_MS = 50

/**
 * The project's takeoff counts, asked again when the reader says so. Null until read; zeros when
 * not asked or where it cannot be read.
 */
function useTakeoffCounts(projectId: string, asked: boolean): NextStepTakeoff | null {
  const [counts, setCounts] = useState<NextStepTakeoff | null>(null)
  useEffect(() => {
    if (!asked) return
    let current = true
    let unsubscribe = () => {}
    const timer = setTimeout(() => {
      void takeoffPorts().then(
        ({ reader }) => {
          if (!current) return
          const ask = () =>
            void reader.summary(projectId).then(
              (summary) => {
                if (current) setCounts('elements' in summary ? takeoffCounts(summary) : NO_TAKEOFF)
              },
              () => current && setCounts(NO_TAKEOFF),
            )
          unsubscribe = reader.subscribe(projectId, ask)
          ask()
        },
        () => current && setCounts(NO_TAKEOFF),
      )
    }, TAKEOFF_READ_DELAY_MS)
    return () => {
      current = false
      clearTimeout(timer)
      unsubscribe()
    }
  }, [projectId, asked])
  return asked ? counts : NO_TAKEOFF
}

/** Whether the card of `projectId` is hidden, and the way to hide or show it (NS9). */
export function useNextStepHidden(projectId: string): [boolean, (hidden: boolean) => void] {
  const [hidden, setHidden] = useState(() => nextStepHidden(projectId))
  useEffect(() => setHidden(nextStepHidden(projectId)), [projectId])
  return [
    hidden,
    (next) => {
      setNextStepHidden(projectId, next)
      setHidden(next)
    },
  ]
}

export function NextStepCard({
  projectId,
  project,
  sheets,
  estimates,
  live,
  templateNames,
  onHide,
  onAddSheets,
  onOpenSheets,
  onOpenEstimate,
  onNew,
}: {
  projectId: string
  project: ProjectDocument
  sheets: number
  estimates: readonly ProjectEstimateRow[]
  /** The estimates' live totals and source changes, through the Estimator's link (when lent). */
  live: ReadonlyMap<string, EstimateOverview | null>
  /** The library's name of a cost book by id, for the Template stage; a book not found goes unnamed. */
  templateNames: ReadonlyMap<string, string>
  onHide: () => void
  onAddSheets: () => void
  onOpenSheets: () => void
  onOpenEstimate: (id: string) => void
  onNew?: (kind: NewInProjectKind) => void
}) {
  const takeoff = useTakeoffCounts(projectId, sheets > 0)
  const step = nextStep(
    {
      sheets,
      levels: {
        saved: (project.levels ?? []).length,
        unconfirmed: (project.levels ?? []).filter((level) => level.status !== 'confirmed').length,
      },
      templates: (project.takeoffTemplates ?? []).map(
        ({ bookId }) => templateNames.get(bookId) ?? 'Template',
      ),
      takeoff,
      estimates: estimates.map((row) => {
        const read = live.get(row.id)
        const total = read?.total ?? row.total
        const currency = read?.currency ?? row.currency
        return {
          id: row.id,
          ...(total === undefined ? {} : { total }),
          ...(currency === undefined ? {} : { currency }),
          pendingChanges: read?.pendingChanges ?? 0,
          frozen: read?.frozen ?? false,
          compositeRate: read?.compositeRate ?? false,
        }
      }),
    },
    formatMoney,
  )
  const workbook = (tab: Parameters<typeof openInWorkbook>[0]['tab']) => () => {
    if (!openInWorkbook({ projectId, tab })) toast.error('The takeoff cannot be opened here.')
  }
  /** What `action` runs, or nothing where it cannot be done here (its button is disabled). */
  const run = (action: NextAction): (() => void) | undefined => {
    switch (action.kind) {
      case 'add-drawings':
        return onAddSheets
      case 'open-sheets':
        return onOpenSheets
      case 'choose-template':
        return () => {
          if (!chooseProjectTemplate(projectId)) toast.error('Set up cannot be opened here.')
        }
      case 'open-takeoff':
        return workbook({ kind: 'summary' })
      case 'sort':
        return workbook({ kind: 'element', elementId: TAKEOFF_UNSORTED_ELEMENT })
      case 'levels':
        return () => requestProjectDialog({ projectId, dialog: 'levels' })
      case 'new-estimate':
        return onNew && (() => onNew('estimate'))
      case 'open-estimate':
        return () => onOpenEstimate(action.estimateId)
    }
  }
  const button = (given: NextButton, primary: boolean) => (
    <Button
      variant={primary ? 'default' : 'ghost'}
      size="sm"
      disabled={!run(given.action)}
      {...(primary ? { 'data-next-primary': '' } : { 'data-next-secondary': '' })}
      onClick={run(given.action)}
    >
      {given.label}
    </Button>
  )
  return (
    <section
      aria-label="Next step"
      data-project-next-step={projectId}
      className="mx-auto mt-0! mb-3 flex max-w-6xl flex-col gap-2 rounded-xl border border-border bg-background p-3 shadow-xs"
    >
      <div className="flex min-h-6 items-center gap-2">
        <h2 className="shrink-0 text-sm font-medium" data-next-heading="">
          {step.heading}
        </h2>
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {step.chips.map((chip) => (
            <Button
              key={chip.id}
              variant="ghost"
              size="xs"
              className="rounded-full bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-400"
              disabled={!run(chip.action)}
              data-next-chip={chip.id}
              onClick={run(chip.action)}
            >
              {chip.label}
            </Button>
          ))}
        </div>
        <Button
          variant="ghost"
          size="xs"
          className="ml-auto"
          title="Hide this card. Bring it back from the ⋯ menu."
          data-testid="project-next-step-hide"
          onClick={onHide}
        >
          Hide
        </Button>
      </div>
      <ol className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
        {step.stages.map((stage) => {
          const Icon = stage.done ? CircleCheck : stage.current ? CircleDot : Circle
          return (
            <li key={stage.id} className="min-w-0">
              <button
                type="button"
                disabled={!run(stage.action)}
                data-next-stage={stage.id}
                data-done={stage.done || undefined}
                aria-current={stage.current ? 'step' : undefined}
                onClick={run(stage.action)}
                className={cn(
                  'flex w-full min-w-0 flex-col rounded-lg border px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  stage.current
                    ? 'border-info bg-info/10'
                    : stage.done
                      ? 'border-border bg-muted hover:bg-accent'
                      : 'border-border hover:bg-accent',
                )}
              >
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <Icon
                    aria-hidden
                    className={cn(
                      'size-3.5 shrink-0',
                      stage.done
                        ? 'text-good-600'
                        : stage.current
                          ? 'text-info'
                          : 'text-muted-foreground',
                    )}
                  />
                  {stage.label}
                  {stage.done ? <span className="sr-only">, done</span> : null}
                </span>
                <span className="truncate text-xs text-muted-foreground" data-next-stage-detail="">
                  {stage.detail}
                </span>
                {stage.note && (
                  <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                    <TriangleAlert aria-hidden className="size-3 shrink-0" />
                    {stage.note}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-muted px-3 py-2">
        <div className="min-w-0 flex-1 basis-64">
          <p className="text-sm font-medium" data-next-title="">
            {step.title}
          </p>
          {step.sentence && <p className="text-xs text-muted-foreground">{step.sentence}</p>}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {step.secondary && button(step.secondary, false)}
          {step.primary && button(step.primary, true)}
        </div>
      </div>
    </section>
  )
}
