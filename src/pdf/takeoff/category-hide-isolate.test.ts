/**
 * Hide and Isolate category on objects across values: the reader gives every value the sidebar
 * counts, the page follows the all-values rule and the count over the query agrees with it.
 * `resolveMarkup`'s rule itself is unit-tested in `hide-isolate.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import { fileSheetQuery } from '../store/file-query'
import {
  EMPTY_HIDE_ISOLATE,
  hideCategory,
  type HideIsolateState,
  hideIsolateSummary,
  hideIsolateView,
  isolateCategory,
} from '../view/hide-isolate'
import { setHiddenCount } from '../view/hide-isolate-set'
import { categoryPanelSets } from './category-panel'
import { categoryValueCommands, categoryValueReader } from './category-hide-isolate'

const square = (x: number, y: number, w: number, h = w) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/**
 * Levels (zones Podium and Tower, side by side) and Phases (zone East over all of it): `podium` and
 * `tower` lie in one, `across` in both, `edge` half in Tower and half outside, `out` outside.
 */
function job(): PdfDocument {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.fields = [
    {
      id: 'levels',
      name: 'Levels',
      kind: 'choice',
      order: 0,
      splitRows: true,
      choices: [
        { id: 'v-p', name: 'PODIUM' },
        { id: 'v-t', name: 'Tower' },
      ],
    },
    {
      id: 'phases',
      name: 'Phases',
      kind: 'choice',
      order: 1,
      splitRows: true,
      choices: [{ id: 'v-e', name: 'East' }],
    },
  ]
  const area = (id: string, x: number, w: number) =>
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: { loops: [square(x, 20, w, 10)] },
        author: 'Ann',
        at: T0,
      },
      () => id,
    ) as PdfMarkup
  document.records.markups.push(
    testZone({ id: 'z-podium', setId: 'levels', name: 'Podium', outline: square(0, 0, 100, 100) }),
    testZone({ id: 'z-tower', setId: 'levels', name: 'Tower', outline: square(100, 0, 100, 100) }),
    testZone({ id: 'z-east', setId: 'phases', name: 'East', outline: square(0, 0, 400, 100) }),
    area('podium', 10, 20),
    area('tower', 110, 20),
    area('across', 90, 20),
    area('edge', 190, 20),
    area('out', 300, 20),
  )
  return document
}

const objects = new Set(['podium', 'tower', 'across', 'edge', 'out'])

/** The page's objects under `state`, and what the query says of the same set. */
function read(document: PdfDocument, state: HideIsolateState) {
  const inputs = { markupValuesOf: categoryValueReader(document) }
  const markups = document.records.markups
  const view = hideIsolateView(state, markups, inputs)
  return {
    hidden: [...view.hiddenIds].filter((id) => objects.has(id)),
    dimmed: [...view.dimmedIds].filter((id) => objects.has(id)),
    onPage: hideIsolateSummary(state, markups, inputs).count,
    // Nothing held: every row is counted from `query.categoryUse`, the zones from `query.zones`.
    overSet: setHiddenCount(state, fileSheetQuery(document), [], 0),
  }
}

describe('the object reader', () => {
  it('gives every value the sidebar counts, as the set names it', () => {
    const document = job()
    const reader = categoryValueReader(document)
    const markup = (id: string) => document.records.markups.find((each) => each.id === id)!
    expect(reader(markup('podium'), 'levels')).toEqual(['PODIUM'])
    expect([...reader(markup('across'), 'levels')].sort()).toEqual(['PODIUM', 'Tower'])
    expect(reader(markup('edge'), 'levels')).toContain(null)
    expect(reader(markup('out'), 'levels')).toEqual([null])
    expect(reader(markup('across'), 'levels')).toBe(reader(markup('across'), 'levels'))
    const sheets = fileSheetQuery(document)
    const [levels] = categoryPanelSets(sheets, document)
    const under = levels.values.find((value) => value.name === 'Tower')?.objects.ids
    expect(under).toEqual(['tower', 'across', 'edge'])
  })
})

describe('the page and the count over the set', () => {
  it('one value hidden leaves an object across two shown', () => {
    const seen = read(job(), hideCategory(EMPTY_HIDE_ISOLATE, 'levels', 'PODIUM'))
    expect(seen.hidden).toEqual(['podium'])
    expect(seen.overSet).toBe(seen.onPage)
  })

  it('both values hidden hide it', () => {
    const state = hideCategory(
      hideCategory(EMPTY_HIDE_ISOLATE, 'levels', 'PODIUM'),
      'levels',
      'Tower',
    )
    const seen = read(job(), state)
    expect(seen.hidden.sort()).toEqual(['across', 'podium', 'tower'])
    expect(seen.overSet).toBe(seen.onPage)
  })

  it('one hidden and one dimmed dim it, and it counts once', () => {
    const state = hideCategory(
      hideCategory(EMPTY_HIDE_ISOLATE, 'levels', 'PODIUM'),
      'levels',
      'Tower',
      'dim',
    )
    const seen = read(job(), state)
    expect(seen.hidden).toEqual(['podium'])
    expect(seen.dimmed.sort()).toEqual(['across', 'tower'])
    expect(seen.overSet).toBe(seen.onPage)
  })

  it('Isolate keeps what has a part in the value, (No value) parts included', () => {
    const state = isolateCategory(EMPTY_HIDE_ISOLATE, 'levels', 'Tower', ['PODIUM', 'Tower', null])
    const seen = read(job(), state)
    expect(seen.dimmed.sort()).toEqual(['out', 'podium'])
    expect(seen.overSet).toBe(seen.onPage)
  })

  it('agrees over several sets', () => {
    const state = hideCategory(
      hideCategory(EMPTY_HIDE_ISOLATE, 'levels', 'Tower'),
      'phases',
      'East',
    )
    const seen = read(job(), state)
    expect(seen.hidden.sort()).toEqual(['across', 'edge', 'out', 'podium', 'tower'])
    expect(seen.overSet).toBe(seen.onPage)
  })
})

describe('a value’s commands', () => {
  it('shown: Hide and Isolate; dimmed: Show and Isolate; hidden: Show', () => {
    expect(categoryValueCommands(null)).toEqual(['hide', 'isolate'])
    expect(categoryValueCommands('dim')).toEqual(['show', 'isolate'])
    expect(categoryValueCommands('hide')).toEqual(['show'])
  })
})
