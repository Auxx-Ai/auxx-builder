/**
 * WE44 through the workbook's book port: an edit of the template from a project's sheet is followed
 * by that project with the fields it touched named (`followBook`'s `also`); a change request, or an
 * edit that changed nothing, follows nothing. What the follow takes is `template-changes.test.ts`'s.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lendProjectMode, type ProjectMode } from '../platform/project-mode'
import { type EstimateLinkSource, registerEstimateLinkSource } from '../shell/estimate-link'
import type { TakeoffBookTemplate, TakeoffTemplate } from './contract/template'
import type { TemplateEdit } from './contract/template-edits'
import { addWorkItem } from './contract/work-item-edits'
import { createTakeoffWorkbookPorts } from './workbook-ports'

const TEMPLATE: TakeoffTemplate = {
  groups: [
    {
      id: 'g-decks',
      name: 'Decks',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [],
    },
  ],
  fields: [{ id: 'f-area', name: 'Area', kind: 'number' }],
  tables: [],
  summary: {},
}

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

function scene(
  answer: 'changed' | 'requested' = 'changed',
  follow: () => Promise<unknown> = async () => ({ moved: [], bids: [] }),
) {
  let template = TEMPLATE
  /** What the library's listeners hear: the book's save emits as it lands. */
  const libraryHeard = new Set<() => void>()
  const order: string[] = []
  let revision = 1
  const bookTemplate = async (): Promise<TakeoffBookTemplate> =>
    ({
      bookId: 'book',
      bookName: 'Concrete book',
      revision: `r${revision}`,
      template,
    }) as TakeoffBookTemplate
  const land = (edit?: TemplateEdit) => {
    if (answer === 'requested')
      return { status: 'requested' as const, requestId: 'req', bookName: 'Concrete book' }
    const next = edit ? edit(template) : template
    if (next === template && edit)
      return { status: 'unchanged' as const, bookName: 'Concrete book' }
    template = next
    revision += 1
    order.push('book saved')
    for (const listener of [...libraryHeard]) listener()
    return { status: 'changed' as const, bookName: 'Concrete book' }
  }
  const link = {
    takeoffBookTemplate: bookTemplate,
    takeoffEditTemplate: async ({ edit }: { edit: TemplateEdit }) => land(edit),
    takeoffSaveTable: async ({ edit }: { edit?: TemplateEdit }) => land(edit),
  } as unknown as EstimateLinkSource
  const followBook = vi.fn(async () => {
    order.push('follow asked')
    const answer = await follow()
    order.push('follow returned')
    return answer
  })
  stops.push(
    registerEstimateLinkSource(async () => link),
    lendProjectMode(async () => ({ followBook }) as unknown as ProjectMode),
  )
  const library = {
    readProject: async () => {
      throw new Error('not read here')
    },
    saveProject: async () => {
      throw new Error('not saved here')
    },
    listLibrary: async () => [],
    subscribe: (listener: () => void) => {
      libraryHeard.add(listener)
      return () => libraryHeard.delete(listener)
    },
  }
  const ports = createTakeoffWorkbookPorts(library as never)
  return { ports, followBook, order, libraryHeard }
}

const addCure = addWorkItem('g-decks', 'wi-cure', {
  name: 'Cure slab',
  unit: 'SF',
  formula: '[Area]',
  workItem: {},
})

describe('the book port follows an edit from the project’s sheet (WE44)', () => {
  it('+ Work item: this project follows with the new field named', async () => {
    const { ports, followBook } = scene()
    const saved = await ports.book.editTemplate('project-a', 'book', addCure)
    expect(saved).toMatchObject({ status: 'changed' })
    expect(followBook).toHaveBeenCalledTimes(1)
    expect(followBook).toHaveBeenCalledWith('project-a', { bookId: 'book', fieldIds: ['wi-cure'] })
  })

  it('a table saved with the edit that picks it: the work item is named', async () => {
    const { ports, followBook } = scene()
    await ports.book.saveTable!(
      'project-a',
      'book',
      { id: 't-mix', name: 'Mix', target: 'item', rowField: 'f-area', cells: [] },
      addCure,
    )
    expect(followBook).toHaveBeenCalledWith('project-a', { bookId: 'book', fieldIds: ['wi-cure'] })
  })

  it('a table saved alone names no field: the project reads the book’s table', async () => {
    const { ports, followBook } = scene()
    await ports.book.saveTable!('project-a', 'book', {
      id: 't-mix',
      name: 'Mix',
      target: 'item',
      rowField: 'f-area',
      cells: [],
    })
    expect(followBook).toHaveBeenCalledWith('project-a', undefined)
  })

  it('a change request follows nothing: the book is unchanged', async () => {
    const { ports, followBook } = scene('requested')
    const saved = await ports.book.editTemplate('project-a', 'book', addCure)
    expect(saved).toMatchObject({ status: 'requested' })
    expect(followBook).not.toHaveBeenCalled()
  })
})

describe('the sheet waits for the project’s follow (WE44)', () => {
  it('a book save heard mid-edit reaches the sheet only once the follow has returned', async () => {
    const { ports, order } = scene()
    stops.push(ports.reader.subscribe('project-a', () => order.push('sheet heard')))
    await ports.book.editTemplate('project-a', 'book', addCure)
    expect(order.indexOf('book saved')).toBeGreaterThanOrEqual(0)
    expect(order.indexOf('follow returned')).toBeGreaterThan(order.indexOf('book saved'))
    // Nothing reached the sheet between the save and the follow.
    expect(order.slice(0, order.indexOf('follow returned'))).not.toContain('sheet heard')
    expect(order.slice(order.indexOf('follow returned'))).toContain('sheet heard')
  })

  it('a table saved with an edit waits the same way', async () => {
    const { ports, order } = scene()
    stops.push(ports.reader.subscribe('project-a', () => order.push('sheet heard')))
    await ports.book.saveTable!(
      'project-a',
      'book',
      { id: 't-mix', name: 'Mix', target: 'item', rowField: 'f-area', cells: [] },
      addCure,
    )
    expect(order.slice(0, order.indexOf('follow returned'))).not.toContain('sheet heard')
    expect(order.slice(order.indexOf('follow returned'))).toContain('sheet heard')
  })

  it('a follow that fails still lets the sheet hear, and says why', async () => {
    const { ports, order } = scene('changed', async () => {
      throw new Error('The project could not be read.')
    })
    stops.push(ports.reader.subscribe('project-a', () => order.push('sheet heard')))
    const saved = await ports.book.editTemplate('project-a', 'book', addCure)
    expect(saved).toMatchObject({
      status: 'changed',
      follow: { refusal: 'The project could not be read.' },
    })
    expect(order.at(-1)).toBe('sheet heard')
  })

  it('outside an edit the sheet hears at once', () => {
    const { ports, order, libraryHeard } = scene()
    stops.push(ports.reader.subscribe('project-a', () => order.push('sheet heard')))
    for (const listener of [...libraryHeard]) listener()
    expect(order).toContain('sheet heard')
  })
})
