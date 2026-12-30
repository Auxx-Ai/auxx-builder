/**
 * Bluebeam hatches on import. Every annotation here is synthetic, written by hand in the shape the
 * findings describe (`/PatternName`, `/PatternColor`, `/PatternScale`, a `/Pattern` tiling stream
 * with its `/Matrix`); none is copied from a file.
 */
import { describe, expect, it } from 'vitest'
import type { PdfRawAnnotation, PdfRawValue } from '../../integrations/pdf/annotations'
import { pdfDocumentErrors } from '../model/validation'
import { splitExtraKeys } from './extra'
import { bluebeamHatchOf } from './hatch'
import { applyPdfImport, finishPdfImport, planPdfImport } from './import'
import { mapAnnotation } from './markups'
import { importDocument, MM, rawAnnotation, rawFile, rawPage, sequentialIds } from './test-fixtures'

const p = (x: number, y: number) => ({ x, y })

/** A hatched closed markup as Revu writes it; `matrix` is the tiling pattern's `/Matrix`. */
function hatched(
  name: string,
  options: {
    subtype?: 'Square' | 'Polygon'
    color?: number[]
    scale?: number
    matrix?: number[] | null
    formMatrix?: [number, number, number, number, number, number] | null
    fields?: Partial<PdfRawAnnotation>
  } = {},
): PdfRawAnnotation {
  const { subtype = 'Square', color = [0, 0, 0], scale, matrix = [1, 0, 0, 1, 0, 0] } = options
  const pattern: { [key: string]: PdfRawValue } = {
    Type: { name: 'Pattern' },
    PatternType: 1,
    PaintType: 1,
    BBox: [0, 0, 18, 18],
    XStep: 18,
    YStep: 18,
  }
  if (matrix) pattern.Matrix = matrix
  const keys: { [key: string]: PdfRawValue } = {
    Pattern: { stream: pattern },
    PatternName: name,
    PatternColor: color,
  }
  const serialized: { [key: string]: string } = {
    IC: '[ 0.5 0.5 0.5 ]',
    Pattern: '40 0 R',
    PatternName: `(${name})`,
    PatternColor: `[ ${color.join(' ')} ]`,
  }
  if (scale !== undefined) {
    keys.PatternScale = scale
    serialized.PatternScale = String(scale)
  }
  const base = rawAnnotation()
  return rawAnnotation({
    subtype,
    interiorColor: '#808080',
    ...(subtype === 'Polygon' ? { vertices: [p(0, 0), p(40, 0), p(40, 20), p(0, 20)] } : {}),
    appearance: {
      ...(base.appearance as NonNullable<PdfRawAnnotation['appearance']>),
      matrix: options.formMatrix ?? null,
    },
    bluebeam: { ...base.bluebeam, patternName: name, keys },
    serialized,
    ...options.fields,
  })
}

describe('bluebeamHatchOf', () => {
  it('maps the line hatches to their spacing and direction at scale 1', () => {
    expect(bluebeamHatchOf(hatched('Diagonal Up'))).toEqual({
      pattern: 'diagonal',
      color: '#000000',
      spacingMm: Math.round((18 / Math.SQRT2) * MM * 1e4) / 1e4,
      angleDeg: 45,
      units: 'paper',
    })
    expect(bluebeamHatchOf(hatched('Diagonal Down'))).toMatchObject({
      pattern: 'diagonal',
      angleDeg: 135,
    })
    expect(bluebeamHatchOf(hatched('Hatch Diagonal'))?.spacingMm).toBeCloseTo(
      (4.5 / Math.SQRT2) * MM,
      4,
    )
    expect(bluebeamHatchOf(hatched('Vertical'))).toMatchObject({
      pattern: 'vertical',
      spacingMm: Math.round(9 * MM * 1e4) / 1e4,
      angleDeg: 0,
    })
  })

  it('maps Concrete, Conc2 and EARTH to the motifs, by name in any case', () => {
    expect(bluebeamHatchOf(hatched('Concrete'))).toMatchObject({ pattern: 'concrete', angleDeg: 0 })
    expect(bluebeamHatchOf(hatched('Conc2'))?.pattern).toBe('concrete')
    expect(bluebeamHatchOf(hatched('EARTH'))).toMatchObject({ pattern: 'earth', angleDeg: 45 })
    expect(bluebeamHatchOf(hatched('concrete'))?.pattern).toBe('concrete')
  })

  it('reads the scale from the pattern matrix, else from /PatternScale', () => {
    const fromMatrix = bluebeamHatchOf(hatched('Vertical', { matrix: [0.6, 0, 0, 0.6, 0, 0] }))
    expect(fromMatrix?.spacingMm).toBeCloseTo(9 * 0.6 * MM, 4)
    const fromKey = bluebeamHatchOf(hatched('Vertical', { matrix: null, scale: 0.5 }))
    expect(fromKey?.spacingMm).toBeCloseTo(9 * 0.5 * MM, 4)
    expect(bluebeamHatchOf(hatched('Vertical'), 2)?.spacingMm).toBeCloseTo(9 * 2 * MM, 4)
  })

  it('turns the pattern by its matrix and the appearance form', () => {
    // A page shown turned 90°: Revu turns the pattern so the hatch looks the same on screen.
    const turned = bluebeamHatchOf(hatched('Diagonal Down', { matrix: [0, 1, -1, 0, 0, 0] }))
    expect(turned).toMatchObject({ pattern: 'diagonal', angleDeg: 45 })
    expect(bluebeamHatchOf(hatched('Vertical', { matrix: [0, 0.7, -0.7, 0, 0, 0] }))).toMatchObject(
      { pattern: 'horizontal', angleDeg: 0 },
    )
    // A markup's /Rotation 180: pattern and form both turned, which cancel.
    const rotated = bluebeamHatchOf(
      hatched('Concrete', {
        subtype: 'Polygon',
        matrix: [-1, 0, 0, -1, 0, 0],
        formMatrix: [-1, 0, 0, -1, 40, 20],
      }),
    )
    expect(rotated).toMatchObject({ pattern: 'concrete', angleDeg: 0 })
  })

  it('takes the pattern color in gray, RGB or CMYK, else the line color', () => {
    expect(bluebeamHatchOf(hatched('Vertical', { color: [1, 0, 0] }))?.color).toBe('#ff0000')
    expect(bluebeamHatchOf(hatched('Vertical', { color: [0.5] }))?.color).toBe('#808080')
    expect(bluebeamHatchOf(hatched('Vertical', { color: [0, 1, 1, 0] }))?.color).toBe('#ff0000')
    expect(bluebeamHatchOf(hatched('Vertical', { color: [] }))?.color).toBe('#ff0000')
  })

  it('maps nothing for unknown names, no name, or a mirrored or skewed pattern', () => {
    expect(bluebeamHatchOf(hatched('GRAVEL'))).toBeNull()
    expect(bluebeamHatchOf(hatched('GOST_WOOD'))).toBeNull()
    expect(bluebeamHatchOf(rawAnnotation())).toBeNull()
    expect(bluebeamHatchOf(hatched('Vertical', { matrix: [-1, 0, 0, 1, 0, 0] }))).toBeNull()
    expect(bluebeamHatchOf(hatched('Vertical', { matrix: [1, 0.5, 0, 1, 0, 0] }))).toBeNull()
    expect(bluebeamHatchOf(hatched('Vertical', { matrix: [100, 0, 0, 100, 0, 0] }))).toBeNull()
  })
})

describe('Bluebeam hatches through the import', () => {
  it('gives closed shapes and Areas the pattern, not lines', () => {
    const rect = mapAnnotation(hatched('Concrete'))
    expect(rect).toMatchObject({
      mapped: {
        kind: 'rectangle',
        style: { fillColor: '#808080', fillPattern: { pattern: 'concrete' } },
      },
    })
    const polygon = mapAnnotation(hatched('Diagonal Up', { subtype: 'Polygon' }))
    expect(polygon).toMatchObject({
      mapped: { kind: 'polygon', style: { fillPattern: { pattern: 'diagonal' } } },
    })
    const area = mapAnnotation(
      hatched('Diagonal Up', { subtype: 'Polygon', fields: { intent: 'PolygonDimension' } }),
    )
    expect(area).toMatchObject({
      mapped: { kind: 'measure-area', style: { fillPattern: { angleDeg: 45 } } },
    })
    const line = mapAnnotation(
      hatched('Concrete', { fields: { subtype: 'Line', line: [p(0, 0), p(9, 0)] } }),
    )
    expect(line).toMatchObject({ mapped: { kind: 'line' } })
    expect('mapped' in line && line.mapped.style.fillPattern).toBeFalsy()
  })

  it('models a mapped hatch: its keys leave extra and the appearance is not kept', () => {
    const raw = hatched('Concrete', {
      scale: 0.5,
      fields: {
        keys: [
          'Subtype',
          'IC',
          'Pattern',
          'PatternName',
          'PatternColor',
          'PatternScale',
          'FillOpacity',
        ],
      },
    })
    raw.serialized.FillOpacity = '0.4'
    const split = splitExtraKeys(raw, 'rectangle', { customColumns: false, hatchModeled: true })
    expect(split).toEqual({ extra: '<<>>', dropped: [], keepsAppearance: false })
    // Unmapped (or a kind without a pattern): kept as before FP-4, the tile stream dropped.
    const kept = splitExtraKeys(raw, 'rectangle', { customColumns: false })
    expect(kept.keepsAppearance).toBe(true)
    expect(kept.dropped).toEqual(['Pattern'])
    expect(kept.extra).toContain('/PatternName (Concrete)')
  })

  it('plans an editable hatched markup for a known name and keeps the look of an unknown one', () => {
    const document = importDocument()
    const known = hatched('Diagonal Down', {
      subtype: 'Polygon',
      fields: { keys: ['Subtype', 'IC', 'Vertices', 'Pattern', 'PatternName', 'PatternColor'] },
    })
    const unknown = hatched('GRAVEL', {
      subtype: 'Polygon',
      fields: { keys: ['Subtype', 'IC', 'Vertices', 'Pattern', 'PatternName', 'PatternColor'] },
    })
    const plan = planPdfImport(document, rawFile([rawPage([known, unknown])]), {
      now: new Date('2026-10-26T12:00:00.000Z'),
      newId: sequentialIds(),
    })
    const [mapped, keptLook] = plan.markups
    expect(mapped.style.fillPattern).toMatchObject({ pattern: 'diagonal', angleDeg: 135 })
    expect(mapped.imported?.extra).toBe('<<>>')
    expect(keptLook.style.fillPattern).toBeUndefined()
    expect(plan.assetNeeds.map((need) => need.markupId)).toEqual([keptLook.id])
    const result = finishPdfImport(
      plan,
      new Map([
        [
          keptLook.id,
          { assetId: '4'.repeat(64), bytes: new Uint8Array([1]), mediaType: 'application/pdf' },
        ],
      ]),
    )
    expect(result.markups[1].imported?.appearanceAssetId).toBe('4'.repeat(64))
    expect(pdfDocumentErrors(applyPdfImport(document, result))).toEqual([])
  })
})
