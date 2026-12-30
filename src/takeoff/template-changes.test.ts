/** Template changes, the comparison alone: what lists, what stays the project's. */
import { describe, expect, it } from 'vitest'
import type { TakeoffBookTemplate, TakeoffTemplateFamily } from './contract/template'
import { EMPTY_TAKEOFF_TEMPLATE } from './contract/template'
import {
  type TemplateCopyFamily,
  type TemplateCopyFolder,
  templateChanges,
  withTemplateChanges,
} from './template-changes'

/** WE30: what a family's lines are classed as, as a project's copy saves it. */
const classed = (extra: object = {}) => ({
  bookId: 'b',
  assemblyCode: 'A',
  ...extra,
})

const entry: TakeoffTemplateFamily = { id: 'f', name: 'Decks', families: [] }

const book = (revision: string, overrides: Partial<TakeoffBookTemplate['template']> = {}) => ({
  bookId: 'b',
  bookName: 'Book',
  revision,
  template: {
    ...EMPTY_TAKEOFF_TEMPLATE,
    groups: [
      {
        id: 'g',
        name: 'Tab',
        columns: { order: [], hidden: [] },
        summaryBlock: {},
        families: [entry],
      },
    ],
    ...overrides,
  },
})

const folder = (family: TemplateCopyFamily): TemplateCopyFolder => ({
  id: 'folder',
  name: 'Decks',
  parentId: null,
  templateLink: { bookId: 'b', templateId: 'f' },
  family,
})

const input = (
  held: TemplateCopyFamily,
  wanted: TemplateCopyFamily,
  options: { revision?: string; template?: Partial<TakeoffBookTemplate['template']> } = {},
) => ({
  book: book(options.revision ?? 'r2', options.template),
  accepted: 'r1',
  folders: [folder(held)],
  familyCopy: () => wanted,
})

describe('templateChanges', () => {
  it('lists nothing while the copy holds what the book gives', () => {
    const family = { classRecord: classed() }
    expect(templateChanges(input(family, structuredClone(family)))).toEqual([])
  })

  it('lists no family while the book is at the revision accepted', () => {
    const changes = templateChanges(
      input(
        { classRecord: classed() },
        { classRecord: classed({ assemblyCode: 'B' }) },
        {
          revision: 'r1',
        },
      ),
    )
    expect(changes).toEqual([])
  })

  it('names what differs, and a key that ends with the book’s revision', () => {
    const [change] = templateChanges(
      input(
        { classRecord: classed(), measureTo: 'centerline' },
        { classRecord: classed({ assemblyCode: 'B' }), measureTo: 'outside' },
      ),
    )
    expect(change).toMatchObject({
      kind: 'family',
      name: 'Decks',
      what: 'Classed as, Measure to',
      key: 'template:b:family:f:r2',
    })
  })

  it('offers a family’s Drawn as, so a project made earlier can take it', () => {
    const made = input({ classRecord: classed() }, { classRecord: classed(), drawnAs: 'linear' })
    const [change] = templateChanges(made)
    expect(change).toMatchObject({ kind: 'family', what: 'Drawn as' })
    const { folders } = withTemplateChanges(made, new Set([change!.key]))
    expect(folders[0]?.family?.drawnAs).toBe('linear')
  })

  it('reads no record id of the copy’s class: a project resolves it as it goes', () => {
    const held = { classRecord: classed({ recordId: 'b' }) }
    const wanted = { classRecord: classed({ recordId: 'a' }) }
    expect(templateChanges(input(held, wanted))).toEqual([])
    expect(templateChanges(input({ classRecord: classed() }, wanted))).toEqual([])
  })

  it('lists an Extras mark the book gives (WE23), and takes it', () => {
    const made = input({ classRecord: classed() }, { classRecord: classed(), extra: true })
    const [change] = templateChanges(made)
    expect(change).toMatchObject({ kind: 'family', what: 'Extras' })
    const { folders } = withTemplateChanges(made, new Set([change!.key]))
    expect(folders[0]?.family).toEqual({ classRecord: classed(), extra: true })
  })

  it('compares no pricing: a family gives none (WE8)', () => {
    const held = { classRecord: classed(), pricing: { bookId: 'b', assemblyCode: 'A' } }
    expect(templateChanges(input(held as TemplateCopyFamily, { classRecord: classed() }))).toEqual(
      [],
    )
  })
})

describe('withTemplateChanges', () => {
  it('takes the book’s, keeping the project’s own and what a template has no field for', () => {
    const held = {
      classRecord: classed(),
      hiddenQuantities: [1],
    } as TemplateCopyFamily
    const wanted = {
      classRecord: classed({ assemblyCode: 'B', recordId: 'a' }),
    }
    const made = input(held, wanted)
    const [change] = templateChanges(made)
    const { folders, taken } = withTemplateChanges(made, new Set([change!.key]))
    expect(taken).toEqual([change!.key])
    expect(folders[0]!.family).toEqual({
      classRecord: classed({ assemblyCode: 'B', recordId: 'a' }),
      hiddenQuantities: [1],
    })
  })

  it('a class the book no longer gives goes from the copy', () => {
    const made = input(
      { classRecord: classed(), measureTo: 'centerline' },
      { measureTo: 'centerline' },
    )
    const [change] = templateChanges(made)
    expect(change).toMatchObject({ what: 'Classed as' })
    const { folders } = withTemplateChanges(made, new Set([change!.key]))
    expect(folders[0]!.family).toEqual({ measureTo: 'centerline' })
  })

  it('a family that gives nothing now leaves a plain folder', () => {
    const made = input({ measureTo: 'centerline' }, {})
    const [change] = templateChanges(made)
    const { folders } = withTemplateChanges(made, new Set([change!.key]))
    expect(folders[0]).not.toHaveProperty('family')
  })

  it('leaves every change not asked for', () => {
    const made = input({ measureTo: 'centerline' }, { measureTo: 'outside' })
    const { folders, taken } = withTemplateChanges(made, new Set(['template:other']))
    expect(taken).toEqual([])
    expect(folders).toEqual(made.folders)
  })
})
