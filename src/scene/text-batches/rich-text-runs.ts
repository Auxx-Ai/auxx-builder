/**
 * A rich text layout's glyph runs as text batch runs, grouped by face (first written for the PDF
 * markup batches, `src/pdf/markups/render/batch-model.ts`). The caller places the layout's
 * box-local millimetres (`place`) and draws the decorations (highlights, rules, bullets) with its
 * own lines and fills.
 */
import type { RichTextLayout } from '../../geometry/rich-text-layout'
import type { TextFaceKey } from '../../geometry/text-fonts'
import type { TextBox } from '../../geometry/text-layout'
import type { Point2 } from '../../geometry/vec2'
import type { TextBatchRun } from './types'

/** How far glyphs may reach above and below their baseline, em (overlap tests only: generous). */
export const GLYPH_REACH_EM = Object.freeze({ above: 1.1, below: 0.35 })

/** One face's runs and their extent in the layout's own (box-local) millimetres. */
export interface RichTextFaceRuns {
  runs: TextBatchRun[]
  extent: TextBox
}

/**
 * The glyph runs of `layout` by face, in order of first appearance: each run's baseline origin
 * mapped by `place` (box-local mm → paper mm), turned by `rotationRad`, at `opacity`. A Fixed box
 * (`layout.clip`) drops lines wholly below its clip and clips each run with troika's `clipRect`.
 */
export function richTextFaceRuns(
  layout: RichTextLayout,
  place: (p: Point2) => Point2,
  rotationRad: number,
  opacity = 1,
): Map<TextFaceKey, RichTextFaceRuns> {
  const clip = layout.clip
  const byFace = new Map<TextFaceKey, RichTextFaceRuns>()
  for (const run of layout.glyphRuns) {
    const line = layout.lines[run.line]
    // A line wholly below a Fixed box's clip draws nothing.
    if (clip && line && line.top <= clip.minY) continue
    const origin = place({ x: run.x, y: run.baselineY })
    const sx = run.scaleX ?? 1
    const reach: TextBox = {
      minX: run.x,
      maxX: run.x + run.widthMm,
      minY: run.baselineY - GLYPH_REACH_EM.below * run.sizeMm,
      maxY: run.baselineY + GLYPH_REACH_EM.above * run.sizeMm,
    }
    let face = byFace.get(run.faceKey)
    if (!face) {
      face = { runs: [], extent: reach }
      byFace.set(run.faceKey, face)
    } else {
      const { extent } = face
      face.extent = {
        minX: Math.min(extent.minX, reach.minX),
        minY: Math.min(extent.minY, reach.minY),
        maxX: Math.max(extent.maxX, reach.maxX),
        maxY: Math.max(extent.maxY, reach.maxY),
      }
    }
    face.runs.push({
      text: run.text,
      x: origin.x,
      y: origin.y,
      rotationRad,
      fontSize: run.sizeMm,
      color: run.color,
      opacity,
      clipRect: clip
        ? [
            (clip.minX - run.x) / sx,
            clip.minY - run.baselineY,
            (clip.maxX - run.x) / sx,
            clip.maxY - run.baselineY,
          ]
        : null,
      ...(run.scaleX !== undefined ? { scaleX: run.scaleX } : {}),
    })
  }
  return byFace
}
