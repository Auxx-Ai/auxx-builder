/** Create a template from this project. */
import { describe, expect, it } from 'vitest'
import {
  createProjectDocument,
  type ProjectDocument,
  projectDocumentErrors,
} from '../../persistence/project-document'
import { SetEditor } from '../../persistence/set-editor'
import type { TakeoffBookTemplate, TakeoffTemplate } from '../../takeoff/contract/template'
import { type TemplateEdit, templateTreeRows } from '../../takeoff/contract/template-edits'
import { defaultMeasurementType } from '../model/measurement-type'
import type { PdfTakeoffFolder } from '../model/takeoff'
import type { PdfCondition } from '../model/takeoff-tree'
import type { PdfField } from '../model/field'
import { planTakeoffTemplate } from './apply-takeoff-template'
import { projectTakeoffErrors, projectTakeoffOf } from './takeoff-setup'
import { projectTemplateChanges } from './template-changes'
import { planTemplateFromProject, templateFromProject } from './template-from-project'

const NO_TEMPLATE: TakeoffTemplate = { groups: [], tables: [], summary: {} }

const target = (bookId = 'book', template = NO_TEMPLATE): TakeoffBookTemplate => ({
  bookId,
  bookName: 'Company book',
  revision: 'rev-1',
  template,
})

const labels = {
  documentId: 'book',
  name: 'Company book',
  assemblies: [
    {
      id: 'asm',
      code: 'A.100',
      name: 'Beams',
      unit: 'cy',
      variables: [{ id: 'len', name: 'Length', unit: 'ft' }],
      otherVariables: [],
      specs: [],
    },
  ],
  items: [],
} as never

const condition = (
  id: string,
  folderId: string | null,
  extra: Partial<PdfCondition> = {},
  kind: Parameters<typeof defaultMeasurementType>[0] = 'measure-polylength',
) =>
  ({
    ...defaultMeasurementType(kind),
    id,
    name: `Beam ${id}`,
    folderId,
    order: 0,
    ...extra,
  }) as PdfCondition

/** WE30: what a family's lines are classed as, as a project's folder holds it. */
const classed = { bookId: 'book', assemblyCode: 'A.100', recordId: 'asm' }

function project(
  folders: readonly PdfTakeoffFolder[],
  conditions: readonly PdfCondition[],
  fields: readonly PdfField[] = [],
): ProjectDocument {
  return {
    ...createProjectDocument({ name: 'Job', documentId: 'proj-1' }),
    takeoff: {
      conditions: { folders: [...folders], conditions: [...conditions] },
      ...(fields.length ? { fields: [...fields] } : {}),
    } as ProjectDocument['takeoff'],
  }
}

let counter = 0
const newId = () => `new-${++counter}`
const plan = (
  held: ProjectDocument,
  book = target(),
  picked: readonly TakeoffBookTemplate[] = [],
) => planTemplateFromProject(held, { book, labels, picked, newId })

const folder = (id: string, name: string, parentId: string | null = null): PdfTakeoffFolder => ({
  id,
  name,
  parentId,
  order: 0,
})

describe('planTemplateFromProject', () => {
  it('takes Used by across on the tabs and families, listing what stayed out (U1, TK28)', () => {
    const field = (usedBy: string[]): PdfField => ({
      id: 's',
      name: 'Built on',
      kind: 'choice',
      order: 0,
      choices: [{ id: 'c1', name: 'Grade' }],
      usedBy,
    })
    const held = (usedBy: string[]) =>
      project(
        [folder('walls', 'Walls'), folder('cip', 'CIP walls', 'walls')],
        [condition('a', 'cip', {}, 'measure-area')],
        [field(usedBy)],
      )
    const across = plan(held(['cip']))
    expect(across.made?.fields?.[0]?.usedBy).toEqual(['cip'])
    expect(across.leftOut).toEqual([])
    const part = plan(held(['cip', 'elsewhere']))
    expect(part.made?.fields?.[0]?.usedBy).toEqual(['cip'])
    expect(part.leftOut.join()).toMatch(/Built on/)
    // WB75: a family not priced yet that holds conditions goes across by its own id.
    const plain = plan(
      project(
        [folder('temp', 'Temporary work')],
        [condition('s', 'temp', {}, 'measure-area')],
        [field(['temp'])],
      ),
    )
    expect(plain.made?.fields?.[0]?.usedBy).toEqual(['temp'])
    expect(plain.made?.groups[0]?.families[0]?.id).toBe('temp')
    expect(plain.leftOut).toEqual([])
  })

  it('makes a tab of a top folder and families of what it holds', () => {
    const { made, refusal } = plan(
      project(
        [folder('walls', 'Walls'), folder('cip', 'CIP walls', 'walls')],
        [condition('a', 'cip', {}, 'measure-area')],
      ),
    )
    expect(refusal).toBeNull()
    expect(made?.groups.map((group) => [group.id, group.name])).toEqual([['walls', 'Walls']])
    expect(made?.groups[0]?.families).toMatchObject([
      { id: 'cip', name: 'CIP walls', drawnAs: 'area' },
    ])
  })

  it('makes a family of a top folder that holds conditions itself, under a tab of its name', () => {
    const { made } = plan(project([folder('beams', 'Beams')], [condition('a', 'beams')]))
    expect(made?.groups[0]?.name).toBe('Beams')
    expect(made?.groups[0]?.id).not.toBe('beams')
    expect(made?.groups[0]?.families[0]).toMatchObject({
      id: 'beams',
      name: 'Beams',
      drawnAs: 'linear',
    })
  })

  it('leaves the job out: no size of the conditions, and no pricing (WE8)', () => {
    const sizes = { w: { kind: 'constant' as const, value: 609.6 } }
    const { made } = plan(
      project(
        [folder('beams', 'Beams')],
        [
          condition('a', 'beams', { fieldDefaults: sizes }),
          condition('b', 'beams', { fieldDefaults: sizes }),
        ],
      ),
    )
    const family = made?.groups[0]?.families[0]
    expect(family).not.toHaveProperty('pricing')
    expect(family?.fieldDefaults).toBeUndefined()
    expect(JSON.stringify(made)).not.toContain('Beam a')
    expect(JSON.stringify(made)).not.toContain('609.6')
  })

  it('carries a family’s defaults by the book’s field ids, a copy of this book’s by its link (F14)', () => {
    const own: PdfField = { id: 'depth', name: 'Depth', kind: 'length', order: 0 }
    const copy: PdfField = {
      id: 'p-phase',
      name: 'Phase',
      kind: 'choice',
      order: 1,
      choices: [{ id: 'pc', name: 'Podium', templateId: 't-podium' }],
      templateLink: { bookId: 'book', templateId: 't-phase' },
    }
    const other: PdfField = {
      ...copy,
      id: 'p-zone',
      name: 'Zone',
      templateLink: { bookId: 'other', templateId: 'z' },
    }
    const beams = {
      ...folder('beams', 'Beams'),
      family: {
        classRecord: classed,
        fieldDefaults: {
          depth: { kind: 'constant' as const, value: 300 },
          'p-phase': { kind: 'constant' as const, value: 'Podium' },
          'p-zone': { kind: 'constant' as const, value: 'Podium' },
        },
      },
    }
    const { made, leftOut } = plan(project([beams], [condition('a', 'beams')], [own, copy, other]))
    // WE30: the class goes back as the book's record (`{ kind, id, name }`).
    expect(made?.groups[0]?.families[0]?.classRecord).toEqual({
      kind: 'assembly',
      id: 'asm',
      name: 'A.100',
    })
    expect(made?.groups[0]?.families[0]?.fieldDefaults).toEqual({
      depth: { kind: 'constant', value: 300 },
      't-phase': { kind: 'constant', value: 'Podium' },
    })
    expect(made?.fields?.map((field) => field.id)).toEqual(['depth'])
    expect(leftOut.join(' ')).toMatch(/Zone/)
  })

  it('leaves out a class of another book, and says so', () => {
    const beams = {
      ...folder('beams', 'Beams'),
      family: { classRecord: { ...classed, bookId: 'other' }, extra: true as const },
    }
    const { made, leftOut } = plan(project([beams], [condition('a', 'beams')]))
    expect(made?.groups[0]?.families[0]).not.toHaveProperty('classRecord')
    // WE23: its Extras mark goes across.
    expect(made?.groups[0]?.families[0]?.extra).toBe(true)
    expect(leftOut.join(' ')).toMatch(/another cost book/)
  })

  it('carries the project’s own fields with their choices, what they bring by the book’s ids', () => {
    const height: PdfField = { id: 'h', name: 'Clear height', kind: 'length', order: 1 }
    const tower: PdfField = {
      id: 'tower',
      name: 'Tower',
      kind: 'choice',
      order: 0,
      choices: [{ id: 'v1', name: 'North', color: '#ff0000', brings: { h: 6000, gone: 1 } }],
    }
    const { made, fields } = plan(project([folder('walls', 'Walls')], [], [tower, height]))
    expect(made).not.toHaveProperty('categorySets')
    expect(fields).toBe(2)
    expect(made?.fields).toEqual([
      {
        id: 'tower',
        name: 'Tower',
        kind: 'choice',
        choices: [{ id: 'v1', name: 'North', color: '#ff0000', brings: { h: 6000 } }],
      },
      { id: 'h', name: 'Clear height', kind: 'length' },
    ])
  })

  it('leaves what a template gave the project where it is', () => {
    const linked = {
      ...folder('t', 'Decks'),
      templateLink: { bookId: 'other', templateId: 'x' },
    }
    const { made, leftOut } = plan(
      project([linked, folder('walls', 'Walls')], [condition('a', 't')]),
    )
    expect(made?.groups.map((group) => group.name)).toEqual(['Walls'])
    expect(leftOut.join(' ')).toMatch(/Decks/)
  })

  it('gathers conditions in no folder by how they are drawn', () => {
    const { made } = plan(
      project(
        [],
        [
          condition('a', null),
          condition('b', null),
          condition('c', null, {}, 'measure-area'),
          defaultMeasurementType('measure-area') as PdfCondition,
        ],
      ),
    )
    expect(made?.groups).toHaveLength(1)
    expect(made?.groups[0]?.families.map((family) => [family.name, family.drawnAs])).toEqual([
      ['Linear', 'linear'],
      ['Area', 'area'],
    ])
  })

  it('refuses a project with nothing to make one of', () => {
    expect(plan(project([], [])).refusal).toMatch(/nothing/i)
  })

  it('keeps one template per trade', () => {
    const concrete = { ...target('book'), trade: 'Concrete' }
    const rival = { ...target('old'), bookName: 'Old book', trade: ' concrete ' }
    const held = project([folder('walls', 'Walls')], [])
    expect(plan(held, concrete, [rival]).refusal).toMatch(/Old book/)
  })
})

describe('running it', () => {
  const beams = () =>
    project(
      [folder('beams', 'Beams'), folder('walls', 'Walls'), folder('cip', 'CIP', 'walls')],
      [
        condition('a', 'beams', {
          drawAs: 'band',
          thicknessMm: 609.6,
          quantities: { heightMm: 965.2 },
        } as Partial<PdfCondition>),
      ],
      [
        {
          id: 'tower',
          name: 'Tower',
          kind: 'choice',
          order: 0,
          choices: [{ id: 'v1', name: 'North' }],
        },
      ],
    )

  function setup(start: ProjectDocument, requests = false) {
    let stored = start
    let template = NO_TEMPLATE
    const library = {
      readProject: async () => structuredClone(stored),
      saveProject: async (next: ProjectDocument) => {
        stored = next
        return next
      },
    }
    const editor = new SetEditor(library as never, () => null)
    const notes: string[] = []
    const asked: string[] = []
    return {
      editor,
      asked,
      stored: () => stored,
      book: () => template,
      notes,
      run: {
        editor,
        link: async () =>
          ({
            takeoffBookTemplate: async () => target('book', template),
            books: async () => [labels],
            takeoffNewBook: async ({ name }: { name: string }) => {
              asked.push(name)
              return { bookId: 'book', bookName: name }
            },
            takeoffEditTemplate: async ({ edit, note }: { edit: TemplateEdit; note?: string }) => {
              if (note) notes.push(note)
              if (requests)
                return { status: 'requested', requestId: 'r1', bookName: 'Company book' }
              template = edit(template)
              return { status: 'changed', bookName: 'Company book' }
            },
          }) as never,
      },
    }
  }

  it('stores it on the book, and the project reads as using it, in one undo step', async () => {
    const start = beams()
    const { run, stored, book, editor } = setup(start)
    const outcome = await templateFromProject(run, start.documentId, { bookId: 'book' })
    expect(outcome).toMatchObject({ status: 'made', bookName: 'Company book' })
    expect(templateTreeRows(book()).map((row) => row.name)).toEqual([
      'Beams',
      'Beams',
      'Walls',
      'CIP',
    ])
    expect(stored().takeoffTemplates).toEqual([{ bookId: 'book', revision: 'rev-1' }])
    // The project's own field is the book's now, linked by its own id (F14).
    expect(book().fields?.map((field) => field.id)).toEqual(['tower'])
    expect(projectTakeoffOf(stored()).fields?.[0]).toMatchObject({
      templateLink: { bookId: 'book', templateId: 'tower' },
      choices: [{ id: 'v1', templateId: 'v1' }],
    })
    expect(projectTakeoffErrors(projectTakeoffOf(stored()))).toEqual([])
    expect(projectDocumentErrors(stored())).toEqual([])
    expect((await editor.undo(start.documentId)).ok).toBe(true)
    expect(stored().takeoff).toEqual(start.takeoff)
  })

  it('moves no quantity: a condition keeps its sizes in its new family (WB69)', async () => {
    const start = beams()
    const { run, stored } = setup(start)
    await templateFromProject(run, start.documentId, { bookId: 'book' })
    const type = projectTakeoffOf(stored()).conditions?.conditions.find(({ id }) => id === 'a')
    expect(type).toMatchObject({ thicknessMm: 609.6, quantities: { heightMm: 965.2 } })
    expect(type?.folderId).toBe('beams')
    expect(
      projectTakeoffOf(stored()).conditions?.folders.find(({ id }) => id === 'beams'),
    ).toMatchObject({ templateLink: { bookId: 'book', templateId: 'beams' } })
  })

  it('leaves nothing to add when that template is applied again', async () => {
    const start = beams()
    const { run, stored, book } = setup(start)
    await templateFromProject(run, start.documentId, { bookId: 'book' })
    const again = planTakeoffTemplate(stored(), {
      book: target('book', book()),
      labels: null,
      picked: [],
      newId,
    })
    expect(again.lands).toEqual([])
  })

  it('lists no Drawn as change at the book’s next revision: each family holds it', async () => {
    // A family with a setup of its own, which went across as it was, and a plain folder's.
    const start = project(
      [
        { ...folder('beams', 'Beams'), family: { hiddenQuantities: [2] } },
        folder('walls', 'Walls'),
      ],
      [condition('a', 'beams'), condition('b', 'walls')],
    )
    const { run, stored, book } = setup(start)
    expect(await templateFromProject(run, start.documentId, { bookId: 'book' })).toMatchObject({
      status: 'made',
    })
    const held = projectTakeoffOf(stored()).conditions!.folders
    for (const id of ['beams', 'walls'])
      expect(held.find((entry) => entry.id === id)?.family?.drawnAs, id).toBe('linear')
    const changes = projectTemplateChanges(stored(), [
      {
        book: { ...target('book', book()), revision: 'r-next' },
        accepted: 'rev-1',
        labels,
      } as never,
    ])
    expect(changes.filter((change) => change.what.includes('Drawn as'))).toEqual([])
  })

  it('makes a new book when asked', async () => {
    const start = project([folder('walls', 'Walls')], [])
    const { run, asked } = setup(start)
    const outcome = await templateFromProject(run, start.documentId, {
      newBook: { name: 'Job template' },
    })
    expect(outcome).toMatchObject({ status: 'made', bookId: 'book' })
    expect(asked).toEqual(['Job template'])
  })

  it('stores a new book where the project is, and stops if it cannot', async () => {
    const start = project([folder('walls', 'Walls')], [])
    const { run } = setup(start)
    const placed: string[] = []
    const newBook = { name: 'Job template' }
    const place = async (projectId: string, bookId: string) => {
      placed.push(`${projectId} ${bookId}`)
    }
    await templateFromProject({ ...run, placeBook: place }, start.documentId, { newBook })
    expect(placed).toEqual([`${start.documentId} book`])
    const refuse = async () => {
      throw new Error('The workspace is full.')
    }
    const other = setup(start)
    const stopped = await templateFromProject(
      { ...other.run, placeBook: refuse },
      start.documentId,
      { newBook },
    )
    expect(stopped).toEqual({ refusal: 'The workspace is full.' })
    expect(other.book().groups).toEqual([])
  })

  it('makes no book when there is nothing to put in it', async () => {
    const start = project([], [])
    const { run, asked } = setup(start)
    const outcome = await templateFromProject(run, start.documentId, {
      newBook: { name: 'Job template' },
    })
    expect(outcome).toHaveProperty('refusal')
    expect(asked).toEqual([])
  })

  it('leaves the project as it was when the book takes a request', async () => {
    const start = beams()
    const { run, stored, book, notes } = setup(start, true)
    const outcome = await templateFromProject(run, start.documentId, {
      bookId: 'book',
      note: 'From 755 Fig',
    })
    expect(outcome).toMatchObject({ status: 'requested', requestId: 'r1' })
    expect(notes).toEqual(['From 755 Fig'])
    expect(stored()).toEqual(start)
    expect(book()).toEqual(NO_TEMPLATE)
  })
})
