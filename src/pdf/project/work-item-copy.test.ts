/**
 * The project's linked copy of a work item follows the book: Apply maps its ids, a book change is
 * one listed change, accepted with the rest, and a book field that is no longer a work item drops
 * it on accept.
 */
import { describe, expect, it } from 'vitest'
import {
  createProjectDocument,
  projectDocumentErrors,
  type ProjectDocument,
} from '../../persistence/project-document'
import type { TakeoffTemplateField, TakeoffWorkItem } from '../../takeoff/contract/fields'
import type { TakeoffBookTemplate, TakeoffTemplate } from '../../takeoff/contract/template'
import type { PdfField } from '../model/field'
import { fieldMapOf, planTakeoffTemplate, projectWorkItemOf } from './apply-takeoff-template'
import { projectTakeoffErrors, projectTakeoffOf } from './takeoff-setup'
import { projectTemplateChanges, projectWithTemplateChanges } from './template-changes'

const BOOK = 'b1'

const WORK_ITEM: TakeoffWorkItem = {
  pricedBy: { kind: 'table', table: { id: 'tbl-mix', name: 'Concrete by mix' } },
  splitLinesBy: ['tpl-mix'],
  costUnder: { field: 'tpl-built', hosts: { 'tpl-wall': 'tpl-walls' } },
}

const fields = (workItem: TakeoffWorkItem | undefined): TakeoffTemplateField[] => [
  // First, so its copy is made before the choice fields it names have their choices.
  {
    id: 'tpl-concrete',
    name: 'Concrete',
    kind: 'number',
    quantity: 'volume',
    readOnly: true,
    default: { kind: 'formula', text: '[Area] * 0.2' },
    ...(workItem ? { workItem } : {}),
  },
  {
    id: 'tpl-mix',
    name: 'Mix',
    kind: 'choice',
    choices: [
      { id: 'tpl-4000', name: '4000' },
      { id: 'tpl-5000', name: '5000' },
    ],
  },
  {
    id: 'tpl-built',
    name: 'Built on',
    kind: 'choice',
    choices: [
      { id: 'tpl-wall', name: 'Wall' },
      { id: 'tpl-slab', name: 'Slab' },
    ],
  },
]

const template = (workItem: TakeoffWorkItem | undefined): TakeoffTemplate => ({
  groups: [
    {
      id: 'tpl-walls',
      name: 'Walls',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [],
    },
    {
      id: 'tpl-decks',
      name: 'Decks',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [{ id: 'tpl-pt', name: 'PT decks', families: [] }],
    },
  ],
  fields: fields(workItem),
  tables: [],
  summary: {},
})

const book = (workItem: TakeoffWorkItem | undefined, revision = 'r1'): TakeoffBookTemplate => ({
  bookId: BOOK,
  bookName: 'Concrete',
  revision,
  template: template(workItem),
})

let ids = 0
const newId = () => `p-${++ids}`

const applied = () => {
  const { next, refusal } = planTakeoffTemplate(
    createProjectDocument({ name: 'Job', documentId: 'j1' }),
    { book: book(WORK_ITEM), labels: null, picked: [], newId },
  )
  expect(refusal).toBeNull()
  expect(projectDocumentErrors(next)).toEqual([])
  expect(projectTakeoffErrors(projectTakeoffOf(next))).toEqual([])
  return next
}

const fieldsOf = (project: ProjectDocument) => projectTakeoffOf(project).fields ?? []
const copyOf = (project: ProjectDocument, templateId: string): PdfField =>
  fieldsOf(project).find((field) => field.templateLink?.templateId === templateId)!

const picked = (next: TakeoffBookTemplate) => [
  { book: next, accepted: 'r1', labels: { assemblies: [], items: [] } },
]
const offered = (project: ProjectDocument, next: TakeoffBookTemplate) =>
  projectTemplateChanges(project, picked(next)).filter((change) => change.kind === 'field')
const accept = (project: ProjectDocument, next: TakeoffBookTemplate, what: string) => {
  const keys = offered(project, next)
    .filter((change) => change.what === what)
    .map((change) => change.key)
  expect(keys).toHaveLength(1)
  const made = projectWithTemplateChanges(project, picked(next), new Set(keys))
  if (typeof made === 'string') throw new Error(made)
  expect(projectTakeoffErrors(projectTakeoffOf(made))).toEqual([])
  return made
}

describe('Apply copies a work item in the project’s ids (WE6)', () => {
  it('maps Priced by to the book, Split lines by and Cost under to the copies', () => {
    const project = applied()
    const concrete = copyOf(project, 'tpl-concrete')
    const mix = copyOf(project, 'tpl-mix')
    const built = copyOf(project, 'tpl-built')
    const wall = built.choices?.find((choice) => choice.templateId === 'tpl-wall')
    expect(mix.id).not.toBe('tpl-mix')
    expect(concrete.workItem).toEqual({
      pricedBy: { kind: 'table', bookId: BOOK, recordId: 'tbl-mix', name: 'Concrete by mix' },
      splitLinesBy: [mix.id],
      costUnder: { field: built.id, hosts: { [wall!.id]: 'tpl-walls' } },
    })
  })

  it('leaves out what the project has no copy of, and a Cost under with no host', () => {
    const map = fieldMapOf([], BOOK)
    expect(projectWorkItemOf(WORK_ITEM, { bookId: BOOK }, map, 'x')).toEqual({
      pricedBy: { kind: 'table', bookId: BOOK, recordId: 'tbl-mix', name: 'Concrete by mix' },
    })
    expect(projectWorkItemOf(undefined, { bookId: BOOK }, map, 'x')).toBeUndefined()
    expect(projectWorkItemOf({}, { bookId: BOOK }, map, 'x')).toEqual({})
  })
})

describe('a book change to a work item (WE6)', () => {
  it('is one change of the field, accepted with the rest', () => {
    const project = applied()
    const next = book(
      {
        pricedBy: { kind: 'item', item: { id: 'item-cy', name: '03-3000' } },
        splitLinesBy: ['tpl-mix', 'tpl-built'],
      },
      'r2',
    )
    expect(offered(project, next).map((change) => change.what)).toEqual(['Work item changed'])
    // Not listed before the book moves on (the revision is the gate).
    expect(offered(project, book(WORK_ITEM, 'r1'))).toEqual([])
    const made = accept(project, next, 'Work item changed')
    expect(copyOf(made, 'tpl-concrete').workItem).toEqual({
      pricedBy: { kind: 'item', bookId: BOOK, recordId: 'item-cy', name: '03-3000' },
      splitLinesBy: [copyOf(made, 'tpl-mix').id, copyOf(made, 'tpl-built').id],
    })
    expect(offered(made, next)).toEqual([])
  })

  it('a book field that is no longer a work item drops it on accept', () => {
    const project = applied()
    const next = book(undefined, 'r2')
    expect(offered(project, next).map((change) => change.what)).toEqual(['No longer a work item'])
    const made = accept(project, next, 'No longer a work item')
    expect(copyOf(made, 'tpl-concrete')).not.toHaveProperty('workItem')
    expect(copyOf(made, 'tpl-concrete').default).toEqual({
      kind: 'formula',
      text: '[Area] * 0.2',
    })
  })
})
