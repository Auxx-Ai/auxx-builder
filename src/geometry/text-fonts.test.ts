import { readFile } from 'node:fs/promises'
import fontkit from '@pdf-lib/fontkit'
import { describe, expect, it } from 'vitest'
import interMetrics from './text-metrics/inter.json'
import {
  faceLineMetrics,
  familyHasGlyph,
  fontMetricsIfLoaded,
  isTextFamily,
  loadFontMetrics,
  loadFontMetricsFor,
  parseTextFaceKey,
  RICH_TEXT_SYMBOLS,
  SYMBOL_FACE_KEY,
  SYMBOL_FAMILY,
  SYMBOL_FONT_FILE,
  SYMBOL_METRICS,
  symbolHasGlyph,
  TEXT_FACES,
  TEXT_FAMILIES,
  TEXT_FAMILIES_WITHOUT_BOLD,
  TEXT_FONT_FILES,
  type FontFaceMetricsTable,
  textFaceKey,
} from './text-fonts'

/** The plan's symbol list (Scope → symbol picker). */
const CANDIDATES = [...'°±⌀²³′″×≤≥∠¼½¾℄✓•']
/** What the symbol face must draw: the symbols no family has, and the list markers ◦ ▪. */
const SYMBOL_SET = [...'⌀≤≥∠℄✓◦▪']

describe('text font families', () => {
  it('has Inter loaded at once and the others only after loading', async () => {
    expect(fontMetricsIfLoaded('inter')).toBe(interMetrics)
    expect(fontMetricsIfLoaded('serif')).toBeUndefined()
    const [serif, again] = await Promise.all([loadFontMetrics('serif'), loadFontMetrics('serif')])
    expect(serif).toBe(again)
    expect(serif.family).toBe('Source Serif 4')
    expect(fontMetricsIfLoaded('serif')).toBe(serif)
    const mono = await loadFontMetrics('mono')
    expect(mono.family).toBe('JetBrains Mono')
  })

  it('gives every face advances, decorations and plausible vertical metrics', async () => {
    for (const table of await loadFontMetricsFor(TEXT_FAMILIES)) {
      expect(table.ascent).toBeGreaterThan(0)
      expect(table.descent).toBeLessThan(0)
      for (const face of TEXT_FACES) {
        const metrics = faceLineMetrics(table, face)
        expect(metrics.underlinePosition).toBeLessThan(0)
        expect(metrics.underlineThickness).toBeGreaterThan(0)
        expect(metrics.strikeoutPosition).toBeGreaterThan(0)
        expect(metrics.strikeoutPosition).toBeLessThan(metrics.ascent)
        expect(metrics.strikeoutThickness).toBeGreaterThan(0)
        expect(metrics.capHeight).toBeGreaterThan(0)
        expect(metrics.capHeight).toBeLessThan(metrics.ascent)
        expect(table.faces[face].advances.A).toBeGreaterThan(0)
      }
    }
  })

  it('makes the mono family monospaced', async () => {
    const mono = await loadFontMetrics('mono')
    const { advances } = mono.faces.regular
    expect(advances.i).toBe(advances.W)
  })

  it('round-trips face keys', () => {
    for (const family of TEXT_FAMILIES)
      for (const face of TEXT_FACES)
        expect(parseTextFaceKey(textFaceKey(family, face))).toEqual({ family, face })
  })

  it('offers exactly the symbols every family face (else Inter) or the symbol face maps', async () => {
    await loadFontMetricsFor(TEXT_FAMILIES)
    // The layout draws a character a family face lacks in Inter's face, then in the symbol face.
    const covered = CANDIDATES.filter(
      (char) =>
        symbolHasGlyph(char) ||
        TEXT_FAMILIES.every((family) =>
          TEXT_FACES.every(
            (face) => familyHasGlyph(family, face, char) || familyHasGlyph('inter', face, char),
          ),
        ),
    )
    expect([...RICH_TEXT_SYMBOLS]).toEqual(covered)
    expect([...RICH_TEXT_SYMBOLS]).toEqual(CANDIDATES)
  })
})

/** A face's kerning rows as `left + right` → adjustment. */
function kerningPairs(face: FontFaceMetricsTable): Map<string, number> {
  const pairs = new Map<string, number>()
  for (const [lefts, row] of Object.entries(face.kerning)) {
    const entries: [string, number][] = []
    for (let i = 0; i < row.length; ) {
      const right = String.fromCodePoint(row.codePointAt(i)!)
      const end = row.indexOf(',', i + right.length)
      entries.push([right, Number(row.slice(i + right.length, end))])
      i = end + 1
    }
    for (const left of lefts) for (const [right, value] of entries) pairs.set(left + right, value)
  }
  return pairs
}

describe('families made at build time (text-fonts.md FNT2)', () => {
  it('makes Arimo Narrow Arimo at 0.82 width, in its table and its files', async () => {
    const [arimo, narrow] = await loadFontMetricsFor(['arimo', 'arimo-narrow'])
    const scaled = (value: number) => Math.round(value * 0.82)
    expect([narrow.unitsPerEm, narrow.ascent, narrow.descent, narrow.lineGap]).toEqual([
      arimo.unitsPerEm,
      arimo.ascent,
      arimo.descent,
      arimo.lineGap,
    ])
    for (const face of TEXT_FACES) {
      const wide = arimo.faces[face]
      const slim = narrow.faces[face]
      expect(Object.keys(slim.advances)).toEqual(Object.keys(wide.advances))
      for (const [char, advance] of Object.entries(wide.advances))
        expect(slim.advances[char], `${face} ${char}`).toBe(scaled(advance))
      const widePairs = kerningPairs(wide)
      expect(widePairs.size).toBeGreaterThan(0)
      const expected = new Map(
        [...widePairs]
          .map(([pair, value]): [string, number] => [pair, scaled(value)])
          .filter(([, value]) => value !== 0),
      )
      expect(kerningPairs(slim)).toEqual(expected)
      expect(slim.capHeight).toBe(wide.capHeight)
      expect(slim.underlinePosition).toBe(wide.underlinePosition)
    }
    // The file itself is named and measured as the table says.
    const file = TEXT_FONT_FILES['arimo-narrow'].files.bold
    const font = fontkit.create(await readFile(new URL(`./text-metrics/${file}`, import.meta.url)))
    expect(font.familyName).toBe(TEXT_FONT_FILES['arimo-narrow'].name)
    expect(font.glyphForCodePoint('W'.codePointAt(0)!).advanceWidth).toBe(
      narrow.faces.bold.advances.W,
    )
  })

  it('draws bold in the regular faces for families without bold', async () => {
    expect(TEXT_FAMILIES_WITHOUT_BOLD.has('osifont')).toBe(true)
    for (const family of TEXT_FAMILIES_WITHOUT_BOLD) {
      const table = await loadFontMetrics(family)
      const { files } = TEXT_FONT_FILES[family]
      expect(table.faces.bold).toEqual(table.faces.regular)
      expect(table.faces.boldItalic).toEqual(table.faces.italic)
      expect(files.bold).toBe(files.regular)
      expect(files.boldItalic).toBe(files.italic)
      expect(table.faces.italic).not.toEqual(table.faces.regular)
    }
  })
})

describe('symbol fallback face (design-rich-text.md DRT4)', () => {
  it('draws every symbol no family has, in the subset WOFF and its table', async () => {
    await loadFontMetricsFor(TEXT_FAMILIES)
    const bytes = await readFile(new URL(`./text-metrics/${SYMBOL_FONT_FILE}`, import.meta.url))
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe('wOFF')
    expect(bytes.length).toBeLessThan(4096)
    const font = fontkit.create(bytes)
    expect(font.familyName).toBe(TEXT_FONT_FILES.symbol.name)
    for (const char of SYMBOL_SET) {
      // No bundled family face has it …
      for (const family of TEXT_FAMILIES)
        for (const face of TEXT_FACES) expect(familyHasGlyph(family, face, char)).toBe(false)
      // … the subset has a real glyph for it, and the table its advance.
      const glyph = font.glyphForCodePoint(char.codePointAt(0)!)
      expect(glyph.id, char).toBeGreaterThan(0)
      expect(glyph.path.toSVG().length, char).toBeGreaterThan(0)
      expect(SYMBOL_METRICS.faces.regular.advances[char]).toBe(glyph.advanceWidth)
      expect(symbolHasGlyph(char)).toBe(true)
    }
    expect(symbolHasGlyph('A')).toBe(false)
  })

  it('is a glyph family with one face, always loaded, never a user family', () => {
    expect(TEXT_FAMILIES).not.toContain(SYMBOL_FAMILY)
    expect(isTextFamily(SYMBOL_FAMILY)).toBe(false)
    expect(fontMetricsIfLoaded(SYMBOL_FAMILY)).toBe(SYMBOL_METRICS)
    expect(SYMBOL_FACE_KEY).toBe('symbol:regular')
    expect(parseTextFaceKey(SYMBOL_FACE_KEY)).toEqual({ family: 'symbol', face: 'regular' })
    for (const face of TEXT_FACES) {
      expect(SYMBOL_METRICS.faces[face]).toEqual(SYMBOL_METRICS.faces.regular)
      expect(TEXT_FONT_FILES.symbol.files[face]).toBe(SYMBOL_FONT_FILE)
    }
    const line = faceLineMetrics(SYMBOL_METRICS, 'regular')
    expect(line.ascent).toBeGreaterThan(0)
    expect(line.descent).toBeLessThan(0)
  })
})
