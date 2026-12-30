/**
 * The Edges overlay and Not an edge: lines by class, the line under a click, its cluster and
 * signature, and Ignore similar matching the other copies of a shape and lines of the same style.
 */
import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../integrations/pdf'
import { EDGE_CLASS } from './edge-classes'
import { edgeClassCounts, edgeOverlayLines, edgeSegmentAt, notAnEdgeTarget } from './edge-overlay'
import { pointsBox } from './region-raster'
import { pickRegion, readRegions, regionPage } from './regions'
import { DrawnPage } from './test-fixtures'

const segmentsOf = (drawn: DrawnPage, draw: () => void) => {
  const first = drawn.segmentCount
  draw()
  return Array.from({ length: drawn.segmentCount - first }, (_, k) => first + k)
}

/**
 * A room 0..200 × 0..100 inside a sheet border, split at x = 100 by a partition, with two small
 * vee marks of one shape and a second room line of the partition's style at x = 150.
 */
function room() {
  const drawn = new DrawnPage()
    .line(
      [
        [0, 0],
        [200, 0],
        [200, 100],
        [0, 100],
      ],
      {},
      true,
    )
    .line(
      [
        [-50, -50],
        [250, -50],
        [250, 150],
        [-50, 150],
      ],
      {},
      true,
    )
  const vee = (x: number, y: number) =>
    segmentsOf(drawn, () =>
      drawn.line(
        [
          [x, y],
          [x + 3, y + 1.5],
          [x + 6, y],
        ],
        { widthMm: 0.1 },
      ),
    )
  const a = vee(20, 20)
  const b = vee(60, 70)
  const partition = segmentsOf(drawn, () => drawn.segment(100, 0, 100, 100, { widthMm: 0.5 }))
  const other = segmentsOf(drawn, () => drawn.segment(150, 0, 150, 100, { widthMm: 0.5 }))
  const runs: PdfTextRun[] = []
  return { linework: drawn.linework(), runs, a, b, partition, other }
}

describe('the Edges overlay (S10)', () => {
  it('draws every line by class and counts them; Not an edge finds the line under a click', () => {
    const { linework, runs, partition } = room()
    const read = regionPage({ runs, linework })!
    const lines = edgeOverlayLines(read)
    const counts = edgeClassCounts(read.edges, read.excluded)
    const total = [...lines.values()].reduce((sum, list) => sum + list.length, 0)
    expect(Object.values(counts).reduce((sum, n) => sum + (n ?? 0), 0)).toBe(total)
    expect(counts.line).toBeGreaterThan(0)
    expect(lines.has('none')).toBe(false)
    // A window keeps only the lines meeting it.
    const windowed = edgeOverlayLines(read, { minX: 90, minY: 40, maxX: 110, maxY: 60 })
    expect([...windowed.values()].flat()).toHaveLength(1)
    // The line under the click, within the tolerance only.
    expect(edgeSegmentAt(read, { x: 100.3, y: 50 }, 0.5)).toBe(partition[0])
    expect(edgeSegmentAt(read, { x: 102, y: 50 }, 0.5)).toBeNull()
    // The regions pass reports the counts too.
    expect(readRegions({ runs, linework }).edgeClasses).toEqual(counts)
  })
})

describe('Not an edge and Ignore similar (S9)', () => {
  it('ignores a line by its segments, and similar lines by their signature', () => {
    const { linework, runs, a, b, partition, other } = room()
    const read = regionPage({ runs, linework })!
    // A small cluster: all its segments, and the shape's signature both copies share.
    const vee = notAnEdgeTarget(read, a[1])
    expect(vee.segments).toEqual(a)
    expect(vee.signature).toMatch(/^shape:/)
    expect(read.edges.signatureOf(b[0])).toBe(vee.signature)
    // A long line: itself, and its style (width, color, dash) as the signature.
    const line = notAnEdgeTarget(read, partition[0])
    expect(line.segments).toEqual(partition)
    expect(line.signature).toBe(read.edges.signatureOf(other[0]))
    expect(line.signature).toMatch(/^style:0\.50:/)

    // Not an edge on the partition: the room fills past it.
    const once = regionPage({ runs, linework, ignore: { segments: line.segments } })!
    expect(once.edges.classOf(partition[0])).toBe(EDGE_CLASS.ignored)
    expect(once.edges.classOf(other[0])).not.toBe(EDGE_CLASS.ignored)
    expect(pointsBox(pickRegion(once, { x: 50, y: 50 })!.candidate.outline).maxX).toBeCloseTo(
      150,
      0,
    )
    // Ignore similar: every line of that style, and every copy of the shape.
    const similar = regionPage({
      runs,
      linework,
      ignore: { signatures: [line.signature, vee.signature] },
    })!
    for (const s of [...partition, ...other, ...a, ...b])
      expect(similar.edges.classOf(s)).toBe(EDGE_CLASS.ignored)
    expect(similar.edges.classOf(0)).not.toBe(EDGE_CLASS.ignored)
    expect(pointsBox(pickRegion(similar, { x: 50, y: 50 })!.candidate.outline).maxX).toBeCloseTo(
      200,
      0,
    )
    // An ignored line is not taken again by Not an edge, and shows as ignored.
    expect(edgeSegmentAt(similar, { x: 100, y: 50 }, 0.5)).toBeNull()
    expect(edgeClassCounts(similar.edges, similar.excluded).ignored).toBe(
      partition.length + other.length + a.length + b.length,
    )
  })
})
