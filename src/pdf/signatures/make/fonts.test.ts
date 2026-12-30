import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PDF_VECTOR_ART_MAX_NUMBERS } from '../../model/stamp'
import { vectorArtErrors } from '../../model/vector-art'
import { vectorArtNumbers } from './art'
import { cachedSignatureFonts, SIGNATURE_FONTS, type SignatureFontEntry } from './fonts'
import { layoutGlyphs, missingCharacters, typedArt } from './type'

const require = createRequire(import.meta.url)

/** The bundled file of a font, read from `node_modules` (the browser fetches its `?url`). */
async function fileBytes(font: SignatureFontEntry): Promise<Uint8Array> {
  const [scope, name, ...rest] = font.file.split('/')
  const root = dirname(require.resolve(`${scope}/${name}/package.json`))
  return new Uint8Array(await readFile(join(root, ...rest)))
}

describe('SIGNATURE_FONTS', () => {
  it('names for each font the file its URL import loads', () => {
    for (const font of SIGNATURE_FONTS) expect(font.url.toString()).toContain(`${font.file}?url`)
  })
})

describe('bundled fonts through fontkit', () => {
  const load = cachedSignatureFonts(fileBytes)

  it('every bundled font gives outlines for a name', async () => {
    for (const { id } of SIGNATURE_FONTS) {
      const font = await load(id)
      // A typical name of 20 characters.
      const text = 'Maria A. Keller-Vogt'
      expect(missingCharacters(font, `${text} ÄÖÜäöüßéèñç`), id).toEqual([])
      const art = typedArt(font, text)!
      expect(vectorArtErrors(art, 'art'), id).toEqual([])
      expect(art.height, id).toBe(100)
      // A line of handwriting is several times wider than high.
      expect(art.width, id).toBeGreaterThan(300)
      expect(art.width, id).toBeLessThan(1500)
      // One shape per glyph with ink: every character but the two spaces, less the ligatures the
      // font's features form (Dancing Script joins "th").
      const inked = text.replaceAll(' ', '').length
      expect(art.shapes.length, id).toBeLessThanOrEqual(inked)
      expect(art.shapes.length, id).toBeGreaterThanOrEqual(inked - 2)
      // Smooth, and well under the cap.
      expect(vectorArtNumbers(art), id).toBeGreaterThan(1000)
      expect(vectorArtNumbers(art), id).toBeLessThan(PDF_VECTOR_ART_MAX_NUMBERS / 2)
      // The ink touches all four sides of its box.
      const xs = art.shapes.flat(2).filter((_, i) => i % 2 === 0)
      const ys = art.shapes.flat(2).filter((_, i) => i % 2 === 1)
      expect(Math.min(...xs), id).toBe(0)
      expect(Math.max(...xs), id).toBe(art.width)
      expect(Math.min(...ys), id).toBe(0)
      expect(Math.max(...ys), id).toBe(100)
      // An "o" keeps its counter: a shape of two rings.
      const o = typedArt(font, 'o')!
      expect(o.shapes, id).toHaveLength(1)
      expect(o.shapes[0].length, id).toBeGreaterThanOrEqual(2)
    }
  })

  it('lays glyphs out left to right by their advances', async () => {
    const glyphs = layoutGlyphs(await load('caveat'), 'AVA')
    expect(glyphs).toHaveLength(3)
    expect(glyphs[0].x).toBe(0)
    expect(glyphs[1].x).toBeGreaterThan(0)
    expect(glyphs[2].x).toBeGreaterThan(glyphs[1].x)
    expect(glyphs[0].commands[0].command).toBe('moveTo')
  })

  it("applies the font's kerning and ligatures", async () => {
    // Caveat kerns "AV": the V starts left of where a glyph after an unkerned A does.
    const caveat = await load('caveat')
    const [, v] = layoutGlyphs(caveat, 'AV')
    const [, secondA] = layoutGlyphs(caveat, 'AA')
    expect(v.x).toBeLessThan(secondA.x)
    // Dancing Script draws "th" as one glyph.
    expect(layoutGlyphs(await load('dancing-script'), 'th')).toHaveLength(1)
  })
})

describe('cachedSignatureFonts', () => {
  it('opens a font once and forgets a failed load', async () => {
    let calls = 0
    let fail = true
    const load = cachedSignatureFonts(async (font) => {
      calls++
      if (fail) throw new Error('offline')
      return fileBytes(font)
    })
    await expect(load('caveat')).rejects.toThrow('offline')
    fail = false
    const font = await load('caveat')
    expect(await load('caveat')).toBe(font)
    expect(calls).toBe(2)
  })

  it('rejects an id it does not bundle', async () => {
    const load = cachedSignatureFonts(fileBytes)
    await expect(load('comic-sans')).rejects.toThrow('not available')
  })
})
