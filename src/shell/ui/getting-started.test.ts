import { FileText, PenLine } from 'lucide-react'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { type GettingStartedCatalog, registerGettingStarted } from '../getting-started/catalog'
import { createGettingStartedStore } from '../getting-started/store'
import {
  closeTutorial,
  openTutorial,
  registerTutorials,
  TutorialHost,
  tutorialsFor,
} from '../getting-started/tutorials'
import {
  GettingStartedColumn,
  GettingStartedList,
  GettingStartedProvider,
  gettingStartedView,
  readsSignals,
} from './getting-started'

const el = createElement as unknown as (
  type: unknown,
  props: object | null,
  ...children: ReactNode[]
) => ReactElement

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

const catalog: GettingStartedCatalog<{ walls: number }> = {
  app: 'design',
  steps: [
    {
      key: 'create',
      label: 'Create a design',
      description: 'Start a design of your own.',
      icon: FileText,
      color: 'blue',
      actionLabel: 'New design',
      actionId: 'file.new',
      tutorialId: 'design.basics',
    },
    {
      key: 'walls',
      label: 'Draw your first walls',
      description: 'Click the corners of the room.',
      icon: PenLine,
      color: 'green',
      actionLabel: 'Draw walls',
      actionId: 'draw.wall',
      tutorialId: 'design.walls',
      doneWhen: ({ document }) => (document?.walls ?? 0) > 0,
    },
  ],
}

const cleanups: (() => void)[] = []
afterEach(() => {
  closeTutorial()
  for (const cleanup of cleanups.splice(0)) cleanup()
})

const memory = () => {
  const items = new Map<string, string>()
  return createGettingStartedStore({
    storage: { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v) },
    watchOtherTabs: false,
  })
}

function render(store = memory(), node: ReactNode = el(GettingStartedList, null)) {
  return renderToStaticMarkup(
    el(
      GettingStartedProvider,
      { app: 'design', document: null, documentId: null, entries: [], runAction: () => {}, store },
      node,
    ),
  )
}

describe('Getting started list', () => {
  it('shows the count, the progress, done rows struck through and the first open step’s card', () => {
    cleanups.push(registerGettingStarted(catalog))
    const store = memory()
    store.latch('design', ['create'])
    const html = render(store)
    expect(text(html)).toContain('Getting started')
    expect(text(html)).toContain('1/2')
    expect(html).toContain('aria-valuenow="1"')
    expect(html).toMatch(/data-step="create"[^>]*data-done="true"/)
    expect(html).toContain('line-through')
    expect(html).toContain('aria-label="Done"')
    // The card shows the first step not done, with its button; no tutorial registered: no Learn more.
    expect(html).toMatch(/data-step="walls"[^>]*data-active="true"/)
    expect(text(html)).toContain('Click the corners of the room.')
    expect(text(html)).toContain('Draw walls')
    expect(text(html)).not.toContain('Learn more')
    // Every step's card shares one grid cell (the tallest sets its height); only the active shows.
    expect(html.match(/data-slot="step-card"/g)).toHaveLength(2)
    expect(html).toMatch(/data-slot="step-card" data-card-step="create"[^>]*aria-hidden="true"/)
    expect(html).toMatch(/data-slot="step-card" data-card-step="walls" data-active="true"/)
    // The ⋯ menu is always there (no hover needed).
    expect(html).toContain('aria-label="Getting started options"')
  })

  it('Learn more appears once the step’s tutorial is registered and opens it in its app', () => {
    cleanups.push(registerGettingStarted(catalog))
    const Tutorial = ({ open }: { open: boolean }) => el('div', { 'data-tutorial': open }, 'Walls')
    cleanups.push(
      registerTutorials([
        { id: 'design.basics', app: 'design', title: 'Basics', component: Tutorial },
      ]),
    )
    expect(text(render())).toContain('Learn more')
    expect(tutorialsFor('design').map((t) => t.id)).toEqual(['design.basics'])
    expect(openTutorial('design.unknown' as const)).toBe(false)
    expect(openTutorial('design.basics')).toBe(true)
    expect(renderToStaticMarkup(el(TutorialHost, { app: 'design' }))).toContain('data-tutorial')
    expect(renderToStaticMarkup(el(TutorialHost, { app: 'pdf' }))).toBe('')
    expect(() =>
      registerTutorials([{ id: 'pdf.x', app: 'design', title: 'X', component: Tutorial }]),
    ).toThrow()
  })

  it('the welcome column hides when dismissed or complete', () => {
    cleanups.push(registerGettingStarted(catalog))
    const store = memory()
    const column = el(GettingStartedColumn, null)
    expect(render(store, column)).toContain('welcome-getting-started')
    store.dismiss('design')
    expect(render(store, column)).toBe('')
    store.showAgain('design')
    store.latch('design', ['create', 'walls'])
    expect(render(store, column)).toBe('')
  })

  it('a step’s button runs its action; one without a signal is done by it', () => {
    cleanups.push(registerGettingStarted(catalog))
    const store = memory()
    const ran: string[] = []
    const view = gettingStartedView(catalog, 'design', store, (id) => ran.push(id))
    expect(view.visible).toBe(true)
    view.runStep(catalog.steps[1]!)
    expect(store.progress('design').done).toEqual([])
    view.runStep(catalog.steps[0]!)
    expect(ran).toEqual(['draw.wall', 'file.new'])
    expect(store.progress('design').done).toEqual(['create'])
    view.completeAll()
    expect(gettingStartedView(catalog, 'design', store, () => {}).complete).toBe(true)
  })

  it('no catalog: nothing shows', () => {
    expect(render()).toBe('')
    expect(gettingStartedView(undefined, 'pdf', memory(), () => {}).visible).toBe(false)
  })
})

describe('readsSignals (ZD-4)', () => {
  it('reads no signal of a dismissed list or one whose signal steps are all done', () => {
    expect(readsSignals(catalog, { dismissed: false, done: undefined })).toBe(true)
    expect(readsSignals(catalog, { dismissed: false, done: ['create'] })).toBe(true)
    expect(readsSignals(catalog, { dismissed: true, done: [] })).toBe(false)
    expect(readsSignals(catalog, { dismissed: false, done: ['walls'] })).toBe(false)
  })
})
