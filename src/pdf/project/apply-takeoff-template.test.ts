/**
 * Picking a template (the book's fields land as the project's linked copies).
 */
import { oldModel } from '../test-support/takeoff-fields-fixture'
import { describe, expect, it, vi } from 'vitest'
import {
  createProjectDocument,
  projectDocumentErrors,
  type ProjectDocument,
  reviseProjectDocument,
} from '../../persistence/project-document'
import { SetEditor } from '../../persistence/set-editor'
import type { TakeoffTemplateField } from '../../takeoff/contract/fields'
import type { TakeoffBookTemplate, TakeoffTemplate } from '../../takeoff/contract/template'
import { markupHistory } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import type { PdfField } from '../model/field'
import { defaultMeasurementType } from '../model/measurement-type'
import type { PdfTakeoffFolder } from '../model/takeoff'
import type { PdfCondition } from '../model/takeoff-tree'
import { pdfDocumentErrors } from '../model/validation'
import {
  applyTakeoffTemplate,
  planTakeoffTemplate,
  previewTakeoffTemplate,
  type TakeoffTemplateLabels,
  type TakeoffTemplatePlan,
} from './apply-takeoff-template'
import {
  bringIntoProject,
  bringIntoProjectClashes,
  projectTakeoffErrors,
  projectTakeoffOf,
  type ProjectTakeoffSetup,
  resolveTakeoffSetup,
  settleTakeoffSetup,
  splitTakeoffSetup,
} from './takeoff-setup'
import { createBoardDocument } from '../../board/document'
import type { BoardClip } from '../../board/model'
import { clipOf } from '../board/edits'
import { updateBoardClipToRevision } from './board-update'
import type { IssuePair } from './register'

/** The book's Production field (a former category set, F14) and Factor, which its choices bring. */
const fieldsOf = (mark: string): TakeoffTemplateField[] => [
  {
    id: `${mark}-prod`,
    name: 'Production',
    kind: 'choice',
    splitRows: true,
    choices: [
      { id: `${mark}-base`, name: 'Base', brings: { [`${mark}-factor`]: 1 } },
      { id: `${mark}-nic`, name: 'NIC' },
    ],
  },
  { id: `${mark}-factor`, name: 'Factor', kind: 'number' },
  { id: `${mark}-thick`, name: 'Thickness', kind: 'length' },
]

const template = (mark: string, extra: Partial<TakeoffTemplate> = {}): TakeoffTemplate => ({
  groups: [
    {
      id: `${mark}-walls`,
      name: 'Walls',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [
        {
          id: `${mark}-cip`,
          name: 'CIP walls',
          families: [{ id: `${mark}-extra`, name: 'Extras', extra: true, families: [] }],
          classRecord: { id: `${mark}-asm`, name: 'A.100', kind: 'assembly' },
          fieldDefaults: {
            [`${mark}-prod`]: { kind: 'constant', value: 'Base' },
            [`${mark}-thick`]: { kind: 'constant', value: 200 },
          },
          drawnAs: 'linear',
          rules: { drawFrom: { band: `${mark}-thick` } },
        },
      ],
    },
  ],
  fields: fieldsOf(mark),
  tables: [],
  summary: {},
  ...extra,
})

/** `body` with book field `id` changed by `change`. */
const withBookField = (
  body: TakeoffTemplate,
  id: string,
  change: (field: TakeoffTemplateField) => TakeoffTemplateField,
): TakeoffTemplate => ({
  ...body,
  fields: (body.fields ?? []).map((field) => (field.id === id ? change(field) : field)),
})

const book = (id: string, trade: string | undefined, body = template(id)): TakeoffBookTemplate => ({
  bookId: id,
  bookName: `Book ${id}`,
  ...(trade === undefined ? {} : { trade }),
  revision: `${id}-rev-1`,
  template: body,
})

const labels: TakeoffTemplateLabels = {
  assemblies: [
    {
      id: 'a-asm',
      code: 'A.100',
      name: 'Wall',
      unit: 'LF',
      variables: [{ id: 'a-var', name: 'Length' }] as never,
      specs: [{ id: 'a-spec', name: 'Finish', choices: [{ code: 'A', label: 'A' }] }],
    },
  ],
  items: [],
}

const clonePdfDocument = (document: PdfDocument) => structuredClone(document)

let counter = 0
const newId = () => `id-${++counter}`
const empty = () => createProjectDocument({ name: 'Job', documentId: 'proj-1' })

function plan(
  project: ProjectDocument,
  which: TakeoffBookTemplate,
  picked: readonly TakeoffBookTemplate[] = [],
): TakeoffTemplatePlan {
  return planTakeoffTemplate(project, { book: which, labels, picked, newId })
}

/** A project with a priced condition in a folder and a field, both named as the template's. */
function working(): ProjectDocument {
  const slab = {
    ...defaultMeasurementType('measure-area'),
    id: 'slab',
    name: 'Slab',
    folderId: 'own',
    order: 0,
  } as PdfCondition
  return {
    ...empty(),
    members: [{ documentId: 'pdf-1', fileName: 'a.pdf' }],
    takeoff: {
      conditions: {
        folders: [{ id: 'own', name: 'Walls', parentId: null, order: 3 }],
        conditions: [slab],
      },
      fields: [{ id: 'mine', name: 'Production', kind: 'choice', order: 0, choices: [] }],
    } as ProjectDocument['takeoff'],
  }
}

const foldersOf = (project: ProjectDocument) => projectTakeoffOf(project).conditions?.folders ?? []
const fieldsIn = (project: ProjectDocument) => projectTakeoffOf(project).fields ?? []
const copyOf = (project: ProjectDocument, templateId: string, bookId = 'a') =>
  fieldsIn(project).find(
    (field) =>
      field.templateLink?.bookId === bookId && field.templateLink.templateId === templateId,
  )!

describe('planTakeoffTemplate', () => {
  it('brings a template’s holes field and a family’s Formed area with their defaults (HF12)', () => {
    const text = 'if([Hole area] < 25sf, "Blockout", "Opening")'
    const formed = '[Area] + [Hole area · Hole type: Blockout]'
    const base = template('a')
    const [group] = base.groups
    const [family] = group.families
    const body: TakeoffTemplate = {
      ...base,
      groups: [
        {
          ...group,
          families: [
            {
              ...family,
              fieldDefaults: {
                ...family.fieldDefaults,
                'a-formed': { kind: 'formula', text: formed },
              },
            },
          ],
        },
      ],
      fields: [
        ...(base.fields ?? []),
        {
          id: 'a-hole-type',
          name: 'Hole type',
          kind: 'choice',
          appliesTo: 'holes',
          usedBy: ['a-cip'],
          choices: [
            { id: 'a-opening', name: 'Opening' },
            { id: 'a-blockout', name: 'Blockout' },
          ],
          default: { kind: 'formula', text },
        },
        { id: 'a-formed', name: 'Formed area', kind: 'number', quantity: 'area' },
      ],
    }
    const { next, refusal } = plan(empty(), book('a', 'Concrete', body))
    expect(refusal).toBeNull()
    expect(projectTakeoffErrors(projectTakeoffOf(next))).toEqual([])
    const holeType = copyOf(next, 'a-hole-type')
    expect(holeType).toMatchObject({
      name: 'Hole type',
      appliesTo: 'holes',
      default: { kind: 'formula', text },
    })
    expect(holeType.splitRows).toBeUndefined()
    const folder = foldersOf(next).find((entry) => entry.name === 'CIP walls')!
    expect(holeType.usedBy).toEqual([folder.id])
    // The name stays: `Formed area` is no protected measure.
    const made = copyOf(next, 'a-formed')
    expect(made.name).toBe('Formed area')
    expect(folder.family?.fieldDefaults?.[made.id]).toEqual({ kind: 'formula', text: formed })
  })

  it('writes groups, families and fields to the project with links, keeping template ids', () => {
    const { next, refusal } = plan(empty(), book('a', 'Concrete'))
    expect(refusal).toBeNull()
    expect(projectDocumentErrors(next)).toEqual([])
    expect(projectTakeoffErrors(projectTakeoffOf(next))).toEqual([])
    expect(next.takeoffTemplates).toEqual([{ bookId: 'a', revision: 'a-rev-1' }])
    const [walls, cip, extras] = foldersOf(next)
    expect(walls).toMatchObject({
      name: 'Walls',
      parentId: null,
      templateLink: { bookId: 'a', templateId: 'a-walls' },
    })
    expect(walls.family).toBeUndefined()
    expect(cip).toMatchObject({
      parentId: walls.id,
      templateLink: { bookId: 'a', templateId: 'a-cip' },
    })
    expect(extras).toMatchObject({ parentId: cip.id })
    const production = copyOf(next, 'a-prod')
    const factor = copyOf(next, 'a-factor')
    expect(production).toMatchObject({ name: 'Production', kind: 'choice', splitRows: true })
    expect(production.choices?.map((choice) => choice.templateId)).toEqual(['a-base', 'a-nic'])
    // F7: what a choice brings goes by the project's field ids.
    expect(production.choices?.[0].brings).toEqual({ [factor.id]: 1 })
    expect(fieldsIn(next).map((field) => field.order)).toEqual([0, 1, 2, 3])
  })

  it('gives a project’s copy of a family its class by code and id, its defaults by field, no pricing', () => {
    const { next } = plan(empty(), book('a', 'Concrete'))
    const family = foldersOf(next)[1].family!
    const production = copyOf(next, 'a-prod')
    const thickness = copyOf(next, 'a-thick')
    // WE8: a family gives no pricing; WE30: its lines' class, with the template's book.
    expect(family).not.toHaveProperty('pricing')
    expect(family.classRecord).toEqual({ bookId: 'a', assemblyCode: 'A.100', recordId: 'a-asm' })
    // WE23: the Extras family keeps its mark.
    expect(foldersOf(next)[2].family).toEqual({ extra: true })
    expect(family.fieldDefaults).toEqual({
      [production.id]: { kind: 'constant', value: 'Base' },
      [thickness.id]: { kind: 'constant', value: 200 },
    })
    expect(family.drawFrom).toEqual({ band: thickness.id })
    expect(family.drawnAs).toBe('linear')
    expect(oldModel(family).inputFields).toBeUndefined()
    expect(oldModel(family).categoryDefaults).toBeUndefined()
  })

  it('keeps the class’s id with no labels to read', () => {
    const { next } = planTakeoffTemplate(empty(), {
      book: book('a', 'Concrete'),
      labels: null,
      picked: [],
      newId,
    })
    expect(foldersOf(next)[1].family?.classRecord?.recordId).toBe('a-asm')
  })

  it('lands Used by on the folders it landed, and leaves a project’s own list after (U1, TK29)', () => {
    const limited = withBookField(template('a'), 'a-prod', (field) => ({
      ...field,
      usedBy: ['a-cip'],
      choices: field.choices?.map((choice, at) =>
        at ? { ...choice, usedBy: ['a-extra'] } : choice,
      ),
    }))
    const first = plan(empty(), book('a', 'Concrete', limited)).next
    const cip = foldersOf(first).find((entry) => entry.name === 'CIP walls')!
    const extras = foldersOf(first).find((entry) => entry.name === 'Extras')!
    expect(copyOf(first, 'a-prod').usedBy).toEqual([cip.id])
    expect(copyOf(first, 'a-prod').choices?.[1].usedBy).toEqual([extras.id])
    expect(projectTakeoffErrors(projectTakeoffOf(first))).toEqual([])
    const edited = reviseProjectDocument(first, (draft) => {
      draft.takeoff = {
        ...draft.takeoff,
        fields: fieldsIn(first).map(({ usedBy: _gone, ...field }) => field),
      } as ProjectDocument['takeoff']
    })
    const again = planTakeoffTemplate(edited, {
      book: book(
        'a',
        'Concrete',
        withBookField(limited, 'a-prod', (field) => ({ ...field, usedBy: ['a-walls'] })),
      ),
      labels: null,
      picked: [],
      newId,
    })
    expect(copyOf(again.next, 'a-prod').usedBy).toBeUndefined()
  })

  it('keeps a list naming only what is gone: empty would mean every family (TK28)', () => {
    const limited = withBookField(template('a'), 'a-prod', (field) => ({
      ...field,
      usedBy: ['a-deleted'],
    }))
    const { next } = plan(empty(), book('a', 'Concrete', limited))
    expect(copyOf(next, 'a-prod').usedBy).toEqual(['a-deleted'])
  })

  it('brings the Levels field’s several values, new or on a field already held (F11, WB59)', () => {
    const several = withBookField(template('a'), 'a-prod', (field) => ({
      ...field,
      several: 'copies',
    }))
    expect(copyOf(plan(empty(), book('a', 'Concrete', several)).next, 'a-prod').several).toBe(
      'copies',
    )
    const first = plan(empty(), book('a', 'Concrete')).next
    expect(copyOf(first, 'a-prod').several).toBeUndefined()
    const again = plan(first, book('a', 'Concrete', several))
    expect(copyOf(again.next, 'a-prod').several).toBe('copies')
    expect(again.lands).toEqual([{ kind: 'field', name: 'Several on a markup', in: 'Production' }])
    expect(again.waits).toEqual([])
  })

  it('applying twice adds nothing', () => {
    const source = book('a', 'Concrete')
    const once = plan(empty(), source).next
    const twice = plan(once, source)
    expect(twice.next).toBe(once)
    expect(twice.lands).toEqual([])
    expect(twice.refusal).toBeNull()
  })

  it('previews what lands', () => {
    const { lands } = plan(empty(), book('a', 'Concrete'))
    expect(lands).toEqual([
      { kind: 'field', name: 'Production' },
      { kind: 'field', name: 'Factor' },
      { kind: 'field', name: 'Thickness' },
      { kind: 'tab', name: 'Walls' },
      { kind: 'family', name: 'CIP walls', in: 'Walls' },
      { kind: 'family', name: 'Extras', in: 'CIP walls' },
    ])
  })

  it('keeps two trades with one name apart, each with its own links and the trade shown', () => {
    const concrete = book('a', 'Concrete')
    const drywall = book('b', 'Drywall')
    const first = plan(empty(), concrete).next
    const second = plan(first, drywall, [concrete])
    expect(second.refusal).toBeNull()
    expect(projectTakeoffErrors(projectTakeoffOf(second.next))).toEqual([])
    const tabs = foldersOf(second.next).filter((folder) => folder.parentId === null)
    expect(tabs.map((tab) => [tab.name, tab.templateLink?.bookId])).toEqual([
      ['Walls', 'a'],
      ['Walls (Drywall)', 'b'],
    ])
    expect(tabs[1].order).toBeGreaterThan(tabs[0].order)
    const ours = copyOf(second.next, 'a-prod')
    const theirs = copyOf(second.next, 'b-prod', 'b')
    expect([ours.name, theirs.name]).toEqual(['Production', 'Production (Drywall)'])
    expect(ours.id).not.toBe(theirs.id)
    expect(second.lands).toContainEqual({
      kind: 'field',
      name: 'Production',
      as: 'Production (Drywall)',
    })
    // Each family's defaults stay with its own trade's field.
    const defaults = foldersOf(second.next)
      .filter((folder) => folder.family?.classRecord)
      .map((folder) => Object.keys(folder.family!.fieldDefaults ?? {})[0])
    expect(defaults).toEqual([ours.id, theirs.id])
    // Applying either again adds nothing.
    expect(plan(second.next, concrete, [drywall]).next).toBe(second.next)
    expect(plan(second.next, drywall, [concrete]).next).toBe(second.next)
  })

  it('takes one template per trade, trades folded', () => {
    const concrete = book('a', 'Concrete')
    const first = plan(empty(), concrete).next
    const rival = plan(first, book('b', '  CONCRETE '), [concrete])
    expect(rival.refusal).toContain('one template per trade')
    expect(rival.next).toBe(first)
  })

  it('lets books with no trade stand apart, told by their book', () => {
    const blank = book('c', undefined)
    const other = plan(plan(empty(), blank).next, book('d', '  '), [blank])
    expect(other.refusal).toBeNull()
    expect(
      fieldsIn(other.next)
        .filter((field) => field.templateLink?.templateId.endsWith('-prod'))
        .map((field) => field.name),
    ).toEqual(['Production', 'Production (Book d)'])
  })

  it('refuses a tree too deep for a project, changing nothing', () => {
    const deep = template('a')
    const leaf = { id: 'deep', name: 'Deep', families: [] }
    const body: TakeoffTemplate = {
      ...deep,
      groups: [
        {
          ...deep.groups[0],
          families: [
            {
              id: 'f1',
              name: 'F1',
              families: [{ id: 'f2', name: 'F2', families: [leaf] }],
            },
          ],
        },
      ],
    }
    const project = empty()
    const planned = plan(project, book('a', 'Concrete', body))
    expect(planned.refusal).toContain('cannot be applied')
    expect(planned.next).toBe(project)
  })

  it('moves nothing existing: no folder, condition, field, book or rows change', () => {
    const before = working()
    const planned = plan(before, book('a', 'Concrete'))
    const after = planned.next
    expect(planned.refusal).toBeNull()
    const was = projectTakeoffOf(before)
    const now = projectTakeoffOf(after)
    expect(now.conditions?.conditions).toEqual(was.conditions?.conditions)
    expect(now.conditions?.folders[0]).toEqual(was.conditions?.folders[0])
    expect(now.fields?.[0]).toEqual(was.fields?.[0])
    expect(after.costBookIds).toBe(before.costBookIds)
    expect(after.takeoffRows).toBe(before.takeoffRows)
    // Never merged by name: the condition stays in the project's own folder, with no family.
    const walls = now.conditions!.folders.filter((folder) => folder.parentId === null)
    expect(walls.map((folder) => folder.name)).toEqual(['Walls', 'Walls (Concrete)'])
    expect(walls[1].order).toBe(4)
    expect(copyOf(after, 'a-prod').name).toBe('Production (Concrete)')
  })

  it('brings a new field’s default onto a project with work, and names the families it reaches (WE38)', () => {
    const withDefault = withBookField(template('a'), 'a-factor', (field) => ({
      ...field,
      default: { kind: 'constant', value: 9 },
    }))
    const source = book('a', 'Concrete', withDefault)

    const fresh = plan(empty(), source)
    expect(fresh.waits).toEqual([])
    expect(fresh.familiesWithNewDefaults).toEqual([])
    expect(copyOf(fresh.next, 'a-factor').default).toEqual({ kind: 'constant', value: 9 })

    // The old hold-back left this off (WB72 as first built); every work item reading it went blank.
    const worked = plan(working(), source)
    expect(worked.waits).toEqual([])
    expect(copyOf(worked.next, 'a-factor').default).toEqual({ kind: 'constant', value: 9 })
    // The project's own Walls folder holds the Slab, which the new default reaches.
    expect(worked.familiesWithNewDefaults).toEqual(['Walls'])
  })

  it('names no existing family a new default does not reach', () => {
    // Factor has no default here, and the families' defaults land on new folders only.
    expect(plan(working(), book('a', 'Concrete')).familiesWithNewDefaults).toEqual([])
    const limited = withBookField(template('a'), 'a-factor', (field) => ({
      ...field,
      default: { kind: 'constant', value: 9 },
      usedBy: ['a-cip'],
    }))
    const source = book('a', 'Concrete', limited)
    // A plain folder is reached by every field (WB49), so the project's own Walls folder is.
    expect(plan(working(), source).familiesWithNewDefaults).toEqual(['Walls'])
    // A family of the project's own is not: the field is Used by the template's CIP walls only.
    const start = working()
    const setup = projectTakeoffOf(start)
    const owned: ProjectDocument = {
      ...start,
      takeoff: {
        ...setup,
        conditions: {
          ...setup.conditions!,
          folders: [{ ...setup.conditions!.folders[0]!, family: { extra: true } }],
        },
      } as ProjectDocument['takeoff'],
    }
    expect(plan(owned, source).familiesWithNewDefaults).toEqual([])
  })

  it('adds the choices a linked field has gained, by template id, with what they bring (WE38)', () => {
    const source = book('a', 'Concrete')
    const applied: ProjectDocument = {
      ...plan(empty(), source).next,
      members: [{ documentId: 'pdf-1', fileName: 'a.pdf' }],
    }
    const grown = book(
      'a',
      'Concrete',
      withBookField(template('a'), 'a-prod', (field) => ({
        ...field,
        choices: [
          ...(field.choices ?? []),
          { id: 'a-high', name: 'High bay', brings: { 'a-factor': 2 } },
          { id: 'a-plain', name: 'Plain' },
          { id: 'a-clash', name: 'nic' },
        ],
      })),
    )
    const again = plan(applied, grown)
    expect(again.lands).toEqual([
      { kind: 'choice', name: 'High bay', in: 'Production' },
      { kind: 'choice', name: 'Plain', in: 'Production' },
    ])
    // Only a name the project's own choice holds cannot land.
    expect(again.waits.map((row) => row.name)).toEqual(['Production › nic'])
    const copy = copyOf(again.next, 'a-prod')
    const factor = copyOf(again.next, 'a-factor')
    expect(copy.choices?.find((entry) => entry.templateId === 'a-high')?.brings).toEqual({
      [factor.id]: 2,
    })
    expect(copy.choices?.find((entry) => entry.templateId === 'a-plain')?.name).toBe('Plain')
    expect(again.next.takeoffTemplates).toEqual(applied.takeoffTemplates)
    // The families the first apply made are existing now, and what High bay brings reaches them.
    expect(again.familiesWithNewDefaults).toEqual(['CIP walls', 'Extras'])
  })

  it('keeps a choice the project renamed in its copy when a family default names the book’s', () => {
    const first = plan(empty(), book('a', 'Concrete')).next
    const renamed = reviseProjectDocument(first, (draft) => {
      const takeoff = draft.takeoff as ProjectTakeoffSetup
      takeoff.fields = takeoff.fields!.map((field) =>
        field.templateLink?.templateId === 'a-prod'
          ? {
              ...field,
              choices: field.choices!.map((choice) =>
                choice.templateId === 'a-base' ? { ...choice, name: 'Standard' } : choice,
              ),
            }
          : field,
      )
    })
    const decks = book('a', 'Concrete', {
      ...template('a'),
      groups: [
        ...template('a').groups,
        {
          id: 'a-decks',
          name: 'Decks',
          columns: { order: [], hidden: [] },
          summaryBlock: {},
          families: [
            {
              id: 'a-pt',
              name: 'PT decks',
              fieldDefaults: { 'a-prod': { kind: 'constant', value: 'Base' } },
              families: [],
            },
          ],
        },
      ],
    })
    const next = plan(renamed, decks).next
    const pt = foldersOf(next).find((folder) => folder.name === 'PT decks')!
    expect(pt.family?.fieldDefaults).toEqual({
      [copyOf(next, 'a-prod').id]: { kind: 'constant', value: 'Standard' },
    })
  })

  it('adopts a project’s field the book took by Add to the book, by its id (F15)', () => {
    const own: PdfField = {
      id: 'a-thick',
      name: 'Thickness',
      kind: 'length',
      order: 0,
    }
    const project = reviseProjectDocument(empty(), (draft) => {
      draft.takeoff = { fields: [own] } as ProjectDocument['takeoff']
    })
    const { next, lands } = plan(project, book('a', 'Concrete'))
    const adopted = fieldsIn(next).find((field) => field.id === 'a-thick')!
    expect(adopted.templateLink).toEqual({ bookId: 'a', templateId: 'a-thick' })
    expect(fieldsIn(next).filter((field) => field.name.startsWith('Thickness'))).toHaveLength(1)
    expect(lands).toContainEqual({ kind: 'field', name: 'Thickness' })
  })

  it('keeps the revision first accepted when a later apply adds', () => {
    const first = plan(empty(), book('a', 'Concrete')).next
    const later = book('a', 'Concrete', {
      ...template('a'),
      groups: [
        ...template('a').groups,
        {
          id: 'a-decks',
          name: 'Decks',
          columns: { order: [], hidden: [] },
          summaryBlock: {},
          families: [],
        },
      ],
    })
    const next = plan(first, { ...later, revision: 'a-rev-2' }).next
    expect(foldersOf(next).some((folder) => folder.name === 'Decks')).toBe(true)
    expect(next.takeoffTemplates).toEqual([{ bookId: 'a', revision: 'a-rev-1' }])
  })
})

function pdf(change?: (records: PdfDocument['records']) => void): PdfDocument {
  const document = structuredClone(markupHistory().document) as PdfDocument
  change?.(document.records)
  return document
}

describe('a template’s copy in a member PDF', () => {
  it('reaches the PDF valid, and keeps its links and the family’s class through a read back', () => {
    const { next } = plan(empty(), book('a', 'Concrete'))
    const base = pdf()
    const resolved = resolveTakeoffSetup(base, next)
    const document = { ...base, records: resolved.records }
    expect(pdfDocumentErrors(document)).toEqual([])
    const folders = document.records.takeoffFolders
    expect(folders.find((f) => f.name === 'Walls')?.templateLink?.templateId).toBe('a-walls')
    expect(
      document.records.fields?.find((field) => field.name === 'Production')?.choices?.[0]
        .templateId,
    ).toBe('a-base')
    expect(splitTakeoffSetup(document, next, resolved.included)).toBeNull()
    // WE8: a family gives no pricing, so no pricing link is there to lock; its class is copied.
    expect(folders.find((f) => f.name === 'CIP walls')?.family?.classRecord?.recordId).toBe('a-asm')
  })

  /** `next` resolved into a PDF, settled as the sync does, then an edit of the family there. */
  function editedInPdf(next: ProjectDocument, own: (records: PdfDocument['records']) => void) {
    const base = pdf(own)
    const resolved = resolveTakeoffSetup(base, next)
    const document = clonePdfDocument(base)
    document.records = {
      ...document.records,
      takeoffFolders: resolved.records.takeoffFolders,
      measurementTypes: resolved.records.measurementTypes,
      fields: resolved.records.fields,
    }
    settleTakeoffSetup(base, document)
    expect(pdfDocumentErrors(document)).toEqual([])
    const family = document.records.takeoffFolders.find((folder) => folder.family?.classRecord)!
    family.family!.measureTo = 'centerline'
    return { document, resolved, family }
  }

  it('keeps a family’s defaults through a PDF that has its own field of that name', () => {
    const { next } = plan(empty(), book('a', 'Concrete'))
    const production = copyOf(next, 'a-prod')
    const { document, resolved, family } = editedInPdf(next, (records) => {
      records.fields = [{ id: 'pdf-prod', name: 'Production', kind: 'choice', order: 9 }]
    })
    // The project's copy is in the PDF, by id, beside the PDF's own, and the family still names it.
    expect(resolved.skipped).toEqual([])
    expect(resolved.included.has(production.id)).toBe(true)
    const shown = document.records.fields!.find((entry) => entry.id === production.id)!
    expect(shown.templateLink).toEqual(production.templateLink)
    expect(shown.name).not.toBe('Production')
    expect(family.family?.fieldDefaults?.[production.id]).toEqual({
      kind: 'constant',
      value: 'Base',
    })
    // And nothing the PDF needed to show it comes back to the project.
    const written = splitTakeoffSetup(document, next, resolved.included)!
    const after = written.conditions as { folders: PdfTakeoffFolder[] }
    const saved = after.folders.find((folder) => folder.id === family.id)!
    expect(saved.family?.fieldDefaults?.[production.id]).toEqual({
      kind: 'constant',
      value: 'Base',
    })
    expect(saved.family?.measureTo).toBe('centerline')
    expect(
      (written as ProjectTakeoffSetup).fields?.find((entry) => entry.id === production.id)?.name,
    ).toBe('Production')
  })

  it('keeps a template folder in a PDF that has its own of that name, with what is under it', () => {
    const { next } = plan(empty(), book('a', 'Concrete'))
    const tab = foldersOf(next)[0]
    const { document, resolved, family } = editedInPdf(next, (records) => {
      records.takeoffFolders.push({ id: 'pdf-walls', name: 'Walls', parentId: null, order: 9 })
    })
    expect(resolved.skipped).toEqual([])
    expect(document.records.takeoffFolders.find((f) => f.id === tab.id)?.name).not.toBe('Walls')
    expect(family.parentId).toBe(tab.id)
    const written = splitTakeoffSetup(document, next, resolved.included)!
    const folders = (written.conditions as { folders: PdfTakeoffFolder[] }).folders
    expect(folders.find((f) => f.id === tab.id)?.name).toBe('Walls')
    expect(folders.some((f) => f.id === 'pdf-walls')).toBe(false)
  })

  it('keeps a default of the project’s own field left out of a PDF', () => {
    const start = plan(empty(), book('a', 'Concrete')).next
    const own: PdfField = { id: 'mine', name: 'Phases', kind: 'choice', order: 5, choices: [] }
    const next: ProjectDocument = {
      ...start,
      takeoff: {
        ...start.takeoff,
        fields: [...fieldsIn(start), { ...own, choices: [{ id: 'one', name: 'One' }] }],
      } as ProjectDocument['takeoff'],
    }
    const family = foldersOf(next)[1]
    family.family!.fieldDefaults = {
      ...family.family!.fieldDefaults,
      [own.id]: { kind: 'constant', value: 'One' },
    }
    const { document, resolved } = editedInPdf(next, (records) => {
      records.fields = [{ id: 'pdf-phases', name: 'Phases', kind: 'number', order: 9 }]
    })
    expect(resolved.skipped).toEqual(['Phases'])
    // The PDF is valid without it: left in, the whole setup would be refused there.
    expect(
      document.records.takeoffFolders.find((f) => f.id === family.id)?.family?.fieldDefaults?.[
        own.id
      ],
    ).toBeUndefined()
    const written = splitTakeoffSetup(document, next, resolved.included)!
    const saved = (written.conditions as { folders: PdfTakeoffFolder[] }).folders.find(
      (folder) => folder.id === family.id,
    )!
    expect(saved.family?.fieldDefaults).toEqual(family.family!.fieldDefaults)
    expect(saved.family?.measureTo).toBe('centerline')
  })

  it('merges no PDF item into a template’s by name in Bring into project', () => {
    const { next } = plan(empty(), book('a', 'Concrete'))
    const document = pdf((records) => {
      records.takeoffFolders.push({ id: 'pdf-walls', name: 'Walls', parentId: null, order: 9 })
      records.fields = [{ id: 'pdf-prod', name: 'Production', kind: 'choice', order: 9 }]
    })
    const clash = bringIntoProjectClashes(document, next).find((c) => c.kind === 'field')
    expect(clash?.choices).toEqual(['skip', 'rename'])
    const result = bringIntoProject(document, next, new Map([[clash!.key, 'replace']]))
    expect(result.idMap.has('pdf-walls')).toBe(false)
    expect(result.idMap.has('pdf-prod')).toBe(false)
    expect(result.renames.get('pdf-walls')).toBe('Walls (2)')
    const folders = (result.takeoff.conditions as { folders: { id: string; name: string }[] })
      .folders
    expect(folders.find((folder) => folder.id === 'pdf-walls')?.name).toBe('Walls (2)')
  })
})

/** 755 Fig as the log has it: 16 and 3 in folders named as families, 6 others. */
function fig(): ProjectDocument {
  const condition = (id: string, folderId: string | null, kind = 'measure-polylength') =>
    ({
      ...defaultMeasurementType(kind as 'measure-polylength'),
      id,
      name: `Condition ${id}`,
      folderId,
      order: 0,
    }) as PdfCondition
  return {
    ...empty(),
    takeoff: {
      conditions: {
        folders: [
          { id: 'beams', name: 'Beams', parentId: null, order: 0 },
          { id: 'columns', name: ' columns ', parentId: null, order: 1 },
          { id: 'other', name: 'Misc', parentId: null, order: 2 },
        ],
        conditions: [
          ...Array.from({ length: 16 }, (_, at) => condition(`b${at}`, 'beams')),
          ...Array.from({ length: 3 }, (_, at) => condition(`c${at}`, 'columns')),
          ...Array.from({ length: 4 }, (_, at) => condition(`m${at}`, 'other')),
          condition('l0', null),
          condition('l1', null),
        ],
      },
    },
  }
}

const family = (id: string, name: string, priced = true) => ({
  id,
  name,
  families: [],
  ...(priced ? { classRecord: { id: `${id}-asm`, name: id, kind: 'assembly' as const } } : {}),
})

const figBook = () =>
  book('fig', 'Concrete', {
    groups: [
      {
        id: 'frame',
        name: 'Frame',
        columns: { order: [], hidden: [] },
        summaryBlock: {},
        families: [family('f-beams', 'Beams'), family('f-columns', 'Column')],
      },
      {
        id: 'walls',
        name: 'Walls',
        columns: { order: [], hidden: [] },
        summaryBlock: {},
        families: [family('f-misc', 'Misc', false)],
      },
    ],
    tables: [],
    summary: {},
  })

describe('matches for existing work (WB72)', () => {
  it('proposes folders by name, with what each holds, and counts the rest', () => {
    const { matches, unsorted } = plan(fig(), figBook())
    expect(
      matches.map(({ folderName, familyName, conditions }) => [folderName, familyName, conditions]),
    ).toEqual([
      ['Beams', 'Beams', 16],
      ['columns', 'Column', 3],
    ])
    expect(unsorted).toBe(6)
  })

  it('offers no template family that gives nothing: it would change nothing', () => {
    expect(plan(fig(), figBook()).matches.some((match) => match.folderName === 'Misc')).toBe(false)
  })

  it('leaves conditions a family holds, a Default and a linked folder alone', () => {
    const start = fig()
    const setup = projectTakeoffOf(start).conditions!
    const held = {
      ...start,
      takeoff: {
        ...start.takeoff,
        conditions: {
          folders: setup.folders.map((folder) =>
            folder.id === 'beams'
              ? { ...folder, family: { classRecord: { bookId: 'x', assemblyCode: 'A' } } }
              : folder,
          ),
          conditions: [...setup.conditions, defaultMeasurementType('measure-area') as PdfCondition],
        },
      },
    }
    const { matches, unsorted } = plan(held, figBook())
    expect(matches.map((match) => match.folderName)).toEqual(['columns'])
    expect(unsorted).toBe(6)
  })

  it('finds the matches again on a template already applied', () => {
    const once = plan(fig(), figBook()).next
    const again = plan(once, figBook(), [])
    expect(again.lands).toEqual([])
    expect(again.matches).toHaveLength(2)
  })

  it('says nothing about folders where a project has no conditions', () => {
    const { matches, unsorted } = plan(empty(), figBook())
    expect(matches).toEqual([])
    expect(unsorted).toBe(0)
  })

  describe('applied', () => {
    const history = (start: ProjectDocument) => {
      let stored = start
      const library = {
        readProject: async () => structuredClone(stored),
        saveProject: async (next: ProjectDocument) => {
          stored = next
          return next
        },
      }
      const editor = new SetEditor(library as never, () => null)
      const figure = figBook()
      return {
        editor,
        stored: () => stored,
        deps: {
          editor,
          link: async () =>
            ({
              takeoffBookTemplate: async () => figure,
              books: async () => [{ ...labels!, documentId: 'fig', name: 'Book fig' }],
            }) as never,
        },
      }
    }
    const inFolder = (project: ProjectDocument, id: string) => {
      const setup = projectTakeoffOf(project).conditions!
      const type = setup.conditions.find((entry) => entry.id === id)!
      return setup.folders.find((folder) => folder.id === type.folderId)?.name ?? null
    }

    it('moves only what stays ticked, in one step that one undo takes back whole', async () => {
      const start = fig()
      const { editor, deps, stored } = history(start)
      const refusal = await applyTakeoffTemplate(deps, start.documentId, 'fig', {
        moves: ['beams'],
      })
      expect(refusal).toBeNull()
      expect(inFolder(stored(), 'b0')).toBe('Beams')
      expect(
        projectTakeoffOf(stored()).conditions?.conditions.filter((type) =>
          type.id.startsWith('b'),
        )[0]?.folderId,
      ).not.toBe('beams')
      expect(inFolder(stored(), 'c0')).toBe(' columns ')
      expect(editor.nextStep(start.documentId)).toBe('Apply Book fig template')
      expect((await editor.undo(start.documentId)).ok).toBe(true)
      expect(stored().takeoff).toEqual(start.takeoff)
      expect(editor.nextStep(start.documentId)).toBeNull()
    })

    it('changes no quantity: a drawn size stays on the condition (WB69)', async () => {
      const start = fig()
      const setup = projectTakeoffOf(start).conditions!
      const sized = {
        ...start,
        takeoff: {
          conditions: {
            ...setup,
            conditions: setup.conditions.map((type) =>
              type.id === 'b0'
                ? ({
                    ...type,
                    drawAs: 'band',
                    thicknessMm: 609.6,
                    quantities: { heightMm: 965.2 },
                  } as PdfCondition)
                : type,
            ),
          },
        },
      }
      const { deps, stored } = history(sized)
      await applyTakeoffTemplate(deps, sized.documentId, 'fig', { moves: ['beams'] })
      const moved = projectTakeoffOf(stored()).conditions?.conditions.find(
        (type) => type.id === 'b0',
      )
      expect(moved).toMatchObject({ thicknessMm: 609.6, quantities: { heightMm: 965.2 } })
    })

    it('moves nothing when asked for nothing, as a template picked at New project', async () => {
      const start = fig()
      const { deps, stored } = history(start)
      await applyTakeoffTemplate(deps, start.documentId, 'fig')
      expect(inFolder(stored(), 'b0')).toBe('Beams')
      expect(
        projectTakeoffOf(stored()).conditions?.conditions.find((type) => type.id === 'b0')
          ?.folderId,
      ).toBe('beams')
    })
  })
})

describe('running over the project’s history', () => {
  const run = (start: ProjectDocument, concrete = book('a', 'Concrete')) => {
    let stored = start
    let saves = 0
    const library = {
      readProject: async () => structuredClone(stored),
      saveProject: async (next: ProjectDocument) => {
        saves++
        stored = next
        return next
      },
    }
    const editor = new SetEditor(library as never, () => null)
    return {
      editor,
      saves: () => saves,
      stored: () => stored,
      deps: {
        editor,
        link: async () =>
          ({
            takeoffBookTemplate: async (id: string) => (id === 'a' ? concrete : null),
            books: async () => [{ ...labels!, documentId: 'a', name: 'Book a' }],
          }) as never,
      },
    }
  }

  it('previews without saving; applying is one step that one undo takes back whole', async () => {
    const start = working()
    const { editor, deps, saves, stored } = run(start)
    const preview = await previewTakeoffTemplate(deps, start.documentId, 'a')
    expect(preview.lands.length).toBeGreaterThan(0)
    expect(preview).not.toHaveProperty('next')
    expect(saves()).toBe(0)

    expect(await applyTakeoffTemplate(deps, start.documentId, 'a')).toBeNull()
    expect(saves()).toBe(1)
    expect(stored().takeoffTemplates).toHaveLength(1)
    expect(editor.nextStep(start.documentId)).toBe('Apply Book a template')

    expect(await applyTakeoffTemplate(deps, start.documentId, 'a')).toBeNull()
    expect(saves()).toBe(1)

    expect((await editor.undo(start.documentId)).ok).toBe(true)
    expect(stored().takeoff).toEqual(start.takeoff)
    expect(stored().takeoffTemplates).toBeUndefined()
    expect(editor.nextStep(start.documentId)).toBeNull()
  })

  it('brings every default onto a project with work, and one undo takes them off again (WE38)', async () => {
    const start = working()
    const source = book(
      'a',
      'Concrete',
      withBookField(template('a'), 'a-factor', (field) => ({
        ...field,
        default: { kind: 'constant', value: 9 },
      })),
    )
    const { editor, deps, stored } = run(start, source)
    const preview = await previewTakeoffTemplate(deps, start.documentId, 'a')
    expect(preview.waits).toEqual([])
    expect(preview.familiesWithNewDefaults).toEqual(['Walls'])

    expect(await applyTakeoffTemplate(deps, start.documentId, 'a')).toBeNull()
    expect(copyOf(stored(), 'a-factor').default).toEqual({ kind: 'constant', value: 9 })
    const cip = foldersOf(stored()).find((folder) => folder.name === 'CIP walls')!
    expect(cip.family?.fieldDefaults?.[copyOf(stored(), 'a-thick').id]).toEqual({
      kind: 'constant',
      value: 200,
    })

    expect((await editor.undo(start.documentId)).ok).toBe(true)
    expect(stored().takeoff).toEqual(start.takeoff)
    expect(fieldsIn(stored()).map((field) => [field.name, field.default])).toEqual(
      fieldsIn(start).map((field) => [field.name, field.default]),
    )
    expect(editor.nextStep(start.documentId)).toBeNull()
  })

  it('refuses a book it cannot read', async () => {
    const start = empty()
    const { deps } = run(start)
    expect(await applyTakeoffTemplate(deps, start.documentId, 'gone')).toMatch(/could not be read/)
    expect((await previewTakeoffTemplate(deps, start.documentId, 'gone')).refusal).toMatch(
      /could not be read/,
    )
  })
})

describe('board-update', () => {
  const pair: IssuePair = {
    sheetId: 'sheet-1',
    older: { documentId: 'pdf-1', pageId: 'p1' },
    newer: { documentId: `sf-${'d'.repeat(64)}`, pageId: `sf-${'d'.repeat(64)}-p0` },
  }

  const clip = (id: string, source: Partial<BoardClip['source']> = {}): BoardClip =>
    clipOf(
      {
        source: {
          documentId: 'pdf-1',
          pageId: 'p1',
          region: { kind: 'box', box: { x: 1, y: 2, width: 30, height: 20 } },
          ...source,
        },
        at: { x: 0, y: 0 },
      },
      id,
    )

  function libraryOf(items: BoardClip[]) {
    const board = createBoardDocument({ name: 'B', items })
    const saved: unknown[] = []
    return {
      boardId: board.documentId,
      saved,
      library: {
        readBoard: vi.fn(async () => structuredClone(board)),
        saveBoard: vi.fn(async (document: unknown) => {
          saved.push(document)
          return document as never
        }),
      },
    }
  }

  describe('updateBoardClipToRevision (PS-11)', () => {
    it('moves the clip to the new revision with the sheet id', async () => {
      const { library, boardId, saved } = libraryOf([clip('a'), clip('other', { pageId: 'p9' })])
      expect(await updateBoardClipToRevision(library, boardId, 'a', pair)).toBeNull()
      const board = saved.at(-1) as { items: BoardClip[] }
      expect(board.items[0].source).toEqual({
        ...clip('a').source,
        sheetId: 'sheet-1',
        documentId: pair.newer.documentId,
        pageId: pair.newer.pageId,
      })
      expect(await updateBoardClipToRevision(library, boardId, 'other', pair)).toBe(
        'The clip shows another page now.',
      )
    })

    it('updates a clip of the sheet on another older revision, not one already on the new one', async () => {
      const { library, boardId, saved } = libraryOf([
        clip('older', { sheetId: 'sheet-1', documentId: 'pdf-0', pageId: 'p0' }),
        clip('newer', { sheetId: 'sheet-1', ...pair.newer }),
      ])
      expect(await updateBoardClipToRevision(library, boardId, 'older', pair)).toBeNull()
      expect((saved.at(-1) as { items: BoardClip[] }).items[0].source).toMatchObject({
        sheetId: 'sheet-1',
        ...pair.newer,
      })
      expect(await updateBoardClipToRevision(library, boardId, 'newer', pair)).toBe(
        'The clip shows another page now.',
      )
    })
  })
})
