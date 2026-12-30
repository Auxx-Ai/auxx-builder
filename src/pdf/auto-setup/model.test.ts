import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest'
import { expectOrder } from '../../test-support/order'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { markupHistory } from '../commands/test-fixtures'
import { pdfDocumentErrors } from '../model/validation'
import {
  AUTO_SETUP_LABEL,
  AUTO_SETUP_NOTHING_MESSAGE,
  autoSetupAppliedText,
  autoSetupChosenRows,
  autoSetupCountsText,
  autoSetupHasWork,
  autoSetupMutation,
  autoSetupOf,
  autoSetupTooltip,
  autoSetupWorkSignature,
  loadAutoSetup,
  sameAutoSetup,
} from './model'
import { autoSetupIsNew, autoSetupSeenMemory } from './seen'
import { type AutoSetupRowDraft, defineAutoSetupStep } from './step'
import { AUTO_SETUP_STEPS } from './steps'
import { testIndex, testLabelStep } from './test-fixtures'
import { levelMergeOfferOf, levelMergeOfferText } from './level-merge-offer'
import { createProjectDocument } from '../../persistence/project-document'
import { recomputeThrottle } from './throttle'

/*
 * Auto-setup's model with test steps: the aggregation of rows into steps and counts, the row kinds'
 * default ticks, the state and the count, choosing rows, and Apply as one undo step.
 */

/** A step of fixed rows (kind `bookmarks`), writing nothing but a counter. */
const fixedStep = (drafts: AutoSetupRowDraft<null>[], written: string[] = []) =>
  defineAutoSetupStep<undefined, null>({
    kind: 'bookmarks',
    name: 'Bookmarks',
    summary: (count) => `${count} bookmarks`,
    rows: () => drafts,
    mutation: (rows) => () => {
      written.push(...rows.map((row) => row.id + (row.choice ? `=${row.choice}` : '')))
    },
  })

const draft = (
  key: string,
  kind: AutoSetupRowDraft['kind'],
  extra: Partial<AutoSetupRowDraft<null>> = {},
): AutoSetupRowDraft<null> => ({
  key,
  kind,
  pageId: 'page-1',
  current: null,
  suggestion: key,
  payload: null,
  ...extra,
})

function labelled(labels: [string, string] = ['1', '2']) {
  const document = structuredClone(markupHistory().document)
  document.pages[0].label = labels[0]
  document.pages[1].label = labels[1]
  return new PdfHistory(document)
}

describe('autoSetupOf', () => {
  it('registers each step once, in Apply order: scales before scale regions before links', () => {
    const kinds = AUTO_SETUP_STEPS.map((step) => step.kind)
    expect(new Set(kinds).size).toBe(kinds.length)
    expectOrder(kinds, [
      ['page-scales', 'scale-regions'],
      ['scale-regions', 'links'],
    ])
  })

  it('an empty setup with no steps', () => {
    const { document } = markupHistory()
    const setup = autoSetupOf({ document, index: testIndex(document) }, [])
    expect(setup).toMatchObject({ state: 'empty', count: 0, steps: [] })
    expect(autoSetupHasWork(setup)).toBe(false)
    expect(autoSetupTooltip(setup)).toBe('Nothing to set up from the drawing index')
    expect(autoSetupTooltip(null)).toBe('Reading the drawing index…')
  })

  it('aggregates rows with ids, default ticks by kind and counts', () => {
    const { document } = markupHistory()
    const step = fixedStep([
      draft('a', 'add'),
      draft('b', 'update'),
      draft('c', 'replace'),
      draft('d', 'choose', { choices: [{ id: 'x', text: 'X' }] }),
      draft('e', 'skipped', { note: 'No scale found', ticked: true }),
      draft('f', 'add', { ticked: false }),
      // A key given twice: the first row stands.
      draft('a', 'replace'),
    ])
    const setup = autoSetupOf({ document, index: testIndex(document) }, [step])
    const [only] = setup.steps
    expect(only.rows.map((row) => [row.id, row.ticked])).toEqual([
      ['bookmarks:a', true],
      ['bookmarks:b', true],
      ['bookmarks:c', false],
      ['bookmarks:d', false],
      ['bookmarks:e', false],
      ['bookmarks:f', false],
    ])
    expect(only.counts).toEqual({ add: 2, replace: 1, update: 1, choose: 1, skipped: 1 })
    expect(only.ticked).toBe(2)
    expect(only.review).toBe('table')
    expect(setup).toMatchObject({ state: 'ready', count: 1 })
    expect(autoSetupCountsText(only)).toBe('2 · 1 update · 1 to replace · 1 to choose')
    expect(autoSetupTooltip(setup)).toBe('5 bookmarks')
  })

  it('compares page counts only while indexing, the only time they are shown', () => {
    const { document } = markupHistory()
    const step = fixedStep([draft('a', 'add')])
    const ready = autoSetupOf({ document, index: testIndex(document) }, [step])
    expect(ready.state).toBe('ready')
    const moved = { indexedPages: ready.indexedPages + 1, pageCount: ready.pageCount + 1 }
    expect(sameAutoSetup(ready, { ...ready, ...moved })).toBe(true)
    const indexing = { ...ready, state: 'indexing' as const }
    expect(sameAutoSetup(indexing, { ...indexing, pageCount: ready.pageCount + 1 })).toBe(false)
    expect(sameAutoSetup(indexing, { ...indexing, indexedPages: ready.indexedPages + 1 })).toBe(
      false,
    )
    // The state itself still counts, and so does what the setup offers.
    expect(sameAutoSetup(indexing, ready)).toBe(false)
    expect(sameAutoSetup(ready, { ...ready, count: ready.count + 1 })).toBe(false)
  })

  it('says indexing while the index reads pages, with the rows read so far', () => {
    const { document } = markupHistory()
    const index = testIndex(document, [], { state: 'partial', indexedPages: 1 })
    const empty = autoSetupOf({ document, index }, [fixedStep([])])
    expect(empty.state).toBe('indexing')
    expect(autoSetupTooltip(empty)).toBe('Indexing, 1 of 2 pages')
    const running = autoSetupOf({ document, index: testIndex(document), indexing: true }, [
      fixedStep([draft('a', 'add')]),
    ])
    expect(running).toMatchObject({ state: 'indexing', count: 1 })
  })

  it('gives each step what its load returned', async () => {
    const { document } = markupHistory()
    const index = testIndex(document)
    const step = defineAutoSetupStep<string, null>({
      kind: 'links',
      name: 'Links',
      summary: (count) => `${count} links`,
      load: async () => 'S-501',
      rows: ({ data }) => [draft(data, 'add')],
      mutation: () => () => {},
    })
    const failing = defineAutoSetupStep<string, null>({
      ...step,
      kind: 'bookmarks',
      load: async () => {
        throw new Error('unreadable')
      },
      rows: ({ data }) => (data === undefined ? [] : [draft('x', 'add')]),
    })
    const data = await loadAutoSetup(document, index, {}, { steps: [step, failing] })
    const setup = autoSetupOf({ document, index, data }, [step, failing])
    expect(setup.steps.map((s) => s.rows.map((row) => row.id))).toEqual([['links:S-501'], []])
  })
})

describe('choosing rows', () => {
  const { document } = markupHistory()
  const setup = autoSetupOf({ document, index: testIndex(document) }, [
    fixedStep([
      draft('a', 'add'),
      draft('c', 'replace'),
      draft('d', 'choose', {
        choices: [
          { id: 'x', text: 'X' },
          { id: 'y', text: 'Y' },
        ],
      }),
      draft('e', 'skipped'),
    ]),
  ])
  const ids = (selection: Parameters<typeof autoSetupChosenRows>[1]) => {
    const chosen = autoSetupChosenRows(setup, selection)
    return 'refusal' in chosen ? chosen.refusal : chosen.flatMap((s) => s.rows.map((r) => r.id))
  }

  it('takes the ticked rows by default, ticks over them, and picks for choose rows', () => {
    expect(ids({})).toEqual(['bookmarks:a'])
    expect(ids({ ticks: { 'bookmarks:a': false, 'bookmarks:c': true } })).toEqual(['bookmarks:c'])
    expect(ids({ choices: { 'bookmarks:d': 'y' } })).toEqual(['bookmarks:a', 'bookmarks:d'])
    expect(ids({ ticks: { 'bookmarks:a': false } })).toBe(AUTO_SETUP_NOTHING_MESSAGE)
    expect(ids({ steps: ['labels'] })).toBe(AUTO_SETUP_NOTHING_MESSAGE)
  })

  it('takes exactly the named rows with only, and refuses unknown, skipped or unpicked rows', () => {
    expect(ids({ only: ['bookmarks:c'] })).toEqual(['bookmarks:c'])
    expect(ids({ only: ['bookmarks:z'] })).toBe('Auto-setup has no row "bookmarks:z".')
    expect(ids({ only: ['bookmarks:e'] })).toMatch(/^bookmarks:e is skipped/)
    expect(ids({ only: ['bookmarks:d'] })).toBe('Pick a candidate for bookmarks:d first.')
    expect(ids({ only: ['bookmarks:d'], choices: { 'bookmarks:d': 'q' } })).toBe(
      'bookmarks:d has no candidate "q".',
    )
  })

  it('hands the picked candidate to the step', () => {
    const written: string[] = []
    const withWrites = autoSetupOf({ document, index: testIndex(document) }, [
      fixedStep([draft('d', 'choose', { choices: [{ id: 'x', text: 'X' }] })], written),
    ])
    const plan = autoSetupMutation(withWrites, { choices: { 'bookmarks:d': 'x' } })
    if (typeof plan === 'string') throw new Error(plan)
    plan.mutate(structuredClone(document), document)
    expect(written).toEqual(['bookmarks:d=x'])
  })
})

describe('Apply', () => {
  it('writes the ticked rows of every step as one undo step labelled Auto-setup', () => {
    const history = labelled(['1', 'Cover'])
    const document = history.document
    const index = testIndex(document, [
      { pageId: 'page-1', sheetNumber: 'S-101' },
      { pageId: 'page-2', sheetNumber: 'S-102' },
    ])
    const written: string[] = []
    const steps = [testLabelStep(), fixedStep([draft('a', 'add')], written)]
    const setup = autoSetupOf({ document, index }, steps)
    expect(setup.steps[0].rows.map((row) => [row.kind, row.ticked])).toEqual([
      ['add', true],
      ['replace', false],
    ])
    expect(setup.count).toBe(2)
    const plan = autoSetupMutation(setup)
    if (typeof plan === 'string') throw new Error(plan)
    expect(autoSetupAppliedText(plan.applied)).toBe('Auto-setup: 1 label, 1 bookmarks')
    const result = runPdfCommand(history, plan.mutate, { label: AUTO_SETUP_LABEL })
    expect(result.status).toBe('committed')
    expect(history.document.pages.map((page) => page.label)).toEqual(['S-101', 'Cover'])
    expect(history.document.pages[0].autoSetup).toEqual({ step: 'labels', key: 'page-1' })
    expect(pdfDocumentErrors(history.document)).toEqual([])
    expect(written).toEqual(['bookmarks:a'])
    expect(history.undoLabel).toBe(AUTO_SETUP_LABEL)
    history.undo()
    expect(history.document.pages.map((page) => page.label)).toEqual(['1', 'Cover'])
    expect(history.canUndo).toBe(false)
  })

  it('offers an update for what it made before, and refuses whole when every step refuses', () => {
    const history = labelled()
    const sheets = [
      { pageId: 'page-1', sheetNumber: 'S-101' },
      { pageId: 'page-2', sheetNumber: 'S-102' },
    ]
    const first = autoSetupMutation(
      autoSetupOf({ document: history.document, index: testIndex(history.document, sheets) }, [
        testLabelStep(),
      ]),
    )
    if (typeof first === 'string') throw new Error(first)
    runPdfCommand(history, first.mutate, { label: AUTO_SETUP_LABEL })
    // A revision: page 1 now reads S-101A.
    const reread = testIndex(history.document, [{ ...sheets[0], sheetNumber: 'S-101A' }, sheets[1]])
    const again = autoSetupOf({ document: history.document, index: reread }, [testLabelStep()])
    expect(again.steps[0].rows.map((row) => [row.id, row.kind, row.ticked])).toEqual([
      ['labels:page-1', 'update', true],
    ])
    const refused = autoSetupOf({ document: history.document, index: reread }, [
      testLabelStep({ refuseOn: 'S-101A' }),
    ])
    const plan = autoSetupMutation(refused)
    if (typeof plan === 'string') throw new Error(plan)
    expect(runPdfCommand(history, plan.mutate, { label: AUTO_SETUP_LABEL }).status).toBe('rejected')
    expect(history.document.pages[0].label).toBe('S-101')
  })
})

describe('Apply what works (L2, SG-13)', () => {
  const sheets = [
    { pageId: 'page-1', sheetNumber: 'S-101' },
    { pageId: 'page-2', sheetNumber: 'S-102' },
  ]
  /** A bookmarks step (after labels in the registry) that may depend on the labels. */
  const after = (written: string[], dependsOn?: 'labels') =>
    defineAutoSetupStep<undefined, null>({
      ...fixedStep([draft('a', 'add')], written),
      ...(dependsOn ? { dependsOn } : {}),
      // Writes the document too, so its commit is not empty.
      mutation: (rows) => (candidate) => {
        written.push(...rows.map((row) => row.id))
        candidate.name = 'Set up'
      },
    })

  it('takes back a step that refuses, its own writes included, and applies the rest', () => {
    const history = labelled()
    const written: string[] = []
    const setup = autoSetupOf(
      { document: history.document, index: testIndex(history.document, sheets) },
      // Page 1 is labelled, then page 2 refuses: page 1's label goes back too.
      [testLabelStep({ refuseOn: 'S-102' }), after(written)],
    )
    const plan = autoSetupMutation(setup)
    if (typeof plan === 'string') throw new Error(plan)
    expect(runPdfCommand(history, plan.mutate, { label: AUTO_SETUP_LABEL }).status).toBe(
      'committed',
    )
    expect(history.document.pages.map((page) => page.label)).toEqual(['1', '2'])
    expect(written).toEqual(['bookmarks:a'])
    expect(plan.applied.map((part) => part.kind)).toEqual(['bookmarks'])
    expect(plan.skipped).toEqual([
      { kind: 'labels', name: 'Page labels', reason: 'No label S-102.' },
    ])
    expect(autoSetupAppliedText(plan.applied, plan.skipped)).toBe(
      'Auto-setup: 1 bookmarks. Skipped page labels: No label S-102.',
    )
    expect(history.undoLabel).toBe(AUTO_SETUP_LABEL)
  })

  it('skips a step whose dependency was skipped, and refuses when nothing is left', () => {
    const history = labelled()
    const written: string[] = []
    const setup = autoSetupOf(
      { document: history.document, index: testIndex(history.document, sheets) },
      [testLabelStep({ refuseOn: 'S-101' }), after(written, 'labels')],
    )
    const plan = autoSetupMutation(setup)
    if (typeof plan === 'string') throw new Error(plan)
    const result = runPdfCommand(history, plan.mutate, { label: AUTO_SETUP_LABEL })
    expect(result).toMatchObject({ status: 'rejected', errors: ['No label S-101.'] })
    expect(written).toEqual([])
    expect(plan.skipped.map((part) => [part.kind, part.reason])).toEqual([
      ['labels', 'No label S-101.'],
      ['bookmarks', 'Page labels were skipped.'],
    ])
  })

  it('skips a step whose result the store would refuse (checkView)', () => {
    const history = labelled()
    const written: string[] = []
    const setup = autoSetupOf(
      { document: history.document, index: testIndex(history.document, sheets) },
      [testLabelStep(), after(written)],
    )
    // A store that cannot change page labels (a project's sheets' frame).
    const check = (before: { pages: { label: string }[] }, now: { pages: { label: string }[] }) =>
      before.pages.some((page, i) => page.label !== now.pages[i].label)
        ? 'Page labels cannot change here.'
        : null
    const plan = autoSetupMutation(setup, {}, { check })
    if (typeof plan === 'string') throw new Error(plan)
    expect(runPdfCommand(history, plan.mutate).status).toBe('committed')
    expect(history.document.pages.map((page) => page.label)).toEqual(['1', '2'])
    expect(plan.applied.map((part) => part.kind)).toEqual(['bookmarks'])
    expect(plan.skipped[0]).toMatchObject({
      kind: 'labels',
      reason: 'Page labels cannot change here.',
    })
  })
})

describe('the autoSetup mark', () => {
  it('is validated when present', () => {
    const document = structuredClone(markupHistory().document)
    document.pages[0].autoSetup = { step: 'labels', key: 'page-1' }
    expect(pdfDocumentErrors(document)).toEqual([])
    document.pages[0].autoSetup = { step: 'nope', key: '' } as never
    expect(pdfDocumentErrors(document)).toEqual([
      'Page 1 needs the Auto-setup step that made it.',
      'Page 1 needs the key of its Auto-setup row.',
    ])
  })
})

describe('new work', () => {
  it('glows for work whose signature was not seen in this browser', () => {
    const { document } = markupHistory()
    const index = testIndex(document)
    const one = autoSetupOf({ document, index }, [fixedStep([draft('a', 'add')])])
    const two = autoSetupOf({ document, index }, [
      fixedStep([draft('a', 'add'), draft('b', 'add')]),
    ])
    const signature = autoSetupWorkSignature(one)
    expect(signature).not.toBe('')
    expect(autoSetupWorkSignature(two)).not.toBe(signature)
    const store = new Map<string, string>()
    const memory = autoSetupSeenMemory({
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => void store.set(key, value),
    })
    expect(autoSetupIsNew(one.count, signature, memory.seen('doc-1'))).toBe(true)
    memory.markSeen('doc-1', signature)
    expect(autoSetupIsNew(one.count, signature, memory.seen('doc-1'))).toBe(false)
    expect(autoSetupIsNew(two.count, autoSetupWorkSignature(two), memory.seen('doc-1'))).toBe(true)
    // Nothing ticked: no glow.
    expect(autoSetupIsNew(0, 'x', null)).toBe(false)
  })
})

describe('the split by discipline (pdf-volume-split.md, VS-3)', () => {
  const document = () => structuredClone(markupHistory().document)
  const offer = (blocked?: 'work') => ({
    projectId: 'project-1',
    groups: [
      {
        key: 'general',
        name: 'Vol 2 – General',
        discipline: 'general' as const,
        pageIds: ['page-1'],
        firstSheet: 'G-001',
        lastSheet: 'G-001',
        notes: [],
      },
      {
        key: 'mechanical',
        name: 'Vol 2 – Mechanical',
        discipline: 'mechanical' as const,
        pageIds: ['page-2'],
        firstSheet: 'M-101',
        lastSheet: 'M-101',
        notes: [],
      },
    ],
    ...(blocked && { blocked }),
  })

  it('counts as work of its own, apart from the steps and Apply', () => {
    const current = document()
    const setup = autoSetupOf({ document: current, index: testIndex(current), split: offer() }, [])
    expect(setup.split?.groups).toHaveLength(2)
    expect(setup.state).toBe('ready')
    expect(setup.count).toBe(1)
    expect(autoSetupHasWork(setup)).toBe(true)
    expect(autoSetupTooltip(setup)).toBe('2 files by discipline')
    expect(autoSetupMutation(setup)).toBe(AUTO_SETUP_NOTHING_MESSAGE)
    // New work for the glow (AS3): the split changes the signature.
    const without = autoSetupOf({ document: current, index: testIndex(current) }, [])
    expect(without.split).toBeNull()
    expect(autoSetupWorkSignature(setup)).not.toBe(autoSetupWorkSignature(without))
    expect(autoSetupIsNew(setup.count, autoSetupWorkSignature(setup), null)).toBe(true)
  })

  it('is listed but not counted when the volume carries work', () => {
    const current = document()
    const setup = autoSetupOf(
      { document: current, index: testIndex(current), split: offer('work') },
      [],
    )
    expect(setup.split?.blocked).toBe('work')
    expect(setup.count).toBe(0)
    expect(setup.state).toBe('empty')
    expect(autoSetupHasWork(setup)).toBe(false)
    expect(autoSetupWorkSignature(setup)).toBe('')
  })

  it('leads the tooltip before the steps', () => {
    const current = document()
    const setup = autoSetupOf(
      {
        document: current,
        index: testIndex(current, [{ pageId: 'page-1', sheetNumber: 'S-101' }]),
        split: offer(),
      },
      [testLabelStep()],
    )
    expect(setup.count).toBe(2)
    expect(autoSetupTooltip(setup)).toBe('2 files by discipline · 1 page labels')
  })
})

describe('levels that look like one (pdf-level-merge.md, LM3)', () => {
  it('counts as work of its own, never applied, and reads from the saved project', () => {
    const current = structuredClone(markupHistory().document)
    const project = createProjectDocument({ name: 'Tower', documentId: 'project-1' })
    project.levels = [
      {
        id: 'level-b8',
        name: 'LEVEL B8',
        order: 0,
        elevations: [{ discipline: 'structural', elevationMm: -24_100, source: 'table' }],
        status: 'confirmed',
      },
      {
        id: 'level-p8',
        name: 'LEVEL P8',
        order: 1,
        elevations: [{ discipline: 'architectural', elevationMm: -24_000, source: 'table' }],
        status: 'confirmed',
      },
    ]
    const offer = levelMergeOfferOf(project)
    expect(offer).toMatchObject({
      projectId: 'project-1',
      pairs: [{ ids: ['level-b8', 'level-p8'] }],
    })
    expect(levelMergeOfferText(offer!)).toBe('LEVEL P8 and LEVEL B8 look like the same level')
    const setup = autoSetupOf(
      { document: current, index: testIndex(current), levelMerge: offer },
      [],
    )
    expect(setup.state).toBe('ready')
    expect(setup.count).toBe(1)
    expect(autoSetupHasWork(setup)).toBe(true)
    expect(autoSetupTooltip(setup)).toBe('1 pair of levels to merge')
    expect(autoSetupMutation(setup)).toBe(AUTO_SETUP_NOTHING_MESSAGE)
    const without = autoSetupOf({ document: current, index: testIndex(current) }, [])
    expect(without.levelMerge).toBeNull()
    expect(autoSetupWorkSignature(setup)).not.toBe(autoSetupWorkSignature(without))
    // Dismissed: no offer.
    project.dismissedLevelMerges = [['level-b8', 'level-p8']]
    expect(levelMergeOfferOf(project)).toBeNull()
  })
})

describe('throttle', () => {
  describe('recomputeThrottle', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('runs the first request at once and joins requests while one waits', () => {
      const run = vi.fn()
      const throttle = recomputeThrottle(run, 250)
      throttle.schedule()
      throttle.schedule()
      vi.advanceTimersByTime(0)
      expect(run).toHaveBeenCalledTimes(1)
      throttle.schedule()
      vi.advanceTimersByTime(100)
      expect(run).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(150)
      expect(run).toHaveBeenCalledTimes(2)
    })

    // Regression: StrictMode's unmount and mount cancelled the waiting run but left it marked as
    // waiting, so no later request ever ran and Auto-setup stayed disabled with nothing read.
    it('schedules again after cancel', () => {
      const run = vi.fn()
      const throttle = recomputeThrottle(run, 250)
      throttle.schedule()
      throttle.cancel()
      throttle.schedule()
      vi.advanceTimersByTime(0)
      expect(run).toHaveBeenCalledTimes(1)
    })
  })
})
