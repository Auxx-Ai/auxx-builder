import fontkit from '@pdf-lib/fontkit'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it, vi } from 'vitest'
import type { TextFace } from '../../geometry/text-layout'
import {
  TEXT_FACES,
  TEXT_FAMILIES,
  TEXT_FAMILIES_WITHOUT_BOLD,
  TEXT_FONT_FILES,
  type TextFamily,
} from '../../geometry/text-fonts'
import { TEXT_FONT_URLS } from '../../scene/primitives/text-font-urls'
import { browserFontSource, cachedFontSource } from './fonts'
import { nodeFontSource } from './test-fixtures'

const fonts = nodeFontSource()

const CASES = TEXT_FAMILIES.flatMap((family) =>
  TEXT_FACES.map((face) => [family, face] as [TextFamily, TextFace]),
)

describe('bundled WOFF for PDF', () => {
  it.each(CASES)('fontkit opens %s %s and pdf-lib embeds it subset', async (family, face) => {
    const bytes = await fonts(face, family)
    // WOFF 1.0 signature.
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('wOFF')
    const font = fontkit.create(bytes)
    // The family's own file for the face (a family without bold loads its regular faces).
    expect(font.familyName).toBe(TEXT_FONT_FILES[family].name)
    // fontkit reads OS/2 fsSelection; its types declare only sFamilyClass.
    const { fsSelection: style } = font['OS/2'] as unknown as {
      fsSelection: { italic: boolean; bold: boolean }
    }
    expect(style.italic).toBe(face === 'italic' || face === 'boldItalic')
    expect(style.bold).toBe(
      (face === 'bold' || face === 'boldItalic') && !TEXT_FAMILIES_WITHOUT_BOLD.has(family),
    )
    expect(font.glyphForCodePoint('ß'.codePointAt(0)!).id).toBeGreaterThan(0)

    const doc = await PDFDocument.create()
    doc.registerFontkit(fontkit)
    const embedded = await doc.embedFont(bytes, { subset: true })
    doc.addPage().drawText('1/4″ = 1′-0″ Größe', { font: embedded, size: 12, x: 10, y: 10 })
    const reopened = await PDFDocument.load(await doc.save())
    expect(reopened.getPageCount()).toBe(1)
    expect(embedded.widthOfTextAtSize('Inter', 10)).toBeGreaterThan(0)
  })

  it('gives the symbol face its subset for any face, and pdf-lib embeds it', async () => {
    const bytes = await fonts('bold', 'symbol')
    expect(bytes).toBe(await fonts('bold', 'symbol'))
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('wOFF')
    const font = fontkit.create(bytes)
    expect(font.postscriptName).toBe('STIXTwoMath-Regular')
    const doc = await PDFDocument.create()
    doc.registerFontkit(fontkit)
    const embedded = await doc.embedFont(bytes, { subset: true })
    doc.addPage().drawText('⌀≤≥∠℄✓◦▪', { font: embedded, size: 12, x: 10, y: 10 })
    const reopened = await PDFDocument.load(await doc.save())
    expect(reopened.getPageCount()).toBe(1)
    expect(embedded.widthOfTextAtSize('⌀', 10)).toBeCloseTo(6.2, 6)
  })

  it('defaults to Inter when no family is given', async () => {
    expect(await fonts('bold')).toBe(await fonts('bold', 'inter'))
    expect(await fonts('bold')).not.toBe(await fonts('bold', 'serif'))
  })

  it('loads each face once and retries a failed load', async () => {
    let calls = 0
    let fail = true
    const source = cachedFontSource(async () => {
      calls++
      if (fail) throw new Error('offline')
      return new Uint8Array([1])
    })
    await expect(source('regular', 'mono')).rejects.toThrow('offline')
    fail = false
    await source('regular', 'mono')
    await source('regular', 'mono')
    expect(calls).toBe(2)
  })

  it('fetches, and troika draws, each family face from its own file', async () => {
    const fetched: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        fetched.push(url)
        return new Response(new Uint8Array([1]))
      }),
    )
    const source = browserFontSource()
    for (const [family, face] of CASES) {
      const file = TEXT_FONT_FILES[family].files[face]
      await source(face, family)
      expect(fetched.at(-1), `${family} ${face}`).toMatch(new RegExp(`/${file}(\\?|$)`))
      expect(TEXT_FONT_URLS[family][face], `${family} ${face}`).toMatch(
        new RegExp(`/${file}(\\?|$)`),
      )
    }
  })
})
