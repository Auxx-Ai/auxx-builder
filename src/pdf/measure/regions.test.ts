import { pointRingDistance } from '../../geometry/vec2'
import { describe, expect, it } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import type { PdfCalibration } from '../model/calibration'
import { defaultMeasureFormat } from '../model/factory'
import {
  movedRegionVertex,
  nextScaleRegionName,
  overlappingRegions,
  pageRegionsOverlap,
  pickScaleRegion,
  REGION_NO_AREA_MESSAGE,
  REGION_NOT_SIMPLE_MESSAGE,
  REGION_TOO_FEW_POINTS_MESSAGE,
  rectangleOutline,
  regionLabelAnchor,
  regionOutlineRefusal,
  regionPlacementRefusal,
  regionVertexAt,
  SCALE_REGIONS_OVERLAP_MESSAGE,
} from './regions'

const box = (x0: number, y0: number, x1: number, y1: number) =>
  rectangleOutline({ x: x0, y: y0 }, { x: x1, y: y1 })

function region(id: string, name: string, outline = box(10, 10, 50, 50), pageId = 'page-1') {
  return {
    id,
    pageId,
    region: { name, outline },
    ratio: 48,
    source: { kind: 'preset', presetId: 'arch-48' },
    format: defaultMeasureFormat('imperial'),
  } satisfies PdfCalibration
}

function documentWith(...calibrations: PdfCalibration[]) {
  const { document } = markupHistory()
  document.records.calibrations = calibrations
  return document
}

describe('outline refusals', () => {
  it('needs three points, an area and no crossing', () => {
    expect(regionOutlineRefusal(box(0, 0, 10, 10))).toBeNull()
    expect(regionOutlineRefusal(box(0, 0, 10, 10).slice(0, 2))).toBe(REGION_TOO_FEW_POINTS_MESSAGE)
    expect(
      regionOutlineRefusal([
        { x: 0, y: 0 },
        { x: 5, y: 5 },
        { x: 10, y: 10 },
      ]),
    ).toBe(REGION_NO_AREA_MESSAGE)
    expect(
      regionOutlineRefusal([
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 10, y: 0 },
        { x: 0, y: 10 },
      ]),
    ).toBe(REGION_NOT_SIMPLE_MESSAGE)
  })
})

describe('overlap', () => {
  const document = documentWith(
    region('a', 'Region 1'),
    region('b', 'Region 2', box(60, 10, 90, 40)),
  )

  it('finds overlaps by crossing edges, containment and identical outlines', () => {
    expect(overlappingRegions(document, 'page-1', box(40, 40, 70, 70)).map((r) => r.id)).toEqual([
      'a',
    ])
    expect(overlappingRegions(document, 'page-1', box(20, 20, 30, 30)).map((r) => r.id)).toEqual([
      'a',
    ])
    expect(overlappingRegions(document, 'page-1', box(0, 0, 100, 100)).map((r) => r.id)).toEqual([
      'a',
      'b',
    ])
    expect(overlappingRegions(document, 'page-1', box(10, 10, 50, 50)).map((r) => r.id)).toEqual([
      'a',
    ])
  })

  it('lets regions touch, ignores the edited region and other pages', () => {
    expect(regionPlacementRefusal(document, 'page-1', box(50, 10, 60, 50))).toBeNull()
    expect(regionPlacementRefusal(document, 'page-1', box(5, 5, 55, 55), 'a')).toBeNull()
    expect(regionPlacementRefusal(document, 'page-2', box(10, 10, 50, 50))).toBeNull()
    expect(regionPlacementRefusal(document, 'page-1', box(45, 10, 65, 20))).toBe(
      SCALE_REGIONS_OVERLAP_MESSAGE,
    )
  })

  it('tells whether a page has overlapping regions', () => {
    expect(pageRegionsOverlap(document, 'page-1')).toBe(false)
    expect(
      pageRegionsOverlap(
        documentWith(region('a', 'A'), region('b', 'B', box(30, 30, 70, 70))),
        'page-1',
      ),
    ).toBe(true)
  })
})

describe('names, labels, picking and grips', () => {
  it('names a new region with the smallest free number', () => {
    expect(nextScaleRegionName(documentWith(), 'page-1')).toBe('Region 1')
    const document = documentWith(
      region('a', 'region 1'),
      region('b', 'Region 3', box(60, 0, 70, 10)),
    )
    expect(nextScaleRegionName(document, 'page-1')).toBe('Region 2')
    expect(nextScaleRegionName(document, 'page-2')).toBe('Region 1')
  })

  it('anchors the label at the upper left', () => {
    expect(regionLabelAnchor(box(10, 20, 50, 60))).toEqual({ x: 10, y: 60 })
  })

  it('picks the nearest outline within the tolerance, not the inside', () => {
    const document = documentWith(region('a', 'A'), region('b', 'B', box(52, 10, 90, 50)))
    expect(pickScaleRegion(document, 'page-1', { x: 50.5, y: 30 }, 2)?.id).toBe('a')
    expect(pickScaleRegion(document, 'page-1', { x: 51.5, y: 30 }, 2)?.id).toBe('b')
    expect(pickScaleRegion(document, 'page-1', { x: 30, y: 30 }, 2)).toBeNull()
    expect(pointRingDistance({ x: 30, y: 30 }, box(10, 10, 50, 50))).toBe(20)
  })

  it('finds and moves a vertex', () => {
    const outline = box(10, 10, 50, 50)
    expect(regionVertexAt(outline, { x: 49, y: 51 }, 2)).toBe(2)
    expect(regionVertexAt(outline, { x: 30, y: 30 }, 2)).toBe(-1)
    expect(movedRegionVertex(outline, 2, { x: 60, y: 60 })[2]).toEqual({ x: 60, y: 60 })
    expect(outline[2]).toEqual({ x: 50, y: 50 })
  })
})
