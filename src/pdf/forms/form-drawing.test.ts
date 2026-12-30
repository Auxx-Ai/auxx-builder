import { describe, expect, it, vi } from 'vitest'
import type { PdfFormField, PdfReader } from '../../integrations/pdf'
import type { PdfFormValues } from '../model/form'
import type { PdfOwnedForm } from '../model/owned-form'
import { indexFormFields } from './field-cache'
import {
  changedFormFields,
  createFormDrawing,
  displayFormValues,
  formDrawingOf,
  formFieldPages,
} from './form-drawing'
import { testOwnedField, testOwnedWidget } from './form-test-fixtures'

const widget = (sourceIndex: number) => ({
  sourceIndex,
  annotIndex: 0,
  rectMm: { minX: 0, minY: 0, maxX: 10, maxY: 5 },
  rotation: 0 as const,
  fontSizePt: 0,
  fontName: null,
  align: 'left' as const,
  hidden: false,
})

const field = (name: string, pages: number[]): PdfFormField => ({
  name,
  kind: 'text',
  readOnly: false,
  required: false,
  value: null,
  defaultValue: null,
  widgets: pages.map(widget),
})

/** `name` on pages 0 and 2 (same-name widgets), `tick` on 1, `pick` on 1 and 3. */
const FIELDS = indexFormFields({
  pageCount: 4,
  fields: [field('name', [0, 2]), field('tick', [1]), field('pick', [1, 3])],
  hasScripts: false,
  isXfa: false,
  encrypted: false,
})

const target = () => ({ setFormValues: vi.fn(), setEditingField: vi.fn() })
const revisions = (drawing: ReturnType<typeof createFormDrawing>) =>
  [0, 1, 2, 3].map((page) => drawing.pageRevision(page))

describe('changedFormFields', () => {
  it('names values set, changed and removed', () => {
    const a: PdfFormValues = { name: 'A', tick: true, list: ['x', 'y'], pick: { radio: 'one' } }
    expect(changedFormFields(a, a)).toEqual([])
    expect(changedFormFields(undefined, undefined)).toEqual([])
    expect(
      changedFormFields(a, { name: 'A', tick: true, list: ['x', 'y'], pick: { radio: 'one' } }),
    ).toEqual([])
    expect(
      changedFormFields(a, { name: 'B', list: ['x', 'y'], pick: { radio: 'two' }, extra: '' }),
    ).toEqual(['name', 'tick', 'pick', 'extra'])
    expect(changedFormFields(undefined, { name: '' })).toEqual(['name'])
    expect(changedFormFields(a, undefined).sort()).toEqual(['list', 'name', 'pick', 'tick'])
  })
})

describe('formFieldPages', () => {
  it('is the pages with a widget of the fields, or every page without the fields', () => {
    expect([...(formFieldPages(['name', 'tick'], FIELDS) as Set<number>)].sort()).toEqual([0, 1, 2])
    expect(formFieldPages(['gone'], FIELDS)).toEqual(new Set())
    expect(formFieldPages(['name'], null)).toBe('all')
  })
})

describe('createFormDrawing', () => {
  it('hands the values to the reader and bumps only the pages they change', () => {
    const reader = target()
    const drawing = createFormDrawing(reader)
    drawing.setFields(FIELDS)
    const heard = vi.fn()
    drawing.subscribe(heard)
    expect(revisions(drawing)).toEqual([0, 0, 0, 0])

    const first: PdfFormValues = { name: 'Ann' }
    drawing.setFormValues(first)
    expect(reader.setFormValues).toHaveBeenLastCalledWith(first)
    const [p0, p1, p2, p3] = revisions(drawing)
    expect(p0).toBeGreaterThan(0)
    expect(p2).toBe(p0)
    expect([p1, p3]).toEqual([0, 0])
    expect(heard).toHaveBeenCalledTimes(1)

    // The same object again, or equal values: nothing to draw anew.
    drawing.setFormValues(first)
    drawing.setFormValues({ name: 'Ann' })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(revisions(drawing)).toEqual([p0, 0, p2, 0])

    drawing.setFormValues({ name: 'Ann', pick: { radio: 'two' } })
    const after = revisions(drawing)
    expect(after[0]).toBe(p0)
    expect(after[1]).toBeGreaterThan(p0)
    expect(after[3]).toBe(after[1])

    // A value for a field the source does not have changes no page.
    const version = drawing.version()
    drawing.setFormValues({ name: 'Ann', pick: { radio: 'two' }, gone: 'x' })
    expect(drawing.version()).toBe(version)
    expect(reader.setFormValues).toHaveBeenCalledTimes(4)
  })

  it('leaves the edited field out and draws it again after', () => {
    const reader = target()
    const drawing = createFormDrawing(reader)
    drawing.setFields(FIELDS)
    drawing.setEditingField('tick')
    expect(reader.setEditingField).toHaveBeenLastCalledWith('tick')
    const editing = revisions(drawing)
    expect(editing).toEqual([0, editing[1], 0, 0])
    expect(editing[1]).toBeGreaterThan(0)
    // Moving to another field redraws both.
    drawing.setEditingField('name')
    const moved = revisions(drawing)
    expect(moved[0]).toBeGreaterThan(editing[1])
    expect(moved[1]).toBe(moved[0])
    expect(moved[2]).toBe(moved[0])
    drawing.setEditingField(null)
    expect(reader.setEditingField).toHaveBeenLastCalledWith(null)
    expect(revisions(drawing)[3]).toBe(0)
  })

  it('bumps every page while the fields are not read', () => {
    const drawing = createFormDrawing(target())
    drawing.setFormValues({ name: 'Ann' })
    const all = revisions(drawing)
    expect(new Set(all).size).toBe(1)
    expect(all[0]).toBeGreaterThan(0)
    drawing.setFields(FIELDS)
    drawing.setFormValues({ name: 'Ann', tick: true })
    const next = revisions(drawing)
    expect(next[1]).toBeGreaterThan(all[1])
    expect([next[0], next[2], next[3]]).toEqual([all[0], all[2], all[3]])
  })

  it('is one drawing per reader', () => {
    const reader = target() as unknown as PdfReader
    expect(formDrawingOf(reader)).toBe(formDrawingOf(reader))
    expect(formDrawingOf(target() as unknown as PdfReader)).not.toBe(formDrawingOf(reader))
  })
})

describe('owned forms (FA18)', () => {
  const owned = (name = 'name'): PdfOwnedForm => ({
    fields: [
      testOwnedField('f1', name, 'text', [testOwnedWidget('a', 'p1'), testOwnedWidget('b', 'p3')]),
      testOwnedField('f2', 'tick', 'checkbox', [testOwnedWidget('c', 'p2', [0, 0, 5, 5])]),
    ],
    tabOrder: { p1: ['a'], p2: ['c'], p3: ['b'] },
  })

  it('keys images per document page and paints the owned fields', () => {
    const drawing = createFormDrawing(target())
    expect(drawing.ownedPageDraws('p1')).toBeNull()
    expect(drawing.pageKey(0, 'p1')).toBe('')
    const form = owned()
    drawing.setOwnedForm(form)
    // Pages 1 and 3 of one source page get keys of their own.
    expect(drawing.pageKey(0, 'p1')).not.toBe(drawing.pageKey(0, 'p3'))
    expect(drawing.pageKey(0)).toBe('')
    expect(drawing.pageRevision(0)).toBe(0)
    expect(drawing.ownedPageDraws('p1')).toHaveLength(1)
    expect(drawing.ownedPageDraws('p4')).toEqual([])
  })

  it('bumps only the pages a value, an edit or a record change touches', () => {
    const drawing = createFormDrawing(target())
    const form = owned()
    drawing.setOwnedForm(form)
    const keys = () => ['p1', 'p2', 'p3'].map((pageId) => drawing.pageKey(0, pageId))
    const before = keys()
    drawing.setFormValues({ tick: true })
    const afterTick = keys()
    expect([afterTick[0], afterTick[2]]).toEqual([before[0], before[2]])
    expect(afterTick[1]).not.toBe(before[1])
    drawing.setEditingField('name')
    const editing = keys()
    expect(editing[1]).toBe(afterTick[1])
    expect(editing[0]).not.toBe(afterTick[0])
    expect(editing[2]).not.toBe(afterTick[2])
    // A new form object with only page 2's field changed.
    const next: PdfOwnedForm = {
      ...form,
      fields: [form.fields[0], { ...form.fields[1], required: true }],
    }
    drawing.setOwnedForm(next)
    const changed = keys()
    expect([changed[0], changed[2]]).toEqual([editing[0], editing[2]])
    expect(changed[1]).not.toBe(editing[1])
    // Back to the file's form: the file's revisions again.
    drawing.setOwnedForm(undefined)
    expect(drawing.pageKey(0, 'p1')).toBe('')
    expect(drawing.ownedPageDraws('p1')).toBeNull()
  })

  it('draws the edited field without its value and redraws on a formatter', () => {
    const drawing = createFormDrawing(target())
    drawing.setOwnedForm(owned())
    drawing.setFormValues({ name: 'Ada' })
    const shown = drawing.ownedPageDraws('p1')!
    drawing.setEditingField('name')
    expect(drawing.ownedPageDraws('p1')![0]).not.toBe(shown[0])
    drawing.setEditingField(null)
    const before = drawing.pageKey(0, 'p2')
    drawing.setFormatValue(() => 'x')
    expect(drawing.pageKey(0, 'p2')).not.toBe(before)
  })
})

describe('page keys across readers', () => {
  // Two documents of one PDF share a `fileKey` but not a reader: their tiles must not collide.
  it('keys filled pages per drawing and keeps blank pages shared', () => {
    const alice = createFormDrawing(target())
    const bob = createFormDrawing(target())
    alice.setFields(FIELDS)
    bob.setFields(FIELDS)
    expect(alice.pageKey(0)).toBe('')
    expect(bob.pageKey(0)).toBe('')
    alice.setFormValues({ name: 'Alice' })
    bob.setFormValues({ name: 'Bob' })
    expect(alice.pageKey(0)).not.toBe('')
    expect(alice.pageKey(0)).not.toBe(bob.pageKey(0))
    expect(alice.pageKey(1)).toBe(bob.pageKey(1))
  })

  it('keys owned pages per drawing', () => {
    const form: PdfOwnedForm = {
      fields: [testOwnedField('f1', 'name', 'text', [testOwnedWidget('a', 'p1')])],
      tabOrder: { p1: ['a'] },
    }
    const alice = createFormDrawing(target())
    const bob = createFormDrawing(target())
    alice.setOwnedForm(form)
    bob.setOwnedForm(form)
    expect(alice.pageKey(0, 'p1')).not.toBe(bob.pageKey(0, 'p1'))
  })
})

describe('formatted drawing (FA27)', () => {
  const amount: PdfFormField = {
    ...field('amount', [0]),
    actions: { format: 'AFNumber_Format(2, 0, 0, 0, "$", true);' },
  }
  const index = indexFormFields({
    pageCount: 1,
    fields: [amount, field('plain', [0])],
    hasScripts: true,
    isXfa: false,
    encrypted: false,
  })

  it('draws a formatted field formatted and keeps other values as they are', () => {
    const values: PdfFormValues = { amount: '1234.5', plain: '1234.5' }
    expect(displayFormValues(values, index)).toEqual({ amount: '$1,234.50', plain: '1234.5' })
    const plainOnly: PdfFormValues = { plain: 'x' }
    expect(displayFormValues(plainOnly, index)).toBe(plainOnly)
    expect(displayFormValues(values, null)).toBe(values)
  })

  it('hands the reader formatted values, also when the fields arrive later', () => {
    const reader = target()
    const drawing = createFormDrawing(reader)
    drawing.setFormValues({ amount: '5' })
    expect(reader.setFormValues).toHaveBeenLastCalledWith({ amount: '5' })
    drawing.setFields(index)
    expect(reader.setFormValues).toHaveBeenLastCalledWith({ amount: '$5.00' })
    expect(drawing.pageRevision(0)).toBeGreaterThan(0)
    drawing.setFormValues({ amount: '6' })
    expect(reader.setFormValues).toHaveBeenLastCalledWith({ amount: '$6.00' })
  })
})
