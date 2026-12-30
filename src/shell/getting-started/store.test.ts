import { Rocket } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerGettingStarted } from './catalog'
import {
  GETTING_STARTED_KEY,
  askOpenSample,
  completeAllGettingStarted,
  createGettingStartedStore,
  noteGettingStartedAction,
  onSampleRequest,
  openSample,
  parseGettingStarted,
  sampleOpening,
  showGettingStarted,
  showGettingStartedOnOpen,
  subscribeShowGettingStarted,
  takePendingGettingStarted,
  takeSampleRequest,
} from './store'

function memoryStorage(initial?: unknown) {
  const items = new Map<string, string>()
  if (initial !== undefined) items.set(GETTING_STARTED_KEY, JSON.stringify(initial))
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  }
}

const store = (initial?: unknown) => {
  const storage = memoryStorage(initial)
  return {
    storage,
    store: createGettingStartedStore({
      storage,
      now: () => new Date('2026-10-20T12:00:00.000Z'),
      watchOtherTabs: false,
    }),
  }
}

const saved = (storage: ReturnType<typeof memoryStorage>) =>
  JSON.parse(storage.items.get(GETTING_STARTED_KEY) ?? 'null')

let unregister: (() => void) | undefined
afterEach(() => unregister?.())

describe('Getting started store', () => {
  it('latches steps: done stays done, nothing is written twice', () => {
    const { store: s, storage } = store()
    let calls = 0
    s.subscribe(() => calls++)
    s.latch('design', ['walls'])
    s.latch('design', ['walls'])
    s.latch('design', [])
    expect(s.progress('design').done).toEqual(['walls'])
    expect(calls).toBe(1)
    expect(saved(storage)).toEqual({
      apps: { design: { dismissedAt: null, done: ['walls'] } },
      samples: [],
    })
    // Each app has its own list.
    expect(s.progress('pdf').done).toEqual([])
  })

  it('dismisses and shows again, keeping what is done', () => {
    const { store: s } = store({ apps: { pdf: { dismissedAt: null, done: ['open'] } } })
    s.dismiss('pdf')
    expect(s.progress('pdf')).toEqual({ dismissedAt: '2026-10-20T12:00:00.000Z', done: ['open'] })
    s.showAgain('pdf')
    expect(s.progress('pdf')).toEqual({ dismissedAt: null, done: ['open'] })
  })

  it('reads damaged values as empty and drops what does not fit', () => {
    expect(parseGettingStarted('x')).toEqual({ apps: {}, samples: [] })
    expect(
      parseGettingStarted({
        apps: { design: { dismissedAt: 3, done: ['a', 'a', 4] }, other: { done: ['x'] } },
        samples: ['s', null],
      }),
    ).toEqual({ apps: { design: { dismissedAt: null, done: ['a'] } }, samples: ['s'] })
  })

  it('action-run steps and Mark all as complete use the registered catalog', () => {
    const step = (key: string, signal: boolean) => ({
      key,
      label: key,
      description: key,
      icon: Rocket,
      color: 'blue' as const,
      actionLabel: key,
      actionId: `run.${key}`,
      ...(signal && { doneWhen: () => false }),
    })
    unregister = registerGettingStarted({
      app: 'estimator',
      steps: [step('create', true), step('print', false)],
    })
    const { store: s } = store()
    noteGettingStartedAction('estimator', 'run.create', s)
    expect(s.progress('estimator').done).toEqual([])
    noteGettingStartedAction('estimator', 'run.print', s)
    expect(s.progress('estimator').done).toEqual(['print'])
    completeAllGettingStarted('estimator', s)
    expect(s.progress('estimator').done).toEqual(['print', 'create'])
  })

  it('Help › Getting started shows a dismissed list and asks for it to open', () => {
    const { store: s } = store()
    s.dismiss('design')
    const asked: string[] = []
    const stop = subscribeShowGettingStarted((app) => asked.push(app))
    showGettingStarted('design', s)
    stop()
    expect(s.progress('design').dismissedAt).toBeNull()
    expect(asked).toEqual(['design'])
  })

  it('Open sample opens the remembered copy or creates and remembers one', async () => {
    const { store: s } = store()
    const opened: string[] = []
    let created = 0
    const create = async () => `sample-${++created}`
    const open = (id: string) => void opened.push(id)
    await openSample({ kind: 'design', entries: [], create, open, store: s })
    expect(s.isSample('sample-1')).toBe(true)
    await openSample({
      kind: 'design',
      entries: [{ id: 'sample-1', kind: 'design' }],
      create,
      open,
      store: s,
    })
    // In the Trash: a new copy.
    await openSample({
      kind: 'design',
      entries: [{ id: 'sample-1', kind: 'design', trashed: true }],
      create,
      open,
      store: s,
    })
    expect(opened).toEqual(['sample-1', 'sample-1', 'sample-2'])
    expect(s.current().samples).toEqual(['sample-1', 'sample-2'])
  })

  it('a sample is on its way until it opened or failed, with no start page to end it (H24)', async () => {
    vi.useFakeTimers()
    try {
      const { store: s } = store()
      const base = { kind: 'pdf', entries: [], open: () => undefined, store: s }
      const opened = openSample({ ...base, create: async () => 'a' })
      expect(sampleOpening('pdf')).toBe(true)
      await opened
      vi.runAllTimers()
      expect(sampleOpening('pdf')).toBe(false)
      await expect(
        openSample({ ...base, create: () => Promise.reject(new Error('no')) }),
      ).rejects.toThrow()
      expect(sampleOpening('pdf')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('the home screen asks an app to show its list when it mounts, once (H4)', () => {
    const { store: s } = store()
    s.dismiss('pdf')
    const asked: string[] = []
    const stop = subscribeShowGettingStarted((app) => asked.push(app))
    showGettingStartedOnOpen('pdf', s)
    stop()
    expect(asked).toEqual(['pdf'])
    expect(s.progress('pdf').dismissedAt).toBeNull()
    expect(takePendingGettingStarted('design')).toBe(false)
    expect(takePendingGettingStarted('pdf')).toBe(true)
    expect(takePendingGettingStarted('pdf')).toBe(false)
    // A later request replaces an earlier one that was not taken.
    showGettingStartedOnOpen('design', s)
    showGettingStartedOnOpen('estimator', s)
    expect(takePendingGettingStarted('design')).toBe(false)
    expect(takePendingGettingStarted('estimator')).toBe(true)
  })

  it('Open sample from the home screen is taken once by its app (H4)', () => {
    let heard = 0
    const stop = onSampleRequest(() => heard++)
    askOpenSample('estimator')
    expect(heard).toBe(1)
    stop()
    askOpenSample('design')
    expect(heard).toBe(1)
    expect(takeSampleRequest('pdf')).toBe(false)
    expect(takeSampleRequest('estimator')).toBe(true)
    expect(takeSampleRequest('estimator')).toBe(false)
    // Asked while no listener heard it: still waiting for the app to mount.
    expect(takeSampleRequest('design')).toBe(true)
    expect(takeSampleRequest('design')).toBe(false)
  })
})
