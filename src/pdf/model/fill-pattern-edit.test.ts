/**
 * The Pattern row's edits: the patch of its parts, its state over several patterns, the bar's part
 * fields, and the commands that write it (markups, measurements, markup and measurement types),
 * each one undo step over a Mixed selection.
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { editMarkupTypeMutation } from '../commands/markup-types'
import { updateMarkupsMutation } from '../commands/markups'
import {
  editMeasurementTypeMutation,
  setMeasurementOverridesMutation,
} from '../commands/measurement-types'
import { markupHistory, testLine, testRectangle } from '../commands/test-fixtures'
import { splitMeasurementWrite } from '../inspector/measurement-write'
import { markupFieldStates } from '../inspector/markup-fields'
import { measurementFieldStates } from '../inspector/measurement-fields'
import { resolveMeasurementSettings } from '../measure/chain'
import { applyStyleField, styleStatusFields } from '../tools/common'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from './document'
import { createMeasurementMarkup } from './factory'
import {
  applyFillPatternPatch,
  FILL_PATTERN_BAR_FIELDS,
  fillPatternBarPatch,
  fillPatternFieldState,
  fillPatternPatchRefusal,
  fillPatternShowsParts,
} from './fill-pattern-edit'
import {
  defaultMarkupStyle,
  type PdfFillPattern,
  type PdfMarkup,
  type PdfMeasurementMarkup,
} from './markup'

const RED_DIAGONAL: PdfFillPattern = {
  pattern: 'diagonal',
  color: '#ff0000',
  spacingMm: 2,
  angleDeg: 30,
  units: 'paper',
}

function commit(document: PdfDocument, mutation: HistoryMutation<PdfDocument>) {
  const history = new PdfHistory(document)
  const result = runPdfCommand(history, mutation)
  expect(result.status).toBe('committed')
  return { document: history.document, history }
}

const byId = (document: PdfDocument, id: string): PdfMarkup =>
  document.records.markups.find((markup) => markup.id === id)!

describe('applyFillPatternPatch', () => {
  it('sets a new pattern with its defaults, keeps the parts of an existing one', () => {
    expect(applyFillPatternPatch(undefined, { pattern: 'grid' })).toEqual({
      pattern: 'grid',
      color: '#000000',
      spacingMm: 3,
      angleDeg: 0,
      units: 'paper',
    })
    expect(applyFillPatternPatch(RED_DIAGONAL, { pattern: 'brick' })).toEqual({
      ...RED_DIAGONAL,
      pattern: 'brick',
    })
    expect(applyFillPatternPatch(RED_DIAGONAL, { color: '#00FF00', spacingMm: 4 })).toEqual({
      ...RED_DIAGONAL,
      color: '#00ff00',
      spacingMm: 4,
    })
  })

  it('removes with null, leaves none for a part edit without a pattern', () => {
    expect(applyFillPatternPatch(RED_DIAGONAL, null)).toBeUndefined()
    expect(applyFillPatternPatch(RED_DIAGONAL, { pattern: null })).toBeUndefined()
    expect(applyFillPatternPatch(undefined, { color: '#00ff00' })).toBeUndefined()
    expect(applyFillPatternPatch(RED_DIAGONAL, undefined)).toEqual(RED_DIAGONAL)
    // A whole pattern is a patch that sets every part.
    expect(applyFillPatternPatch(undefined, RED_DIAGONAL)).toEqual(RED_DIAGONAL)
  })

  it('refuses values outside the saved bounds', () => {
    expect(fillPatternPatchRefusal({ pattern: 'grid', spacingMm: 3 })).toBeNull()
    expect(fillPatternPatchRefusal(null)).toBeNull()
    expect(fillPatternPatchRefusal({ spacingMm: 0 })).not.toBeNull()
    expect(fillPatternPatchRefusal({ spacingMm: 51 })).not.toBeNull()
    expect(fillPatternPatchRefusal({ color: 'red' })).not.toBeNull()
    expect(fillPatternPatchRefusal({ pattern: 'solid' as never })).not.toBeNull()
  })
})

describe('fillPatternFieldState', () => {
  it('shows one value per part, or Mixed', () => {
    expect(fillPatternFieldState([])).toBeNull()
    const none = fillPatternFieldState([undefined])!
    expect(none.pattern).toEqual({ value: null, mixed: false })
    expect(fillPatternShowsParts(none)).toBe(false)
    const mixed = fillPatternFieldState([undefined, RED_DIAGONAL])!
    expect(mixed.pattern).toEqual({ value: undefined, mixed: true })
    // The parts read the markups that have a pattern.
    expect(mixed.color).toEqual({ value: '#ff0000', mixed: false })
    expect(fillPatternShowsParts(mixed)).toBe(true)
    const colors = fillPatternFieldState([RED_DIAGONAL, { ...RED_DIAGONAL, color: '#0000ff' }])!
    expect(colors.pattern).toEqual({ value: 'diagonal', mixed: false })
    expect(colors.color.mixed).toBe(true)
    expect(colors.spacingMm).toEqual({ value: 2, mixed: false })
  })
})

describe('fillPatternBarPatch', () => {
  it('reads each bar part', () => {
    expect(fillPatternBarPatch(FILL_PATTERN_BAR_FIELDS.pattern, 'none')).toEqual({ pattern: null })
    expect(fillPatternBarPatch(FILL_PATTERN_BAR_FIELDS.pattern, 'dots')).toEqual({
      pattern: 'dots',
    })
    expect(fillPatternBarPatch(FILL_PATTERN_BAR_FIELDS.color, '#ABCDEF')).toEqual({
      color: '#abcdef',
    })
    expect(fillPatternBarPatch(FILL_PATTERN_BAR_FIELDS.spacingMm, 4)).toEqual({ spacingMm: 4 })
    expect(fillPatternBarPatch(FILL_PATTERN_BAR_FIELDS.angleDeg, -15)).toEqual({ angleDeg: -15 })
    expect(fillPatternBarPatch(FILL_PATTERN_BAR_FIELDS.pattern, 'solid')).toBeNull()
    expect(fillPatternBarPatch(FILL_PATTERN_BAR_FIELDS.spacingMm, 0)).toBeNull()
    expect(fillPatternBarPatch(FILL_PATTERN_BAR_FIELDS.color, 'red')).toBeNull()
    expect(fillPatternBarPatch('style.fillColor', '#ffffff')).toBeNull()
  })
})

describe('markups', () => {
  function shapes() {
    const document = structuredClone(markupHistory().document)
    const hatched = testRectangle('hatched')
    hatched.style.fillPattern = structuredClone(RED_DIAGONAL)
    document.records.markups = [testRectangle('plain'), hatched, testLine('line')]
    return document
  }

  it('shows the Pattern row on closed shapes only, Mixed across them', () => {
    const document = shapes()
    const fields = markupFieldStates(document.records.markups)!
    expect(fields.fillPattern?.pattern).toEqual({ value: undefined, mixed: true })
    expect(markupFieldStates([byId(document, 'line')])!.fillPattern).toBeNull()
  })

  it('writes one part per markup in one step, a pattern on closed kinds only', () => {
    const document = shapes()
    const ids = ['plain', 'hatched', 'line']
    // A color over a Mixed selection: the hatched one recolored, the plain one left without.
    const recolored = commit(
      document,
      updateMarkupsMutation(ids, { style: { fillPattern: { color: '#00ff00' } } }),
    ).document
    expect(byId(recolored, 'plain').style.fillPattern).toBeUndefined()
    expect(byId(recolored, 'hatched').style.fillPattern).toEqual({
      ...RED_DIAGONAL,
      color: '#00ff00',
    })
    // A pattern: each keeps its own parts; the line takes none.
    const { document: gridded, history } = commit(
      recolored,
      updateMarkupsMutation(ids, { style: { fillPattern: { pattern: 'grid' } } }),
    )
    expect(byId(gridded, 'plain').style.fillPattern).toMatchObject({
      pattern: 'grid',
      color: '#000000',
    })
    expect(byId(gridded, 'hatched').style.fillPattern).toMatchObject({
      pattern: 'grid',
      color: '#00ff00',
      spacingMm: 2,
    })
    expect(byId(gridded, 'line').style.fillPattern).toBeUndefined()
    history.undo()
    expect(byId(history.document, 'plain').style.fillPattern).toBeUndefined()
    // None removes every one.
    const cleared = commit(
      gridded,
      updateMarkupsMutation(ids, { style: { fillPattern: null } }),
    ).document
    for (const id of ids) expect(byId(cleared, id).style.fillPattern).toBeUndefined()
  })

  it('gives the tool bars the Pattern of closed shapes and reads its parts back', () => {
    const style = defaultMarkupStyle('rectangle')
    const fields = styleStatusFields(style, { fill: true, fillPattern: true })
    expect(fields.map((field) => ('field' in field ? field.field : ''))).toContain(
      'style.fillPattern',
    )
    expect(
      styleStatusFields(style, { fill: true }).map((f) => ('field' in f ? f.field : '')),
    ).not.toContain('style.fillPattern')
    const hatched = applyStyleField(style, FILL_PATTERN_BAR_FIELDS.pattern, 'concrete')!
    expect(hatched.fillPattern).toMatchObject({ pattern: 'concrete', spacingMm: 3 })
    const wider = applyStyleField(hatched, FILL_PATTERN_BAR_FIELDS.spacingMm, 6)!
    expect(wider.fillPattern?.spacingMm).toBe(6)
    expect(applyStyleField(wider, FILL_PATTERN_BAR_FIELDS.pattern, 'none')).not.toHaveProperty(
      'fillPattern',
    )
    expect(applyStyleField(style, FILL_PATTERN_BAR_FIELDS.spacingMm, 0)).toBeNull()
  })
})

describe('markup types', () => {
  it('sets and clears a type’s pattern; its followers change in the same step', () => {
    const document = structuredClone(markupHistory().document)
    document.records.markupTypes = [{ id: 't', kind: 'rectangle', name: 'Hatch', style: {} }]
    document.records.markups = [{ ...testRectangle('r'), markupTypeId: 't' }]
    const set = commit(
      document,
      editMarkupTypeMutation('t', { style: { fillPattern: RED_DIAGONAL } }),
    ).document
    expect(byId(set, 'r').style.fillPattern).toEqual(RED_DIAGONAL)
    const cleared = commit(set, editMarkupTypeMutation('t', { clear: ['fillPattern'] })).document
    expect(cleared.records.markupTypes![0].style.fillPattern).toBeUndefined()
    expect(byId(cleared, 'r').style.fillPattern).toBeUndefined()
  })
})

describe('measurements', () => {
  function areas() {
    const document = structuredClone(markupHistory().document)
    const type = document.records.measurementTypes.find((item) => item.kind === 'measure-area')!
    for (const id of ['a1', 'a2'])
      document.records.markups.push(
        createMeasurementMarkup(
          document,
          {
            kind: 'measure-area',
            pageId: 'page-1',
            geometry: {
              loops: [
                [
                  { x: 10, y: 10 },
                  { x: 60, y: 10 },
                  { x: 60, y: 40 },
                ],
              ],
            },
            author: 'Ann',
            typeId: type.id,
          },
          () => id,
        ),
      )
    return { document, typeId: type.id }
  }
  const settings = (document: PdfDocument, id: string) =>
    resolveMeasurementSettings(document, byId(document, id) as PdfMeasurementMarkup)

  it('edits a type’s pattern by its parts; every follower changes in one step', () => {
    const { document, typeId } = areas()
    const set = commit(
      document,
      editMeasurementTypeMutation(typeId, { style: { fillPattern: { pattern: 'diagonal' } } }),
    ).document
    expect(byId(set, 'a1').style.fillPattern).toMatchObject({ pattern: 'diagonal', angleDeg: 45 })
    const recolored = commit(
      set,
      editMeasurementTypeMutation(typeId, { style: { fillPattern: { color: '#123456' } } }),
    ).document
    expect(byId(recolored, 'a2').style.fillPattern).toMatchObject({
      pattern: 'diagonal',
      color: '#123456',
    })
    const cleared = commit(
      recolored,
      editMeasurementTypeMutation(typeId, { style: { fillPattern: null } }),
    ).document
    expect(
      cleared.records.measurementTypes.find((t) => t.id === typeId)!.style.fillPattern,
    ).toBeUndefined()
    expect(byId(cleared, 'a1').style.fillPattern).toBeUndefined()
  })

  it('writes a measurement’s own pattern over its type only where it changes', () => {
    const { document, typeId } = areas()
    const typed = commit(
      document,
      editMeasurementTypeMutation(typeId, { style: { fillPattern: RED_DIAGONAL } }),
    ).document
    // A part edit: own on the one selected, the type's color under it kept for the other.
    const own = commit(
      typed,
      setMeasurementOverridesMutation(['a1'], { style: { fillPattern: { spacingMm: 5 } } }),
    ).document
    expect(settings(own, 'a1').overridden.has('style.fillPattern')).toBe(true)
    expect(byId(own, 'a1').style.fillPattern).toEqual({ ...RED_DIAGONAL, spacingMm: 5 })
    expect(settings(own, 'a2').overridden.has('style.fillPattern')).toBe(false)
    // None over the type's.
    const none = commit(
      own,
      setMeasurementOverridesMutation(['a2'], { style: { fillPattern: null } }),
    ).document
    expect(byId(none, 'a2').style.fillPattern).toBeUndefined()
    // The Inspector's state: Mixed pattern, overridden on every one now.
    const fields = measurementFieldStates(none, none.records.markups)!
    expect(fields.fillPattern?.state.pattern.mixed).toBe(true)
    expect(fields.fillPattern?.overridden).toBe('all')
  })

  it('takes a part edit from the Appearance section through the split write', () => {
    const { document } = areas()
    const hatched = testRectangle('r')
    hatched.style.fillPattern = structuredClone(RED_DIAGONAL)
    document.records.markups.push(hatched)
    // No pattern on the areas: a color edit gives them none and recolors the rectangle.
    const written = commit(
      document,
      splitMeasurementWrite(['a1', 'r'], ['a1'], {
        style: { fillPattern: { color: '#00ff00' } },
      }),
    ).document
    expect(byId(written, 'r').style.fillPattern?.color).toBe('#00ff00')
    expect(settings(written, 'a1').overridden.has('style.fillPattern')).toBe(false)
  })
})
