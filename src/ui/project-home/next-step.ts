/**
 * The Next step card's model: pure. Four stages, Drawings, Template, Takeoff and Estimate, each
 * read from what is in the project, its takeoff and its estimates, so nothing is saved but Hide.
 * The current stage is the first not done (NS3); work that only sometimes exists is a chip (NS4).
 */
import {
  TAKEOFF_UNSORTED_ELEMENT,
  type TakeoffConditionStanding,
  type TakeoffElement,
} from '../../takeoff/contract/reader'
import { browserStorage, readStored, writeStored } from '../preference-storage'

export type NextStageId = 'drawings' | 'template' | 'takeoff' | 'estimate'

/** What a stage, a chip or the card's buttons do; the card maps each to its place. */
export type NextAction =
  | { kind: 'add-drawings' }
  | { kind: 'open-sheets' }
  | { kind: 'choose-template' }
  | { kind: 'open-takeoff' }
  | { kind: 'sort' }
  | { kind: 'levels' }
  | { kind: 'new-estimate' }
  | { kind: 'open-estimate'; estimateId: string }

export interface NextButton {
  label: string
  action: NextAction
}

export interface NextStage {
  id: NextStageId
  label: string
  /** The second line: what the stage holds now. */
  detail: string
  /** NS13: a third, quiet line (a composite labor rate). */
  note?: string
  done: boolean
  current: boolean
  /** NS11: where a click on the stage goes. */
  action: NextAction
}

export interface NextChip {
  id: 'levels' | 'sort' | 'changes'
  label: string
  action: NextAction
}

export interface NextStepEstimate {
  id: string
  /** The live total, else the one saved in its header; absent before either is known. */
  total?: number
  currency?: string
  pendingChanges: number
  frozen: boolean
  compositeRate: boolean
}

/** The conditions with takeoff, each once; `unsorted` and `priced` are among them. */
export interface NextStepTakeoff {
  conditions: number
  unsorted: number
  priced: number
}

/** What the card reads. */
export interface NextStepFacts {
  sheets: number
  /**
   * The project's saved level list: how many levels it holds, and how many of them are not
   * confirmed. What the drawing index proposes is read by a worker of the PDF app and saved only
   * once a person keeps it, so the card cannot count proposals; it asks for a confirmed list.
   */
  levels: { saved: number; unconfirmed: number }
  /** The names of the takeoff templates applied, in the project's order. */
  templates: readonly string[]
  /** Null while the takeoff is being read; zeros where it cannot be. */
  takeoff: NextStepTakeoff | null
  estimates: readonly NextStepEstimate[]
}

export interface NextStep {
  stages: NextStage[]
  chips: NextChip[]
  /** The card's heading: "Next: template", or "All set". */
  heading: string
  /** The current stage's title and sentence, or the closing line when every stage is done. */
  title: string
  sentence: string
  primary?: NextButton
  secondary?: NextButton
  /** The current stage waits on the takeoff's read: the card shows no button yet. */
  reading: boolean
}

type SummaryElements = readonly Pick<TakeoffElement, 'id' | 'standing'>[]

/** The conditions with takeoff of `summary`, each once though it shows on several tabs. */
export function takeoffCounts(summary: { elements: SummaryElements }): NextStepTakeoff {
  const conditions = new Map<string, { priced: boolean; unsorted: boolean }>()
  for (const { id, standing } of summary.elements)
    for (const {
      scopeId,
      conditionId,
      priced,
    } of standing as readonly TakeoffConditionStanding[]) {
      const key = `${scopeId}\n${conditionId}`
      const held = conditions.get(key)
      conditions.set(key, {
        priced: priced || !!held?.priced,
        unsorted: id === TAKEOFF_UNSORTED_ELEMENT || !!held?.unsorted,
      })
    }
  const all = [...conditions.values()]
  return {
    conditions: all.length,
    unsorted: all.filter((one) => one.unsorted).length,
    priced: all.filter((one) => one.priced).length,
  }
}

/** The takeoff of a project whose takeoff cannot be read (no sheets, or nothing lends the reader). */
export const NO_TAKEOFF: NextStepTakeoff = Object.freeze({ conditions: 0, unsorted: 0, priced: 0 })

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const STAGE_LABELS: Record<NextStageId, string> = {
  drawings: 'Drawings',
  template: 'Template',
  takeoff: 'Takeoff',
  estimate: 'Estimate',
}

/**
 * The card for `facts`. `money` formats an estimate's total (the card lends `formatMoney`, so this
 * file reads no component).
 */
export function nextStep(
  facts: NextStepFacts,
  money: (total: number, currency?: string) => string = (total) => String(total),
): NextStep {
  const { sheets, levels, templates, estimates } = facts
  const takeoff = facts.takeoff ?? NO_TAKEOFF
  const applied = templates.length > 0
  const drawn = takeoff.conditions > 0
  // NS5 and "Template-free projects": with no template, conditions have no family to be sorted
  // into, so they neither hold the Takeoff stage back nor raise the sort chip.
  const toSort = applied ? takeoff.unsorted : 0
  const pending = estimates.reduce((sum, one) => sum + one.pendingChanges, 0)
  const frozen = estimates.some((one) => one.frozen)
  const withChanges = [...estimates].sort((a, b) => b.pendingChanges - a.pendingChanges)[0]
  const first = withChanges && withChanges.pendingChanges > 0 ? withChanges : estimates[0]
  const openEstimate: NextAction = first
    ? { kind: 'open-estimate', estimateId: first.id }
    : { kind: 'new-estimate' }
  const sheetsOrAdd: NextAction = sheets ? { kind: 'open-sheets' } : { kind: 'add-drawings' }

  const done: Record<NextStageId, boolean> = {
    drawings: sheets > 0,
    template: applied || drawn,
    takeoff: drawn && toSort === 0,
    estimate: frozen && pending === 0,
  }
  const order: NextStageId[] = ['drawings', 'template', 'takeoff', 'estimate']
  const current = order.find((id) => !done[id]) ?? null

  const lone = estimates.length === 1 ? estimates[0] : undefined
  const detail: Record<NextStageId, string> = {
    drawings: sheets ? count(sheets, 'sheet') : 'None yet',
    template: applied
      ? templates.length === 1
        ? templates[0]!
        : count(templates.length, 'template')
      : drawn
        ? 'No template'
        : 'Not chosen',
    takeoff: drawn ? count(takeoff.conditions, 'condition') : 'Not started',
    estimate: !estimates.length
      ? 'Made when takeoff is priced'
      : lone
        ? `${lone.total === undefined ? 'No total yet' : money(lone.total, lone.currency)} · ${lone.frozen ? 'Frozen' : 'Live'}`
        : count(estimates.length, 'estimate'),
  }
  const action: Record<NextStageId, NextAction> = {
    drawings: sheetsOrAdd,
    template: { kind: 'choose-template' },
    takeoff: sheets ? { kind: 'open-takeoff' } : { kind: 'add-drawings' },
    estimate: openEstimate,
  }
  const stages = order.map((id): NextStage => {
    const composite = id === 'estimate' && estimates.some((one) => one.compositeRate)
    return {
      id,
      label: STAGE_LABELS[id],
      detail: detail[id],
      ...(composite ? { note: 'Composite labor rate' } : {}),
      done: done[id],
      current: id === current,
      action: action[id],
    }
  })

  const chips: NextChip[] = []
  // With drawings in, until the project's level list is confirmed: the levels the drawings name
  // wait on the Levels page, where they are read.
  if (sheets > 0 && (levels.saved === 0 || levels.unconfirmed > 0))
    chips.push({
      id: 'levels',
      label: levels.unconfirmed
        ? `${count(levels.unconfirmed, 'level')} to confirm`
        : 'Confirm levels',
      action: { kind: 'levels' },
    })
  if (toSort > 0 && current !== 'takeoff')
    chips.push({
      id: 'sort',
      label: `${count(toSort, 'condition')} to sort`,
      action: { kind: 'sort' },
    })
  if (pending > 0 && current !== 'estimate')
    chips.push({ id: 'changes', label: count(pending, 'source change'), action: openEstimate })

  const heading = current ? `Next: ${STAGE_LABELS[current].toLowerCase()}` : 'All set'
  // The Template and Takeoff stages turn on the takeoff, so they say nothing until it is read.
  const reading =
    facts.takeoff === null &&
    sheets > 0 &&
    ((current === 'template' && !applied) || current === 'takeoff')
  const body = reading
    ? { title: 'Reading the takeoff…', sentence: '' }
    : current
      ? currentBody(current, { toSort, takeoff, estimates, pending, openEstimate })
      : {
          title: 'Estimate frozen',
          sentence: 'Takeoff changes now wait in Review. Make the proposal in the estimate.',
          secondary: { label: 'Open estimate', action: openEstimate },
        }
  return { stages, chips, heading, reading, ...body }
}

type Body = Pick<NextStep, 'title' | 'sentence' | 'primary' | 'secondary'>

function currentBody(
  current: NextStageId,
  given: {
    toSort: number
    takeoff: NextStepTakeoff
    estimates: readonly NextStepEstimate[]
    pending: number
    openEstimate: NextAction
  },
): Body {
  const { toSort, takeoff, estimates, pending, openEstimate } = given
  switch (current) {
    case 'drawings':
      return {
        title: 'Add your drawings',
        sentence:
          'Add the PDF set, or drop it on this page. Auxx splits it into sheets and reads the sheet index, scales and levels.',
        primary: { label: 'Add drawings…', action: { kind: 'add-drawings' } },
      }
    case 'template':
      return {
        title: 'Choose what you estimate',
        sentence:
          'A template gives you ready families to draw with, and prices them. You can change it later.',
        primary: { label: 'Choose a template…', action: { kind: 'choose-template' } },
        secondary: { label: 'Start without one', action: { kind: 'open-sheets' } },
      }
    case 'takeoff':
      return toSort
        ? {
            title: `Sort ${count(toSort, 'condition')}`,
            sentence:
              'These were drawn outside a family. Move them into one and they are priced as it is.',
            primary: { label: 'Sort conditions', action: { kind: 'sort' } },
          }
        : {
            title: 'Start the takeoff',
            sentence:
              'Open a sheet and draw. What you draw in a priced family becomes a line in the estimate by itself.',
            primary: { label: 'Open sheets', action: { kind: 'open-sheets' } },
          }
    case 'estimate': {
      if (!estimates.length)
        return {
          title: 'Start the estimate',
          sentence: takeoff.priced
            ? 'An estimate is made when priced takeoff is drawn on. Or start one now.'
            : 'None of the takeoff is priced yet. Start an estimate and bind the takeoff to its cost book.',
          primary: { label: 'New estimate', action: { kind: 'new-estimate' } },
        }
      if (pending)
        return {
          title: `Review ${count(pending, 'source change')}`,
          sentence:
            'The takeoff or a cost book changed. Nothing moves in the estimate until you accept.',
          primary: { label: 'Review changes', action: openEstimate },
        }
      if (!estimates.some((one) => !!one.total))
        return {
          title: 'Price the takeoff',
          sentence:
            'Price takeoff from this estimate’s cost book and its quantities come in as you draw.',
          primary: { label: 'Open estimate', action: openEstimate },
        }
      return {
        title: 'Check the totals, then freeze a revision',
        sentence: 'Freeze when you submit the estimate. Later takeoff changes then wait in Review.',
        primary: { label: 'Open estimate', action: openEstimate },
      }
    }
  }
}

// ── Hide (NS9) ───────────────────────────────────────────────────────────────

/**
 * A key of its own: the setup card's dismissal (WB76, `auxx-project-setup-dismissed`) is not read,
 * since that card was a setup guide put away for good and this one is the project's flow (NS10).
 */
const HIDDEN_KEY = 'auxx-project-next-step-hidden'

type Stored = Pick<Storage, 'getItem' | 'setItem'>

/** Whether a person hid project `projectId`'s card, in this browser. */
export const nextStepHidden = (projectId: string, storage: Stored = browserStorage()): boolean =>
  readStored(
    storage,
    `${HIDDEN_KEY}:${projectId}`,
    (raw) => raw === '1',
    () => false,
  )

export const setNextStepHidden = (
  projectId: string,
  hidden: boolean,
  storage: Stored = browserStorage(),
): void => writeStored(storage, `${HIDDEN_KEY}:${projectId}`, () => (hidden ? '1' : '0'))
