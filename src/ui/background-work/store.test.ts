/**
 * The background work card's store and rules: phases and what is saved, the pop-out, the ending,
 * the title, the rows' order, the toasts' lift.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FLOATING_FADE_MS } from '../floating/motion'
import { createIntakeJobs, type IntakeJobs } from '../project-intake/intake-progress'
import {
  backgroundCancels,
  backgroundDiscard,
  backgroundPopsOut,
  backgroundRows,
  backgroundShare,
  backgroundTitle,
  backgroundToastLift,
  backgroundTooltip,
  type BackgroundRow,
  DOCKED_CHECK_MS,
  inArrivalOrder,
  PANEL_LINGER_MS,
} from './rows'
import { createBackgroundWork } from './store'

const row = (over: Partial<BackgroundRow> = {}): BackgroundRow => ({
  id: 'comparing',
  kind: 'comparing',
  state: 'running',
  label: 'Comparing revisions',
  line: 'Comparing: 1 of 2',
  share: 0.5,
  timeLeft: null,
  quiet: true,
  ...over,
})

const summary = {
  volumeDocumentId: 'v',
  kind: 'drawings' as const,
  files: 1,
  sheets: { added: 1, revised: 0, unchanged: 0 },
}

function setup(saved: string | null = null) {
  const held = new Map<string, string>(saved ? [['auxx:background-work-dock', saved]] : [])
  const storage = {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
  }
  const jobs: IntakeJobs = createIntakeJobs(
    (() => {
      let id = 0
      return () => `job-${++id}`
    })(),
    (run) => run(),
  )
  const store = createBackgroundWork({ jobs, storage, now: () => 0 })
  return { jobs, store, held }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('phases (FLT3, FLT9)', () => {
  it('flies in and out, saving only where a flight ends', () => {
    const { jobs, store, held } = setup()
    jobs.add('p', 'A.pdf')
    expect(store.snapshot().phase).toBe('floating')
    store.dock()
    expect(store.snapshot().phase).toBe('docking')
    expect(held.get('auxx:background-work-dock')).toBe('docked')
    store.settle()
    expect(store.snapshot().phase).toBe('docked')
    store.undock()
    expect(store.snapshot().phase).toBe('undocking')
    expect(held.get('auxx:background-work-dock')).toBe('floating')
    store.settle()
    expect(store.snapshot().phase).toBe('floating')
    // Safe to call twice.
    store.settle()
    expect(store.snapshot().phase).toBe('floating')
  })

  it('keeps a saved dock through a reload, with nothing listed yet', () => {
    const { jobs, store, held } = setup('docked')
    expect(store.snapshot().phase).toBe('docked')
    expect(store.snapshot().rows).toEqual([])
    // A resumed drop's rows are quiet: it stays docked.
    jobs.add('p', 'A.pdf', { quiet: true })
    expect(store.snapshot().phase).toBe('docked')
    expect(held.get('auxx:background-work-dock')).toBe('docked')
  })

  it('a resume row keeps a saved dock (FLT9)', () => {
    const { store } = setup('docked')
    store.setRow(row({ id: 'resume', kind: 'resume', line: 'Resuming 2 PDFs…', share: null }))
    expect(store.snapshot().phase).toBe('docked')
    store.setRow(row())
    expect(store.snapshot().phase).toBe('docked')
  })

  it('a saved dock whose work ended before the reload is void: comparing opens by itself (FLT12)', () => {
    const { store, held } = setup('docked')
    store.setRow(row())
    expect(store.snapshot().phase).toBe('floating')
    expect(held.get('auxx:background-work-dock')).toBe('floating')
    expect(setup('docked').store.snapshot().phase).toBe('docked')
  })

  it('a new drop after such a reload floats at once, with no flight', () => {
    const { jobs, store } = setup('docked')
    jobs.add('p', 'A.pdf')
    expect(store.snapshot().phase).toBe('floating')
  })

  it('floats again when the list empties, and a new session floats', () => {
    const { jobs, store, held } = setup('docked')
    const id = jobs.add('p', 'A.pdf', { quiet: true })
    jobs.fail(id, 'Cancelled.', true)
    vi.advanceTimersByTime(DOCKED_CHECK_MS)
    expect(store.snapshot().rows).toEqual([])
    expect(store.snapshot().phase).toBe('floating')
    expect(held.get('auxx:background-work-dock')).toBe('floating')
    expect(setup().store.snapshot().phase).toBe('floating')
  })
})

describe('pop-out (FLT8)', () => {
  it('stays docked through ordinary progress', () => {
    const { jobs, store } = setup()
    const id = jobs.add('p', 'A.pdf')
    store.dock()
    store.settle()
    jobs.progress(id, { stage: 'indexing', done: 1, total: 2 })
    jobs.finish(id, summary)
    store.setRow(row())
    expect(store.snapshot().phase).toBe('docked')
  })

  it('pops out for a new drop and for a failure', () => {
    const dropped = setup()
    dropped.jobs.add('p', 'A.pdf')
    dropped.store.dock()
    dropped.store.settle()
    dropped.jobs.add('p', 'B.pdf')
    expect(dropped.store.snapshot().phase).toBe('undocking')

    const failing = setup()
    const id = failing.jobs.add('p', 'A.pdf')
    failing.store.dock()
    failing.store.settle()
    failing.jobs.fail(id, 'No room.')
    expect(failing.store.snapshot().phase).toBe('undocking')
    expect(failing.store.snapshot().attention).toBe(true)
  })

  it('does not pop out again for a failure seen before docking; a comparing warning only dots', () => {
    const { jobs, store } = setup()
    const failed = jobs.add('p', 'A.pdf')
    jobs.fail(failed, 'No room.')
    jobs.add('p', 'B.pdf')
    store.dock()
    store.settle()
    expect(store.snapshot().phase).toBe('docked')
    store.setRow(row({ state: 'attention', share: null }))
    expect(store.snapshot().phase).toBe('docked')
    expect(store.snapshot().attention).toBe(true)
  })

  it('a failure during the docking flight pops out once it lands', () => {
    const { jobs, store } = setup()
    const id = jobs.add('p', 'A.pdf')
    store.dock()
    jobs.fail(id, 'No room.')
    expect(store.snapshot().phase).toBe('docking')
    store.settle()
    expect(store.snapshot().phase).toBe('undocking')
    store.settle()
    expect(store.snapshot().phase).toBe('floating')
    expect(store.snapshot().bobs).toBe(0)
  })

  it('a failure during the flight out bobs once it lands', () => {
    const { jobs, store } = setup()
    const id = jobs.add('p', 'A.pdf')
    store.dock()
    store.settle()
    store.undock()
    jobs.fail(id, 'No room.')
    expect(store.snapshot().bobs).toBe(0)
    store.settle()
    expect(store.snapshot().phase).toBe('floating')
    expect(store.snapshot().bobs).toBe(1)
  })

  it('an old failure a resume lists again neither pops out nor bobs; a new one does', () => {
    const docked = setup('docked')
    docked.store.setRow(row({ id: 'resume', kind: 'resume', share: null }))
    docked.jobs.add('p', 'Old.pdf', {
      quiet: true,
      ended: { status: 'failed', message: 'No room.' },
    })
    const running = docked.jobs.add('p', 'B.pdf', { quiet: true })
    expect(docked.store.snapshot().phase).toBe('docked')
    expect(docked.store.snapshot().attention).toBe(true)
    docked.jobs.fail(running, 'No room.')
    expect(docked.store.snapshot().phase).toBe('undocking')

    const floating = setup()
    floating.jobs.add('p', 'Old.pdf', {
      quiet: true,
      ended: { status: 'failed', message: 'No room.' },
    })
    expect(floating.store.snapshot().bobs).toBe(0)
  })

  it('reads the rule alone', () => {
    const rows = [row({ id: 'a', quiet: false })]
    expect(backgroundPopsOut(rows, new Set(['a']), new Set())).toBe(false)
    expect(backgroundPopsOut(rows, new Set(), new Set())).toBe(true)
    expect(backgroundPopsOut(rows, null, new Set())).toBe(true)
    expect(backgroundPopsOut([row({ id: 'a' })], null, new Set())).toBe(false)
    const failed = [row({ id: 'a', state: 'failed' })]
    expect(backgroundPopsOut(failed, new Set(['a']), new Set())).toBe(true)
    expect(backgroundPopsOut(failed, new Set(['a']), new Set(['a']))).toBe(false)
  })
})

describe('the trash (FLT28)', () => {
  const job = (
    status: 'waiting' | 'running' | 'done' | 'failed',
    createdIssueId: string | null,
  ) => ({
    status,
    projectId: 'p',
    createdIssueId,
  })

  it('cancels while a PDF is not in yet, also beside one that landed', () => {
    expect(backgroundDiscard([job('waiting', null)], [])).toEqual({ kind: 'cancel', of: 'sheets' })
    expect(backgroundDiscard([job('done', 'i'), job('running', null)], [])).toEqual({
      kind: 'cancel',
      of: 'sheets',
    })
  })

  it('cancels a resume by its row', () => {
    const action = { label: 'Cancel', run: () => {}, cancels: true }
    expect(
      backgroundDiscard([job('done', 'i')], [row({ kind: 'resume', actions: [action] })]),
    ).toEqual({
      kind: 'cancel',
      of: 'sheets',
    })
  })

  it('cancels Revit files by their rows, waiting ones first, and says when the work is mixed', () => {
    const ran: string[] = []
    const cancel = (id: string, place: 'steps' | 'remove') => ({
      label: 'Cancel',
      run: () => void ran.push(id),
      cancels: true,
      place,
    })
    const rows = [
      row({ id: 'a', kind: 'revit-import', actions: [cancel('a', 'steps')] }),
      row({
        id: 'b',
        kind: 'revit-import',
        state: 'waiting',
        actions: [{ label: 'Open', run: () => void ran.push('open') }, cancel('b', 'remove')],
      }),
    ]
    expect(backgroundDiscard([], rows)).toEqual({ kind: 'cancel', of: 'revit' })
    expect(backgroundDiscard([job('done', 'i')], rows)).toEqual({ kind: 'cancel', of: 'revit' })
    expect(backgroundDiscard([job('running', null)], rows)).toEqual({ kind: 'cancel', of: 'mixed' })
    for (const action of backgroundCancels(rows)) action.run()
    expect(ran).toEqual(['b', 'a'])
  })

  it('removes the added sheets once they are in (SF1), the after-work running or not', () => {
    expect(backgroundDiscard([job('done', 'i')], [])).toEqual({
      kind: 'remove',
      projectId: 'p',
      issueId: 'i',
    })
    expect(backgroundDiscard([job('done', 'i'), job('done', 'i')], [])).toEqual({
      kind: 'remove',
      projectId: 'p',
      issueId: 'i',
    })
  })

  it('leaves several issues to their rows, and offers nothing with nothing to take back', () => {
    expect(backgroundDiscard([job('done', 'i'), job('done', 'j')], [])).toBeNull()
    expect(backgroundDiscard([job('failed', null)], [])).toBeNull()
    const fix = { label: 'Fix…', run: () => {} }
    expect(backgroundDiscard([], [row({ actions: [fix] })])).toBeNull()
  })
})

describe('ending (FLT16, FLT25, FLT26)', () => {
  it('closes after the linger when floating with all done, clearing what ended', () => {
    const { jobs, store } = setup()
    const id = jobs.add('p', 'A.pdf')
    jobs.finish(id, summary)
    expect(store.snapshot().ending).toBe('finished')
    vi.advanceTimersByTime(PANEL_LINGER_MS - 1)
    expect(store.snapshot().closing).toBe(false)
    vi.advanceTimersByTime(1)
    expect(store.snapshot().closing).toBe(true)
    vi.advanceTimersByTime(FLOATING_FADE_MS)
    expect(store.snapshot().rows).toEqual([])
    expect(jobs.snapshot()).toEqual([])
  })

  it('does not close while after-work runs', () => {
    const { jobs, store } = setup()
    const id = jobs.add('p', 'A.pdf')
    jobs.finish(id, summary)
    jobs.linking(id)
    vi.advanceTimersByTime(PANEL_LINGER_MS * 2)
    expect(store.snapshot().rows).toHaveLength(1)
    expect(store.snapshot().title).toBe('Adding sheets')
    jobs.linked(id, { linked: 1, choose: 0 })
    expect(store.snapshot().title).toBe('Sheets added')
    vi.advanceTimersByTime(PANEL_LINGER_MS + FLOATING_FADE_MS)
    expect(store.snapshot().rows).toEqual([])
  })

  it('a new drop during the linger or the fade keeps the card', () => {
    const { jobs, store } = setup()
    jobs.finish(jobs.add('p', 'A.pdf'), summary)
    vi.advanceTimersByTime(PANEL_LINGER_MS)
    expect(store.snapshot().closing).toBe(true)
    jobs.add('p', 'B.pdf')
    expect(store.snapshot().closing).toBe(false)
    vi.advanceTimersByTime(PANEL_LINGER_MS * 2)
    expect(store.snapshot().rows).toHaveLength(2)
  })

  it('shows a docked check for a few seconds, then goes', () => {
    const { jobs, store } = setup()
    const id = jobs.add('p', 'A.pdf')
    store.dock()
    store.settle()
    jobs.finish(id, summary)
    expect(store.snapshot().phase).toBe('docked')
    expect(store.snapshot().ending).toBe('finished')
    vi.advanceTimersByTime(DOCKED_CHECK_MS)
    expect(store.snapshot().rows).toEqual([])
  })

  it('a failure stays until closed, and bobs once while floating', () => {
    const { jobs, store } = setup()
    const id = jobs.add('p', 'A.pdf')
    expect(store.snapshot().bobs).toBe(0)
    jobs.fail(id, 'No room.')
    expect(store.snapshot().bobs).toBe(1)
    expect(store.snapshot().title).toBe('Sheets not added')
    vi.advanceTimersByTime(PANEL_LINGER_MS * 3)
    expect(store.snapshot().rows).toHaveLength(1)
    expect(store.snapshot().bobs).toBe(1)
    store.close()
    vi.advanceTimersByTime(FLOATING_FADE_MS)
    expect(store.snapshot().rows).toEqual([])
  })

  it('a comparing result with sheets to check stays, docked with its dot', () => {
    const { store } = setup()
    store.setRow(row())
    store.dock()
    store.settle()
    store.setRow(row({ state: 'attention', line: '6 aligned; 1 to check.', share: null }))
    expect(store.snapshot().ending).toBe('attention')
    vi.advanceTimersByTime(DOCKED_CHECK_MS * 5)
    expect(store.snapshot().rows).toHaveLength(1)
    expect(store.snapshot().attention).toBe(true)
  })

  it('a done row with stay keeps the card open until closed, floating or docked', () => {
    const { store } = setup()
    const stayed = row({
      id: 'revit-1',
      kind: 'revit-import',
      state: 'done',
      line: 'Imported',
      share: null,
      stay: true,
    })
    store.setRow(stayed)
    expect(store.snapshot().ending).toBe('finished')
    expect(store.snapshot().attention).toBe(false)
    vi.advanceTimersByTime(PANEL_LINGER_MS * 3)
    expect(store.snapshot().rows).toHaveLength(1)
    store.dock()
    store.settle()
    vi.advanceTimersByTime(DOCKED_CHECK_MS * 5)
    expect(store.snapshot().rows).toHaveLength(1)
    store.undock()
    store.settle()
    store.close()
    vi.advanceTimersByTime(FLOATING_FADE_MS)
    expect(store.snapshot().rows).toEqual([])
  })

  it('a comparing run with no intake opens the card, its result ends the row in place', () => {
    const { store } = setup()
    store.setRow(row())
    expect(store.snapshot().rows.map((each) => each.kind)).toEqual(['comparing'])
    expect(store.snapshot().title).toBe('Comparing revisions')
    store.setRow(row({ state: 'done', line: 'Aligned.', share: null }))
    expect(store.snapshot().rows).toHaveLength(1)
    expect(store.snapshot().title).toBe('Revisions compared')
    vi.advanceTimersByTime(PANEL_LINGER_MS + FLOATING_FADE_MS)
    expect(store.snapshot().rows).toEqual([])
  })
})

describe('rows waiting their turn (BRI4)', () => {
  const file = (id: string, state: BackgroundRow['state']) =>
    row({ id, kind: 'revit-import', state, share: null, quiet: false })

  it('keep the card open and outlive its clearing', () => {
    const { store } = setup()
    store.setRow(file('a', 'done'))
    store.close()
    store.setRow(file('b', 'waiting'))
    expect(store.snapshot().closing).toBe(false)
    expect(store.snapshot().ending).toBe('running')
    vi.advanceTimersByTime(PANEL_LINGER_MS * 2)
    expect(store.snapshot().rows).toHaveLength(2)
    store.close()
    vi.advanceTimersByTime(FLOATING_FADE_MS)
    expect(store.snapshot().rows.map((each) => each.id)).toEqual(['b'])
  })

  it('leave the ring to the running ones', () => {
    const waiting = { ...file('b', 'waiting'), share: 0 }
    expect(backgroundShare([row({ share: 0.6 }), waiting])).toBeCloseTo(0.6)
  })

  it('tell a second failure after Try again', () => {
    const { store } = setup()
    store.setRow(file('a', 'failed'))
    expect(store.snapshot().bobs).toBe(1)
    store.setRow(file('a', 'waiting'))
    store.dock()
    store.settle()
    store.setRow(file('a', 'failed'))
    expect(store.snapshot().phase).toBe('undocking')
  })
})

describe('title (FLT13)', () => {
  const one = (over: Partial<BackgroundRow>) => [row(over)]
  it('names comparing with no intake, how it runs and how it ended', () => {
    expect(backgroundTitle([], one({}))).toBe('Comparing revisions')
    expect(backgroundTitle([], one({ state: 'done' }))).toBe('Revisions compared')
    expect(backgroundTitle([], one({ state: 'attention' }))).toBe(
      'Revisions compared; sheets to check',
    )
  })

  it('counts Revit files, and is general beside other work', () => {
    const files = (...states: BackgroundRow['state'][]) =>
      states.map((state) => ({ kind: 'revit-import', state }))
    const cases: [Pick<BackgroundRow, 'kind' | 'state'>[], string][] = [
      [files('running'), 'Importing Revit file'],
      [files('waiting'), 'Importing Revit file'],
      [files('running', 'waiting', 'waiting'), 'Importing 3 Revit files'],
      [files('done', 'failed', 'running'), 'Importing 3 Revit files · 2 done'],
      [files('done', 'cancelled'), 'Revit import'],
      [files('attention', 'done'), 'Revit import · 1 needs a look'],
      [files('attention', 'failed'), 'Revit import · 2 need a look'],
      [[{ kind: 'ifc-import', state: 'running' }], 'Importing IFC file'],
      [
        [...files('running'), { kind: 'ifc-import', state: 'waiting' }],
        'Working in the background',
      ],
      [[...files('waiting'), row({ state: 'done' })], 'Working in the background'],
      [[...files('done'), row({ state: 'attention' })], 'Finished; some to check'],
      [[...files('done'), row({ state: 'done' })], 'Finished'],
    ]
    for (const [rows, title] of cases) expect(backgroundTitle([], rows), title).toBe(title)
  })

  it('says it on the compact face and in the tooltip, which read the title', () => {
    const { store } = setup()
    store.setRow(row({ line: null }))
    expect(store.snapshot().title).toBe('Comparing revisions')
    expect(store.snapshot().tooltip).toBe('Comparing revisions')
  })

  it('stays the intake’s with a job, comparing counting as work', () => {
    const { jobs, store } = setup()
    jobs.finish(jobs.add('p', 'A.pdf'), summary)
    store.setRow(row())
    expect(store.snapshot().title).toBe('Adding sheets')
    expect(backgroundTitle([], [row({ kind: 'resume' })])).toBe('Adding sheets')
  })
})

describe('rail form', () => {
  it('follows the rails drawn', () => {
    const { store } = setup()
    expect(store.snapshot().rail).toBe(false)
    const stop = store.registerRail()
    expect(store.snapshot().rail).toBe(true)
    stop()
    expect(store.snapshot().rail).toBe(false)
  })
})

describe('rows (FLT12, FLT14, FLT23)', () => {
  it('leaves a running comparing row out while an intake row says the same (WO10)', () => {
    const jobs = createIntakeJobs(
      () => 'a',
      (run) => run(),
    )
    jobs.finish(jobs.add('p', 'A.pdf'), summary)
    jobs.afterWork('a', { compare: { done: 1, total: 3, with: null } })
    expect(backgroundRows(jobs.snapshot(), [row()]).map((each) => each.kind)).toEqual(['intake'])
    // Its result shows.
    expect(
      backgroundRows(jobs.snapshot(), [row({ state: 'done' })]).map((each) => each.kind),
    ).toEqual(['intake', 'comparing'])
  })

  it('keeps rows in the order they came', () => {
    const first = inArrivalOrder([row({ id: 'b' }), row({ id: 'a' })], [])
    expect(first.seen).toEqual(['b', 'a'])
    const later = inArrivalOrder([row({ id: 'c' }), row({ id: 'a' }), row({ id: 'b' })], first.seen)
    expect(later.rows.map((each) => each.id)).toEqual(['b', 'a', 'c'])
    expect(inArrivalOrder([row({ id: 'c' })], later.seen).seen).toEqual(['c'])
  })

  it('takes the ring from the running rows that know their share', () => {
    expect(backgroundShare([row({ share: 0.2 }), row({ share: 0.6 })])).toBeCloseTo(0.4)
    expect(backgroundShare([row({ share: null })])).toBeNull()
    expect(backgroundShare([row({ state: 'done', share: 1 })])).toBeNull()
  })

  it('says the lent line and the time left in the tooltip', () => {
    const left = row({ timeLeft: 'About 2 min left' })
    expect(backgroundTooltip([left], 'Adding sheets', 'Indexing 1 of 2 sheets')).toBe(
      'Indexing 1 of 2 sheets · About 2 min left',
    )
    expect(backgroundTooltip([left], 'Adding sheets', null)).toBe(
      'Comparing: 1 of 2 · About 2 min left',
    )
    expect(backgroundTooltip([row({ state: 'done' })], 'Sheets added', null)).toBe('Sheets added')
  })
})

describe('toast lift (FLT20)', () => {
  const window = { width: 1400, height: 900 }
  it('lifts above a card in the bottom-right toast area', () => {
    expect(backgroundToastLift({ left: 1036, top: 688, width: 352, height: 200 }, window)).toBe(220)
  })
  it('stays at the default elsewhere', () => {
    expect(backgroundToastLift({ left: 12, top: 688, width: 352, height: 200 }, window)).toBeNull()
    expect(
      backgroundToastLift({ left: 1036, top: 100, width: 352, height: 200 }, window),
    ).toBeNull()
  })
  it('publishes changes only', () => {
    const { store } = setup()
    const heard = vi.fn()
    store.subscribeToastLift(heard)
    store.setCardBox({ left: 1036, top: 688, width: 352, height: 200 }, window)
    store.setCardBox({ left: 1036, top: 688, width: 352, height: 200 }, window)
    expect(store.toastLift()).toBe(220)
    expect(heard).toHaveBeenCalledTimes(1)
    store.setCardBox(null, window)
    expect(store.toastLift()).toBeNull()
  })
})
