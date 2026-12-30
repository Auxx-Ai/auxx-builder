/**
 * Edge tags as field values: a tags field that applies to edges, its values written on edges of a
 * markup in one undo step with their refusals (`setFieldValueMutation`, an `edges` target), renamed
 * and deleted choices reaching the edges (`editFieldMutation`), a field that stops applying to
 * edges dropping them, and edge values as values of the field (`categoryValuesOf`). The old set
 * commands went with the sets (owner decision 6).
 */
import { describe, expect, it } from 'vitest'
import { categoryValuesOf } from '../takeoff/categories'
import {
  FIELD_EDGE_GONE_MESSAGE,
  FIELD_EDGE_KINDS_MESSAGE,
  FIELD_GONE_MESSAGE,
  FIELD_NO_EDGES_MESSAGE,
  fieldNotEdgesMessage,
  fieldValueKindMessage,
  setFieldValueMutation,
  setFieldValuesMutation,
} from './fields'
import { editFieldMutation } from './field-list'
import { PdfHistory, runPdfCommand } from './history'
import { markupHistory, T0, T1, testLine } from './test-fixtures'
import { pdfCommandRefusal } from '../inspector/run-command'
import type { PdfDocument } from '../model/document'
import {
  edgeRefsOf,
  hasEdgeTags,
  type PdfEdgeRef,
  type PdfEdgeTagMarkup,
  sameEdgeTags,
  tidyEdgeTags,
  unionEdgeTags,
} from '../model/edge-tags'
import type { PdfField } from '../model/field'
import { createMeasurementMarkup } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { pdfDocumentErrors } from '../model/validation'

const options = { now: T1, newId: () => 'value-id' }
const square = (x: number, y: number, w: number): PdfMeasureVertex[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + w },
  { x, y: y + w },
]
const choices = (...names: string[]) => names.map((name) => ({ id: `c-${name}`, name }))

/** Edge type (tags, edges), Grade (tags, objects and edges), Level (objects); a slab, a Linear, a line. */
function job() {
  const document: PdfDocument = structuredClone(markupHistory().document)
  const fields: PdfField[] = [
    {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      order: 0,
      several: 'tags',
      appliesTo: 'edges',
      choices: choices('Glazing system'),
    },
    {
      id: 'grade',
      name: 'Grade',
      kind: 'choice',
      order: 1,
      several: 'tags',
      appliesTo: 'both',
      choices: choices('Below grade'),
    },
    { id: 'level', name: 'Level', kind: 'choice', order: 2, choices: choices('Podium') },
  ]
  document.records.fields = fields
  const add = (kind: 'measure-area' | 'measure-polylength', geometry: unknown, id: string) =>
    document.records.markups.push(
      createMeasurementMarkup(
        document,
        { kind, pageId: 'page-1', geometry, author: 'Ann', at: T0 } as never,
        () => id,
      ) as PdfMarkup,
    )
  add('measure-area', { loops: [square(0, 0, 100), square(20, 20, 20)] }, 'slab')
  add(
    'measure-polylength',
    {
      points: [
        { x: 0, y: 200 },
        { x: 100, y: 200 },
        { x: 100, y: 250 },
      ],
    },
    'linear',
  )
  document.records.markups.push(testLine('line'))
  return new PdfHistory(document)
}

const markupOf = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((markup) => markup.id === id) as PdfEdgeTagMarkup
const geometryOf = (history: PdfHistory, id: string) =>
  markupOf(history, id).geometry as { loops?: PdfMeasureVertex[][]; points?: PdfMeasureVertex[] }
const run = (history: PdfHistory, mutation: Parameters<typeof runPdfCommand>[1]) =>
  pdfCommandRefusal(runPdfCommand(history, mutation))
const onEdges = (markupId: string, edges: readonly PdfEdgeRef[]) =>
  ({ kind: 'edges', markupId, edges }) as const
const allEdges = (history: PdfHistory, markupId: string) =>
  onEdges(markupId, edgeRefsOf(markupOf(history, markupId)))

describe('edge tag helpers', () => {
  it('tidies, unites and compares tags by categoryKey', () => {
    expect(tidyEdgeTags({ edge: [' Glazing ', 'glazing', ''], grade: [] })).toEqual({
      edge: ['Glazing'],
    })
    expect(tidyEdgeTags({ edge: [] })).toBeUndefined()
    expect(unionEdgeTags({ edge: ['A'] }, undefined, { edge: ['a', 'B'], grade: ['C'] })).toEqual({
      edge: ['A', 'B'],
      grade: ['C'],
    })
    expect(sameEdgeTags({ edge: ['A', 'B'] }, { edge: ['b', 'a'] })).toBe(true)
    expect(sameEdgeTags({ edge: ['A'] }, undefined)).toBe(false)
  })

  it('hasEdgeTags reads the edges’ field values', () => {
    const history = job()
    expect(hasEdgeTags(markupOf(history, 'slab'))).toBe(false)
    run(history, setFieldValueMutation(allEdges(history, 'slab'), 'edge', ['Glazing system']))
    expect(hasEdgeTags(markupOf(history, 'slab'))).toBe(true)
  })
})

describe('edge values by hand (ET5, ET8; F10)', () => {
  it('sets values on edges in one undo step, several per edge, spelled as the field spells them', () => {
    const history = job()
    const picked = onEdges('slab', [
      { loop: 0, index: 0 },
      { loop: 1, index: 2 },
    ])
    expect(
      run(
        history,
        setFieldValuesMutation(
          picked,
          { edge: ['glazing SYSTEM'], grade: ['Below grade'] },
          options,
        ),
      ),
    ).toBeNull()
    const both = { edge: ['Glazing system'], grade: ['Below grade'] }
    expect(geometryOf(history, 'slab').loops![0][0].fields).toEqual(both)
    expect(geometryOf(history, 'slab').loops![1][2].fields).toEqual(both)
    expect(geometryOf(history, 'slab').loops![0][1].fields).toBeUndefined()
    expect(markupOf(history, 'slab').modifiedAt).toBe(T1)
    // A new name becomes a choice of the field (F16), in the same step.
    run(
      history,
      setFieldValueMutation(onEdges('linear', [{ loop: 0, index: 1 }]), 'edge', [
        'Glazing system',
        'Exterior',
      ]),
    )
    expect(geometryOf(history, 'linear').points![1].fields).toEqual({
      edge: ['Glazing system', 'Exterior'],
    })
    expect(
      history.document.records.fields!.find((f) => f.id === 'edge')!.choices!.map((c) => c.name),
    ).toEqual(['Glazing system', 'Exterior'])
    expect(pdfDocumentErrors(history.document)).toEqual([])
    // One undo step each.
    history.undo()
    expect(
      history.document.records.fields!.find((f) => f.id === 'edge')!.choices!.map((c) => c.name),
    ).toEqual(['Glazing system'])
    history.undo()
    expect(geometryOf(history, 'slab').loops![0][0].fields).toBeUndefined()
  })

  it('replaces the edge’s list, and Reset (null or none) takes it off', () => {
    const history = job()
    run(history, setFieldValueMutation(allEdges(history, 'slab'), 'edge', ['Glazing system']))
    expect(
      geometryOf(history, 'slab')
        .loops!.flat()
        .every((v) => (v.fields?.edge as string[] | undefined)?.length === 1),
    ).toBe(true)
    run(history, setFieldValueMutation(onEdges('slab', [{ loop: 0, index: 1 }]), 'edge', null))
    expect(geometryOf(history, 'slab').loops![0][1].fields).toBeUndefined()
    run(history, setFieldValueMutation(onEdges('slab', [{ loop: 0, index: 2 }]), 'edge', []))
    expect(geometryOf(history, 'slab').loops![0][2].fields).toBeUndefined()
    expect(geometryOf(history, 'slab').loops![0][3].fields).toEqual({ edge: ['Glazing system'] })
  })

  it('refuses what cannot hold an edge value', () => {
    const history = job()
    const tag = (target: Parameters<typeof setFieldValueMutation>[0], fieldId = 'edge') =>
      run(history, setFieldValueMutation(target, fieldId, ['Glazing system']))
    expect(tag(onEdges('slab', []))).toBe(FIELD_NO_EDGES_MESSAGE)
    expect(tag(onEdges('line', [{ loop: 0, index: 0 }]))).toBe(FIELD_EDGE_KINDS_MESSAGE)
    expect(tag(onEdges('gone', [{ loop: 0, index: 0 }]))).toContain('no longer exists')
    expect(tag(onEdges('slab', [{ loop: 2, index: 0 }]))).toBe(FIELD_EDGE_GONE_MESSAGE)
    expect(tag(onEdges('linear', [{ loop: 0, index: 2 }]))).toBe(FIELD_EDGE_GONE_MESSAGE)
    expect(tag(allEdges(history, 'slab'), 'level')).toBe(fieldNotEdgesMessage('Level'))
    expect(tag(allEdges(history, 'slab'), 'nope')).toBe(FIELD_GONE_MESSAGE)
    const field = history.document.records.fields!.find((f) => f.id === 'edge')!
    expect(run(history, setFieldValueMutation(allEdges(history, 'slab'), 'edge', ['  ']))).toBe(
      fieldValueKindMessage(field),
    )
    run(history, (candidate) => {
      candidate.records.markups.find((m) => m.id === 'slab')!.locked = true
    })
    expect(tag(allEdges(history, 'slab'))).toContain('locked')
  })
})

describe('choices and fields reach the edges (ET1, ET2; F10)', () => {
  function tagged() {
    const history = job()
    run(
      history,
      setFieldValuesMutation(onEdges('slab', [{ loop: 0, index: 0 }]), {
        edge: ['Glazing system', 'Exterior'],
        grade: ['Below grade'],
      }),
    )
    run(
      history,
      setFieldValueMutation(allEdges(history, 'linear'), 'edge', ['Glazing system', 'Exterior']),
    )
    return history
  }

  it('lists edge values as values of the field, with the markups that hold them', () => {
    const history = tagged()
    const rows = categoryValuesOf(history.document, 'edge')
    expect(rows.map((row) => [row.name, row.edgeMarkupIds])).toEqual([
      ['Glazing system', ['slab', 'linear']],
      ['Exterior', ['slab', 'linear']],
    ])
  })

  it('renames a choice on every edge, and deletes it from every edge', () => {
    const history = tagged()
    const edit = (rename: Record<string, string | null>) => {
      const field = history.document.records.fields!.find((f) => f.id === 'edge')!
      const next = field.choices!.flatMap((choice) => {
        const to = rename[choice.name]
        return to === null ? [] : [{ ...choice, name: to ?? choice.name }]
      })
      return run(history, editFieldMutation('edge', { choices: next }))
    }
    expect(edit({ 'Glazing system': 'Curtain wall' })).toBeNull()
    expect(geometryOf(history, 'slab').loops![0][0].fields!.edge).toEqual([
      'Curtain wall',
      'Exterior',
    ])
    expect(geometryOf(history, 'linear').points![1].fields!.edge).toEqual([
      'Curtain wall',
      'Exterior',
    ])
    expect(edit({ Exterior: null })).toBeNull()
    expect(geometryOf(history, 'slab').loops![0][0].fields).toEqual({
      edge: ['Curtain wall'],
      grade: ['Below grade'],
    })
    expect(edit({ 'Curtain wall': null })).toBeNull()
    expect(geometryOf(history, 'slab').loops![0][0].fields).toEqual({ grade: ['Below grade'] })
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('drops the edge values of a field that stops applying to edges', () => {
    const history = tagged()
    expect(run(history, editFieldMutation('edge', { appliesTo: undefined }))).toBeNull()
    expect(history.document.records.fields!.find((f) => f.id === 'edge')!.appliesTo).toBeUndefined()
    expect(geometryOf(history, 'slab').loops![0][0].fields).toEqual({ grade: ['Below grade'] })
    expect(pdfDocumentErrors(history.document)).toEqual([])
    history.undo()
    expect(geometryOf(history, 'slab').loops![0][0].fields).toEqual({
      edge: ['Glazing system', 'Exterior'],
      grade: ['Below grade'],
    })
  })

  it('a field that stops applying to objects loses its hand values', () => {
    const history = job()
    run(history, setFieldValueMutation({ kind: 'markups', ids: ['slab'] }, 'level', 'Podium'))
    expect(run(history, editFieldMutation('level', { appliesTo: 'edges' }))).toBeNull()
    expect((markupOf(history, 'slab') as { fields?: object }).fields).toBeUndefined()
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })
})
