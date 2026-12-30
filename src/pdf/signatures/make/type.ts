/**
 * A typed mark (Type): the text laid out in a handwriting font and turned into glyph outlines when
 * the mark is made, so a document that holds one needs no font and export embeds none. The outlines
 * become `fill` vector art: one shape per glyph, its contours flattened to closed rings, cropped to
 * the ink and normalized as drawn art (`SIGNATURE_ART_HEIGHT` high, two decimals).
 *
 * Only `layoutGlyphs` touches the font (fontkit's layout: kerning and the font's features); the
 * flattening and cropping work on plain path commands. This module does not import fontkit:
 * `./fonts` opens a font, lazily.
 */
import type { Point2 } from '../../../geometry/vec2'
import { simplifyStroke } from '../../markups/geometry/ink'
import { PDF_VECTOR_ART_MAX_NUMBERS } from '../../model/stamp'
import type { PdfFillArt } from '../model'
import { roundArt, SIGNATURE_ART_HEIGHT } from './art'

/** One command of a glyph's outline, as fontkit's `glyph.path.commands` (font units, y up). */
export interface GlyphPathCommand {
  command: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath'
  args: readonly number[]
}

/** A glyph's outline with where its origin lies on the line, font units. */
export interface PlacedGlyph {
  commands: readonly GlyphPathCommand[]
  x: number
  y: number
}

/** What is read of an opened font (fontkit's `Font`). */
export interface SignatureFont {
  layout(text: string): {
    glyphs: readonly { path: { commands: readonly GlyphPathCommand[] } }[]
    positions: readonly { xAdvance: number; yAdvance: number; xOffset: number; yOffset: number }[]
  }
  hasGlyphForCodePoint(codePoint: number): boolean
}

/**
 * How far a flattened curve may lie from the true one, art units (the art is 100 high; dropping
 * points on a line again adds half of it). At the 12 mm a click places, the outline is off by
 * under 0.02 mm, and by under 0.1 mm dragged to 60 mm high. A name of 20 characters takes 3,500 to
 * 6,000 coordinates (20 to 40 KB of JSON), a sixth of `PDF_VECTOR_ART_MAX_NUMBERS` or less.
 */
export const TYPE_FLATTEN_TOLERANCE = 0.1

/** The text as it is laid out: one line, runs of white space as one space, ends trimmed. */
export const signatureLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The characters of `text` the font has no glyph for (each once), so the dialog can say so. */
export function missingCharacters(font: SignatureFont, text: string): string[] {
  const missing = new Set<string>()
  for (const character of signatureLine(text))
    if (character !== ' ' && !font.hasGlyphForCodePoint(character.codePointAt(0)!))
      missing.add(character)
  return [...missing]
}

/** The glyphs of `text` on one line from the origin, with the font's kerning and features. */
export function layoutGlyphs(font: SignatureFont, text: string): PlacedGlyph[] {
  const run = font.layout(text)
  const glyphs: PlacedGlyph[] = []
  let x = 0
  let y = 0
  run.glyphs.forEach((glyph, i) => {
    const position = run.positions[i]
    glyphs.push({
      commands: glyph.path.commands,
      x: x + (position?.xOffset ?? 0),
      y: y + (position?.yOffset ?? 0),
    })
    x += position?.xAdvance ?? 0
    y += position?.yAdvance ?? 0
  })
  return glyphs
}

/** Segments that keep a curve within `tolerance`, by its second differences (Wang's bound). */
function curveSegments(points: readonly Point2[], tolerance: number): number {
  let worst = 0
  for (let i = 0; i + 2 < points.length; i++) {
    const a = points[i]
    const b = points[i + 1]
    const c = points[i + 2]
    worst = Math.max(worst, Math.hypot(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y))
  }
  const degree = points.length - 1
  const count = Math.ceil(Math.sqrt((degree * (degree - 1) * worst) / (8 * tolerance)))
  return Number.isFinite(count) ? Math.min(Math.max(count, 1), 200) : 1
}

/**
 * A glyph's contours as closed rings (the first point not repeated), moved by (`dx`, `dy`):
 * quadratic and cubic curves become line segments within `tolerance`. A contour of fewer than
 * three points is dropped.
 */
export function glyphRings(
  commands: readonly GlyphPathCommand[],
  dx: number,
  dy: number,
  tolerance: number,
): Point2[][] {
  const rings: Point2[][] = []
  let ring: Point2[] = []
  const end = () => {
    const first = ring[0]
    const last = ring.at(-1)
    if (ring.length > 1 && first.x === last!.x && first.y === last!.y) ring.pop()
    if (ring.length >= 3) rings.push(ring)
    ring = []
  }
  for (const { command, args } of commands) {
    if (command === 'closePath') {
      end()
      continue
    }
    if (command === 'moveTo') {
      end()
      ring.push({ x: args[0] + dx, y: args[1] + dy })
      continue
    }
    const from = ring.at(-1)
    if (!from) continue
    const controls: Point2[] = [from]
    for (let i = 0; i + 1 < args.length; i += 2)
      controls.push({ x: args[i] + dx, y: args[i + 1] + dy })
    if (command === 'lineTo') {
      ring.push(controls[1])
      continue
    }
    const count = curveSegments(controls, tolerance)
    for (let step = 1; step <= count; step++) {
      // De Casteljau at `t`: the control polygon folded down to one point.
      const t = step / count
      let level = controls
      while (level.length > 1)
        level = level.slice(1).map((p, i) => ({
          x: level[i].x + (p.x - level[i].x) * t,
          y: level[i].y + (p.y - level[i].y) * t,
        }))
      ring.push(level[0])
    }
  }
  end()
  return rings
}

/** The height of everything the outlines name, control points too: at least the ink's height. */
function controlHeight(glyphs: readonly PlacedGlyph[]): number {
  let min = Infinity
  let max = -Infinity
  for (const glyph of glyphs)
    for (const { args } of glyph.commands)
      for (let i = 1; i < args.length; i += 2) {
        min = Math.min(min, args[i] + glyph.y)
        max = Math.max(max, args[i] + glyph.y)
      }
  return max - min
}

/** The art of the glyphs flattened within `tolerance` (font units), or null without ink. */
function flattenedArt(glyphs: readonly PlacedGlyph[], tolerance: number): PdfFillArt | null {
  // Points in a row within half the tolerance of a straight line are dropped again.
  const shapes = glyphs
    .map((glyph) =>
      glyphRings(glyph.commands, glyph.x, glyph.y, tolerance).map((ring) =>
        simplifyStroke(ring, tolerance / 2),
      ),
    )
    .filter((rings) => rings.length > 0)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const rings of shapes)
    for (const ring of rings)
      for (const p of ring) {
        minX = Math.min(minX, p.x)
        minY = Math.min(minY, p.y)
        maxX = Math.max(maxX, p.x)
        maxY = Math.max(maxY, p.y)
      }
  if (!(maxX > minX) || !(maxY > minY)) return null
  const scale = SIGNATURE_ART_HEIGHT / (maxY - minY)
  const width = roundArt((maxX - minX) * scale)
  if (!(width > 0)) return null

  const art: PdfFillArt = { paint: 'fill', width, height: SIGNATURE_ART_HEIGHT, shapes: [] }
  for (const rings of shapes) {
    const shape: number[][] = []
    for (const ring of rings) {
      const path: number[] = []
      for (const p of ring) {
        const x = roundArt((p.x - minX) * scale)
        const y = roundArt((p.y - minY) * scale)
        const n = path.length
        if (n >= 2 && path[n - 2] === x && path[n - 1] === y) continue
        path.push(x, y)
      }
      // Rounding may close the ring on its first point again.
      const n = path.length
      if (n > 2 && path[0] === path[n - 2] && path[1] === path[n - 1]) path.length = n - 2
      if (path.length >= 6) shape.push(path)
    }
    if (shape.length) art.shapes.push(shape)
  }
  return art.shapes.length ? art : null
}

const artNumbers = (art: PdfFillArt) =>
  art.shapes.reduce((sum, shape) => sum + shape.reduce((n, ring) => n + ring.length, 0), 0)

/**
 * `fill` art of placed glyphs, or null without ink (only spaces): one shape per glyph with ink,
 * y up, cropped to the ink. Curves are flattened within `TYPE_FLATTEN_TOLERANCE`, and coarser
 * while the art holds more than `PDF_VECTOR_ART_MAX_NUMBERS` coordinates; shapes beyond what fits
 * even then are dropped from the end (thousands of glyphs; no signature).
 */
export function outlineArt(glyphs: readonly PlacedGlyph[]): PdfFillArt | null {
  // The tolerance in font units, from the height the art will about have.
  const unitsPerArtUnit = controlHeight(glyphs) / SIGNATURE_ART_HEIGHT
  if (!(unitsPerArtUnit > 0) || !Number.isFinite(unitsPerArtUnit)) return null
  let tolerance = TYPE_FLATTEN_TOLERANCE * unitsPerArtUnit
  let art = flattenedArt(glyphs, tolerance)
  for (let round = 0; round < 12 && art && artNumbers(art) > PDF_VECTOR_ART_MAX_NUMBERS; round++) {
    tolerance *= 2
    art = flattenedArt(glyphs, tolerance)
  }
  if (!art) return null
  let total = 0
  const fitting = art.shapes.findIndex((shape) => {
    total += shape.reduce((n, ring) => n + ring.length, 0)
    return total > PDF_VECTOR_ART_MAX_NUMBERS
  })
  if (fitting === 0) return null
  // Dropping shapes leaves the box as it was: the kept ones stay where they were set.
  return fitting < 0 ? art : { ...art, shapes: art.shapes.slice(0, fitting) }
}

/** The art of `text` typed in `font`, or null for blank text or text without ink. */
export function typedArt(font: SignatureFont, text: string): PdfFillArt | null {
  const line = signatureLine(text)
  return line ? outlineArt(layoutGlyphs(font, line)) : null
}
