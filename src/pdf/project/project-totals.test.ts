/**
 * A project's totals (F15 delegated): own edits refused as typed, a book's copied with its ids
 * translated, its changes offered aspect by aspect, own edits kept, one removed from the book left
 * unlinked, and no revision held.
 */
import { describe, expect, it } from 'vitest'
import {
  createProjectDocument,
  projectDocumentErrors,
  type ProjectDocument,
} from '../../persistence/project-document'
import type {
  TakeoffBookTemplate,
  TakeoffTemplate,
  TakeoffTemplateTotal,
} from '../../takeoff/contract/template'
import { planTakeoffTemplate } from './apply-takeoff-template'
import {
  addProjectTotal,
  editProjectTotal,
  moveProjectTotal,
  projectTotalContext,
  removeProjectTotal,
} from './project-totals'
import {
  projectTakeoffErrors,
  projectTakeoffOf,
  resolveTakeoffSetup,
  splitTakeoffSetup,
} from './takeoff-setup'
import { markupHistory } from '../commands/test-fixtures'
import { projectSetupFromProject, projectTakeoffOfSetup } from '../store/project-setup'
import { projectTemplateChanges, projectWithTemplateChanges } from './template-changes'
import { totalWithCurrentNames } from '../../project-records/total-formula'
import { wholePdfsOf } from './project-sheets-empty'

const BOOK = 'b1'
const REFS: TakeoffTemplateTotal['refs'] = [
  { kind: 'family', name: 'PT decks', id: 'tpl-pt' },
  { kind: 'field', name: 'Structure', id: 'tpl-structure' },
  { kind: 'value', name: 'Foundation', id: 'tpl-found', fieldId: 'tpl-structure' },
]
const SFED: TakeoffTemplateTotal = {
  id: 'tpl-sfed',
  name: 'SFED',
  formula: '[Formed area | Family = PT decks | Structure = Foundation]',
  shown: true,
  refs: REFS,
}
const HALF: TakeoffTemplateTotal = {
  id: 'tpl-half',
  name: 'Half',
  formula: '[SFED] / 2',
  unit: 'sy',
  shown: false,
  refs: [{ kind: 'total', name: 'SFED', id: 'tpl-sfed' }],
}

const template = (totals: readonly TakeoffTemplateTotal[]): TakeoffTemplate => ({
  groups: [
    {
      id: 'tpl-decks',
      name: 'Decks',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [{ id: 'tpl-pt', name: 'PT decks', families: [] }],
    },
  ],
  fields: [
    {
      id: 'tpl-structure',
      name: 'Structure',
      kind: 'choice',
      choices: [{ id: 'tpl-found', name: 'Foundation' }],
    },
  ],
  tables: [],
  summary: totals.length ? { totals } : {},
})

const book = (totals: readonly TakeoffTemplateTotal[], revision = 'r1'): TakeoffBookTemplate => ({
  bookId: BOOK,
  bookName: 'Concrete',
  revision,
  template: template(totals),
})

let ids = 0
const newId = () => `p-${++ids}`
const applied = (totals: readonly TakeoffTemplateTotal[] = [SFED, HALF]) => {
  const { next, refusal } = planTakeoffTemplate(
    createProjectDocument({ name: 'Job', documentId: 'j1' }),
    { book: book(totals), labels: null, picked: [], newId },
  )
  expect(refusal).toBeNull()
  expect(projectDocumentErrors(next)).toEqual([])
  expect(projectTakeoffErrors(projectTakeoffOf(next))).toEqual([])
  return next
}
const totalsOf = (project: ProjectDocument) => projectTakeoffOf(project).totals ?? []
const named = (project: ProjectDocument, name: string) =>
  totalsOf(project).find((total) => total.name === name)!
const accept = (
  project: ProjectDocument,
  next: TakeoffBookTemplate,
  match: (what: string) => boolean,
) => {
  const picked = [{ book: next, accepted: 'r1', labels: { assemblies: [], items: [] } }]
  const keys = projectTemplateChanges(project, picked)
    .filter((change) => match(change.what))
    .map((change) => change.key)
  const made = projectWithTemplateChanges(project, picked, new Set(keys))
  if (typeof made === 'string') throw new Error(made)
  return made
}
const offered = (project: ProjectDocument, next: TakeoffBookTemplate) =>
  projectTemplateChanges(project, [
    { book: next, accepted: 'r1', labels: { assemblies: [], items: [] } },
  ])
    .filter((change) => change.kind === 'total')
    .map((change) => change.what)

describe('Apply', () => {
  it('copies the book’s totals linked, each id the project’s own, on no field list', () => {
    const project = applied()
    const setup = projectTakeoffOf(project)
    const sfed = named(project, 'SFED')
    const pt = setup.conditions!.folders.find((folder) => folder.name === 'PT decks')!
    const structure = setup.fields!.find((field) => field.name === 'Structure')!
    expect(sfed.templateLink).toEqual({ bookId: BOOK, templateId: 'tpl-sfed' })
    expect(sfed.refs).toEqual([
      { kind: 'family', name: 'PT decks', id: pt.id },
      { kind: 'field', name: 'Structure', id: structure.id },
      {
        kind: 'value',
        name: 'Foundation',
        id: structure.choices![0].id,
        fieldId: structure.id,
      },
    ])
    expect(named(project, 'Half')).toMatchObject({
      unit: 'sy',
      shown: false,
      refs: [{ kind: 'total', id: sfed.id }],
    })
    // PLV1: Levels lands with any template; the project owns it.
    expect(setup.fields!.map((field) => field.name)).toEqual(['Structure', 'Levels'])
  })

  it('a rename in the project carries through the badges', () => {
    const project = applied()
    const context = projectTotalContext(project)
    const sfed = named(project, 'SFED')
    const pt = sfed.refs!.find((ref) => ref.kind === 'family')!
    const renamed = {
      ...context,
      families: context.families.map((family) =>
        family.id === pt.id ? { ...family, name: 'Post-tensioned' } : family,
      ),
    }
    expect(totalWithCurrentNames(sfed, renamed).formula).toBe(
      '[Formed area | Family = Post-tensioned | Structure = Foundation]',
    )
  })

  it('applied again adds nothing; a total of the name stays, and the book’s lands beside it', () => {
    const project = applied([SFED])
    const again = planTakeoffTemplate(project, {
      book: book([SFED]),
      labels: null,
      picked: [],
      newId,
    })
    expect(again.next).toBe(project)
    const own = addProjectTotal(createProjectDocument({ name: 'Own', documentId: 'j2' }), {
      id: 'mine',
      name: 'SFED',
      formula: '[Area]',
    }) as ProjectDocument
    const { next } = planTakeoffTemplate(own, {
      book: book([SFED]),
      labels: null,
      picked: [],
      newId,
    })
    expect(totalsOf(next).map((total) => total.name)).toEqual(['SFED', 'SFED (2)'])
  })
})

describe('template changes', () => {
  const changed = (change: Partial<TakeoffTemplateTotal>, revision = 'r2') =>
    book([{ ...SFED, ...change }, HALF], revision)

  it('lists nothing while the book says what it said, moved or not', () => {
    const project = applied()
    expect(offered(project, book([SFED, HALF]))).toEqual([])
    expect(offered(project, book([SFED, HALF], 'r9'))).toEqual([])
  })

  it('offers each aspect apart, and takes only what is accepted', () => {
    const project = applied()
    const next = changed({ name: 'Deck area', formula: '[Area]', unit: 'sy', shown: false })
    expect(offered(project, next).sort()).toEqual(
      ['Formula [Area]', 'Left off the Summary', 'Name Deck area', 'Unit sy'].sort(),
    )
    const taken = accept(project, next, (what) => what === 'Name Deck area')
    expect(named(taken, 'Deck area')).toMatchObject({
      formula: SFED.formula,
      shown: true,
    })
    expect(named(taken, 'Deck area').unit).toBeUndefined()
    // What was taken is no longer offered; the rest still is.
    expect(offered(taken, next).sort()).toEqual(
      ['Formula [Area]', 'Left off the Summary', 'Unit sy'].sort(),
    )
    // No revision was held: nothing but totals changed, and the pick moved on the accept.
    expect(taken.takeoffTemplates).toEqual([{ bookId: BOOK, revision: 'r2' }])
  })

  it('a project’s own edit reads as no change, and stays until that aspect is taken', () => {
    const project = applied()
    const id = named(project, 'SFED').id
    const edited = editProjectTotal(project, id, {
      formula: '[Area]',
      shown: false,
    }) as ProjectDocument
    expect(offered(edited, book([SFED, HALF], 'r3'))).toEqual([])
    const next = changed({ unit: 'sy' })
    expect(offered(edited, next)).toEqual(['Unit sy'])
    const taken = accept(edited, next, () => true)
    expect(named(taken, 'SFED')).toMatchObject({ formula: '[Area]', shown: false, unit: 'sy' })
  })

  it('translates a changed formula’s ids to the project’s', () => {
    const project = applied()
    const next = changed({
      formula: '[Area | Tab = Decks]',
      refs: [{ kind: 'tab', name: 'Decks', id: 'tpl-decks' }],
    })
    const taken = accept(project, next, (what) => what.startsWith('Formula'))
    const decks = projectTakeoffOf(taken).conditions!.folders.find((f) => f.name === 'Decks')!
    expect(named(taken, 'SFED')).toMatchObject({
      formula: '[Area | Tab = Decks]',
      refs: [{ kind: 'tab', name: 'Decks', id: decks.id }],
    })
  })

  it('offers a new total once the book moved, and takes it', () => {
    const project = applied([SFED])
    expect(offered(project, book([SFED, HALF]))).toEqual([])
    const next = book([SFED, HALF], 'r2')
    expect(offered(project, next)).toEqual(['New total'])
    const taken = accept(project, next, () => true)
    expect(named(taken, 'Half')).toMatchObject({
      templateLink: { bookId: BOOK, templateId: 'tpl-half' },
      refs: [{ id: named(project, 'SFED').id }],
    })
    expect(projectDocumentErrors(taken)).toEqual([])
  })

  it('one removed from the book stays, unlinked, once taken', () => {
    const project = applied()
    const next = book([HALF], 'r2')
    expect(offered(project, next)).toEqual(['No longer in the book: stays as this project’s own'])
    const taken = accept(project, next, () => true)
    const sfed = named(taken, 'SFED')
    expect(sfed).not.toHaveProperty('templateLink')
    expect(sfed).not.toHaveProperty('fromBook')
    expect(sfed.formula).toBe(SFED.formula)
  })

  it('holds the revision for nothing but the book’s other changes', () => {
    const project = applied()
    const next: TakeoffBookTemplate = {
      ...changed({ name: 'Deck area' }),
      template: {
        ...changed({ name: 'Deck area' }).template,
        fields: [...(template([]).fields ?? []), { id: 'tpl-new', name: 'Mix', kind: 'number' }],
      },
    }
    const taken = accept(project, next, (what) => what === 'Name Deck area')
    expect(taken.takeoffTemplates).toEqual([{ bookId: BOOK, revision: 'r1' }])
  })
})

describe('a project’s setup written back', () => {
  it('keeps its totals: a member PDF’s edit and the sheets’ setup hold none', () => {
    const project = applied()
    const document = structuredClone(markupHistory().document)
    const resolved = resolveTakeoffSetup(document, project)
    const edited = { ...document, records: structuredClone(resolved.records) }
    const folder = edited.records.takeoffFolders.find((entry) => entry.name === 'PT decks')!
    folder.name = 'Post-tensioned'
    const written = splitTakeoffSetup(edited, project, resolved.included)
    expect(written?.totals).toEqual(totalsOf(project))
    expect(written?.conditions).toBeDefined()
    const setup = projectSetupFromProject(project)
    expect(projectTakeoffOfSetup(setup, project).totals).toEqual(totalsOf(project))
  })
})

describe('a project’s own totals', () => {
  const base = () => createProjectDocument({ name: 'Job', documentId: 'j1' })
  it('adds, binding its badges; refuses as typed', () => {
    const project = applied([])
    const made = addProjectTotal(project, {
      id: 'a',
      name: 'Basement',
      formula: '[Area | Family = PT decks | Structure = Foundation]',
    }) as ProjectDocument
    expect(named(made, 'Basement').shown).toBe(true)
    expect(
      named(made, 'Basement')
        .refs?.map((ref) => ref.kind)
        .sort(),
    ).toEqual(['family', 'field', 'value'])
    expect(addProjectTotal(base(), { id: 'a', name: 'X', formula: '[Volume] + [Area]' })).toMatch(
      /Can.t add/,
    )
    expect(addProjectTotal(made, { id: 'b', name: 'basement', formula: '[Area]' })).toMatch(
      /already a total/,
    )
    expect(addProjectTotal(base(), { id: 'a', name: ' ', formula: '[Area]' })).toMatch(
      /needs a name/,
    )
  })

  it('edits and removes; a total another reads stays', () => {
    let project = addProjectTotal(base(), {
      id: 'a',
      name: 'One',
      formula: '[Area]',
    }) as ProjectDocument
    project = addProjectTotal(project, {
      id: 'b',
      name: 'Two',
      formula: '[One] / 2',
    }) as ProjectDocument
    expect(named(project, 'Two').refs).toEqual([{ kind: 'total', name: 'One', id: 'a' }])
    expect(editProjectTotal(project, 'a', { formula: '[Two]' })).toMatch(/reads/)
    expect(removeProjectTotal(project, 'a')).toMatch(/Two reads One/)
    project = editProjectTotal(project, 'b', { unit: 'sy', shown: false }) as ProjectDocument
    expect(named(project, 'Two')).toMatchObject({ unit: 'sy', shown: false })
    project = removeProjectTotal(project, 'b') as ProjectDocument
    project = removeProjectTotal(project, 'a') as ProjectDocument
    expect(project.takeoff).toBeUndefined()
  })
})

describe('the Totals tab in a project (`PO-4c`)', () => {
  const job = (documentId: string) => createProjectDocument({ name: 'Job', documentId })
  const totalsOf = (project: ProjectDocument) => projectTakeoffOf(project).totals ?? []
  const made = (project: ProjectDocument | string) => {
    if (typeof project === 'string') throw new Error(project)
    return project
  }

  it('takes what the sheet in front lists, as a read of the workbook does', () => {
    const lists = {
      folders: [{ id: 'f-slab', name: 'Slabs', parentId: null }],
      fields: [
        {
          id: 'phase',
          name: 'Phase',
          kind: 'choice',
          choices: [{ id: 'p1', name: 'One' }],
        },
      ],
    }
    const input = { id: 't', name: 'Slab', formula: '[Area | Family = Slabs | Phase = One]' }
    // By itself a member PDF's items aren't the project's.
    expect(addProjectTotal(job('m1'), input)).toBe('There is no family called Slabs.')
    const project = made(addProjectTotal(job('m1'), input, lists))
    expect(totalsOf(project)[0]?.refs?.map((ref) => ref.id)).toEqual(['f-slab', 'phase', 'p1'])
    const context = projectTotalContext(project, lists)
    expect(context.tabs).toEqual([{ id: 'f-slab', name: 'Slabs' }])
    const edited = made(
      editProjectTotal(project, 't', { formula: '[Volume | Tab = Slabs]' }, lists),
    )
    expect(totalsOf(edited)[0]?.formula).toBe('[Volume | Tab = Slabs]')
  })

  it('moves a total to a place, as a field moves', () => {
    let project = job('m2')
    for (const id of ['a', 'b', 'c'])
      project = made(addProjectTotal(project, { id, name: id, formula: '[Area]' }))
    const moved = made(moveProjectTotal(project, 'c', 0))
    expect(totalsOf(moved).map((total) => total.id)).toEqual(['c', 'a', 'b'])
    expect(moveProjectTotal(project, 'x', 0)).toBe('There is no total "x" in this project.')
  })

  it('takes a blank new total, which reads as nothing yet', () => {
    const project = made(addProjectTotal(job('m3'), { id: 'a', name: 'Total 1', formula: '' }))
    expect(totalsOf(project)[0]).toMatchObject({ formula: '', shown: true })
    expect(projectDocumentErrors(project)).toEqual([])
  })
})

describe('project-sheets-empty', () => {
  describe('an empty Sheets tab', () => {
    it('offers a project’s PDFs kept whole, not its hidden sources or other documents', () => {
      const members = [
        { documentId: 'kept', fileName: 'Sample structural set.pdf', kind: 'pdf' as const },
        {
          documentId: 'split',
          fileName: 'Volume.pdf',
          kind: 'pdf' as const,
          role: 'source' as const,
        },
        { documentId: 'bid', fileName: 'Bid', kind: 'estimate' as const },
      ]
      expect(wholePdfsOf({ members }).map(({ documentId }) => documentId)).toEqual(['kept'])
      expect(wholePdfsOf(null)).toEqual([])
    })
  })
})
