/**
 * Synthetic tagged symbols for the Visual Search tag tests: a door tag (a 6 mm square with its mark
 * in the upper half) as a template, and hits of it placed, turned, mirrored and scaled on a page
 * with their text written as pdf.js gives it (start, up vector, glyph box).
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfTextRun } from '../../integrations/pdf/text'
import type { VisualHit, VisualPose, VisualTemplate } from './model'
import { posePoint } from './tags'

/** The door tag's half side, mm. */
export const TAG_HALF_MM = 3
/** Where its mark sits from the square's centre, template mm: off centre, so mirroring shows. */
export const TAG_OFFSET = { x: 1, y: 1.5 } as const
/** The text height of the mark, mm. */
export const TAG_TEXT_MM = 1.8

/** A run of `text` whose box centre is `centre`, reading along `angleDeg` (page mm). */
export function runCentredAt(
  text: string,
  centre: Point2,
  height = TAG_TEXT_MM,
  angleDeg = 0,
): PdfTextRun {
  const a = (angleDeg * Math.PI) / 180
  const width = text.length * height * 0.6
  const dir = { x: Math.cos(a), y: Math.sin(a) }
  const up = { x: -dir.y * height, y: dir.x * height }
  const start = {
    x: centre.x - (dir.x * width) / 2 - up.x / 2,
    y: centre.y - (dir.y * width) / 2 - up.y / 2,
  }
  const end = { x: start.x + dir.x * width, y: start.y + dir.y * width }
  const xs = [start.x, end.x, start.x + up.x, end.x + up.x]
  const ys = [start.y, end.y, start.y + up.y, end.y + up.y]
  return {
    text,
    startMm: start,
    endMm: end,
    upMm: up,
    boxMm: {
      minX: Math.min(...xs),
      minY: Math.min(...ys),
      maxX: Math.max(...xs),
      maxY: Math.max(...ys),
    },
    endsLine: true,
    angleDeg: ((angleDeg % 360) + 360) % 360,
  }
}

const SQUARE: Point2[] = [
  { x: -TAG_HALF_MM, y: -TAG_HALF_MM },
  { x: TAG_HALF_MM, y: -TAG_HALF_MM },
  { x: TAG_HALF_MM, y: TAG_HALF_MM },
  { x: -TAG_HALF_MM, y: TAG_HALF_MM },
]

/** The door tag template, boxed at (100, 100) with mark "D1". */
export function doorTagTemplate(): VisualTemplate {
  const segments: number[] = []
  for (let i = 0; i < 4; i++) {
    const a = SQUARE[i]
    const b = SQUARE[(i + 1) % 4]
    segments.push(a.x, a.y, b.x, b.y)
  }
  return {
    kind: 'vector',
    source: {
      documentId: 'doc',
      pageIndex: 0,
      boxMm: { minX: 96, minY: 96, maxX: 104, maxY: 104 },
    },
    segments,
    arcRadii: [],
    filled: false,
    radiusMm: Math.hypot(TAG_HALF_MM, TAG_HALF_MM),
    hash: null,
    mirrorHash: null,
    tag: { literal: 'D1', pattern: '^[A-Z]\\d+$', offset: { ...TAG_OFFSET } },
  }
}

/** A pose at (x, y), turned by `degrees`, maybe mirrored and scaled. */
export const poseAt = (
  x: number,
  y: number,
  degrees = 0,
  mirrored = false,
  scale = 1,
): VisualPose => ({ x, y, rotation: (degrees * Math.PI) / 180, mirrored, scale })

/** A hit of the door tag at `pose` (its outline the posed square), band Exact. */
export function doorTagHit(pose: VisualPose, overrides: Partial<VisualHit> = {}): VisualHit {
  return {
    id: `doc:0:${Math.round(pose.x)}:${Math.round(pose.y)}`,
    documentId: 'doc',
    pageIndex: 0,
    pose,
    score: 1,
    band: 'exact',
    source: 'coverage',
    outlineMm: SQUARE.map((p) => posePoint(pose, p)),
    ...overrides,
  }
}

/**
 * The mark of a door tag at `pose` as the page would hold it: at the posed offset, reading along
 * the symbol's turn when `turned` (Revit keeps tags upright otherwise), never mirrored.
 */
export function doorTagText(pose: VisualPose, text: string, turned = true): PdfTextRun {
  const centre = posePoint(pose, TAG_OFFSET)
  const degrees = turned ? (pose.rotation * 180) / Math.PI : 0
  return runCentredAt(text, centre, TAG_TEXT_MM * pose.scale, degrees)
}
