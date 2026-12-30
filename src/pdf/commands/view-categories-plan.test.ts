/**
 * Add takeoff categories…, plan and apply: the plan changes nothing and says what Apply does, a
 * scope replaces its own pages' views only, and unused choices stay until Remove unused takes them,
 * in the same undo step.
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from './history'
import { markupHistory } from './test-fixtures'
import {
  type AreaZoneInput,
  planTakeoffCategories,
  takeoffCategoriesMutation,
  type TakeoffCategoriesInput,
  type TakeoffCategoriesReport,
  type ViewCategoryInput,
} from './view-categories'

const ASPECT: ViewCategoryInput = {
  tag: 'aspect',
  setName: 'Aspect',
  values: ['General'],
  views: [
    { pageId: 'page-1', name: 'General' },
    { pageId: 'page-2', name: 'General' },
  ],
}

const square = (x: number, y: number, w: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + w },
  { x, y: y + w },
]

const zone = (name: string, x: number, where = 'S-101 · LEVEL 1'): AreaZoneInput => ({
  pageId: 'page-1',
  name,
  loops: [square(x, 5, 30)],
  where,
})

const input = (more: Partial<TakeoffCategoriesInput> = {}): TakeoffCategoriesInput => ({
  categories: [ASPECT],
  areas: [],
  areasSetName: 'Areas',
  ...more,
})

const run = (history: PdfHistory, plan: TakeoffCategoriesInput) => {
  let report: TakeoffCategoriesReport | null = null
  const result = runPdfCommand(
    history,
    takeoffCategoriesMutation(plan, { onDone: (done) => (report = done) }),
  )
  expect(result.status).not.toBe('rejected')
  return report!
}

const aspectField = (history: PdfHistory) =>
  (history.document.records.fields ?? []).find((field) => field.name === 'Aspect')!

/** An Aspect field as an earlier run left it: every aspect a choice, one with a swatch. */
const withOldChoices = () => {
  const history = markupHistory()
  run(history, input({ categories: [{ ...ASPECT, values: ['General', 'PT', 'Embeds', 'Rebar'] }] }))
  runPdfCommand(history, (candidate) => {
    const field = candidate.records.fields!.find((entry) => entry.name === 'Aspect')!
    field.choices!.find((choice) => choice.name === 'Rebar')!.color = '#ff0000'
  })
  return history
}

describe('planTakeoffCategories', () => {
  it('changes nothing and says what applying does', () => {
    const history = markupHistory()
    const before = structuredClone(history.document)
    const plan = input({ areas: [zone('Core', 10), zone('Shaft', 20, 'S-102 · LEVEL 2')] })
    const planned = planTakeoffCategories(history.document, plan)
    expect(history.document).toEqual(before)
    const done = run(history, plan)
    // Each its own new field's id.
    expect({ ...planned.categories[0].report, setId: '' }).toEqual({
      ...done.categories[0],
      setId: '',
    })
    expect({ ...planned.areas?.report, setId: '' }).toEqual({ ...done.areas, setId: '' })
    // The overlap names the area and the sheet.
    expect(planned.areas?.report).toMatchObject({
      added: 1,
      areaNames: ['Core'],
      skipped: [{ name: 'Shaft', where: 'S-102 · LEVEL 2' }],
    })
  })

  it('reports a field that would refuse, and goes on with the others', () => {
    const document = structuredClone(markupHistory().document)
    document.records.fields = [
      ...(document.records.fields ?? []),
      { id: 'yes-no', name: 'Level', kind: 'boolean', order: 0 },
    ]
    const planned = planTakeoffCategories(
      document,
      input({
        categories: [{ ...ASPECT, tag: 'discipline', setName: 'Level' }, ASPECT],
      }),
    )
    expect(planned.categories[0].refusal).toContain('Level')
    expect(planned.categories[1].report?.views).toBe(2)
  })
})

describe('a scope', () => {
  it('replaces the views on its pages and keeps the others', () => {
    const history = markupHistory()
    run(history, input())
    const report = run(
      history,
      input({
        scopePageIds: ['page-1'],
        categories: [
          {
            ...ASPECT,
            values: ['Rebar'],
            views: [{ pageId: 'page-1', name: 'Rebar' }],
          },
        ],
      }),
    )
    expect(report.categories[0]).toMatchObject({ views: 1, replaced: 1, inUse: ['Rebar'] })
    expect(aspectField(history).byView?.views).toEqual([
      { pageId: 'page-2', name: 'General' },
      { pageId: 'page-1', name: 'Rebar' },
    ])
  })
})

describe('unused choices (TFI6)', () => {
  it('stay on a re-run, listed, with their swatch', () => {
    const history = withOldChoices()
    const { categories } = planTakeoffCategories(history.document, input())
    expect(categories[0].report).toMatchObject({
      unused: ['PT', 'Embeds'],
      unusedKept: ['Rebar'],
      removed: [],
    })
    run(history, input())
    const choices = aspectField(history).choices!
    expect(choices.map((choice) => choice.name)).toEqual(['General', 'PT', 'Embeds', 'Rebar'])
    expect(choices.find((choice) => choice.name === 'Rebar')?.color).toBe('#ff0000')
  })

  it('go when Remove unused is ticked, in the one undo step, except one with a swatch', () => {
    const history = withOldChoices()
    const names = () => aspectField(history).choices!.map((choice) => choice.name)
    const report = run(history, input({ categories: [{ ...ASPECT, removeUnused: true }] }))
    expect(report.categories[0].removed).toEqual(['PT', 'Embeds'])
    expect(names()).toEqual(['General', 'Rebar'])
    history.undo()
    expect(names()).toEqual(['General', 'PT', 'Embeds', 'Rebar'])
  })

  it('do not count a value something holds, here or on a sheet not loaded', () => {
    const history = withOldChoices()
    runPdfCommand(history, (candidate) => {
      const field = candidate.records.fields!.find((entry) => entry.name === 'Aspect')!
      field.default = { kind: 'constant', value: 'PT' }
    })
    const held = planTakeoffCategories(history.document, input())
    expect(held.categories[0].report?.unused).toEqual(['Embeds'])
    const elsewhere = planTakeoffCategories(history.document, input(), {
      isChoiceHeld: (_field, name) => name === 'Embeds',
    })
    expect(elsewhere.categories[0].report?.unused).toEqual([])
  })
})
