import type { PDFDocument, PDFFont } from 'pdf-lib'
import { describe, expect, it, vi } from 'vitest'
import { embeddedFonts, familyFaceFonts, fontByFace, registerPdfFontkit } from './embedded-fonts'

/** A `PDFDocument` stand-in recording what it embeds. */
function fakeDoc() {
  const embedded: { bytes: Uint8Array; subset: boolean | undefined }[] = []
  const doc = {
    embedFont: vi.fn(async (bytes: Uint8Array, options?: { subset?: boolean }) => {
      embedded.push({ bytes, subset: options?.subset })
      return { name: `font${embedded.length}` } as unknown as PDFFont
    }),
    registerFontkit: vi.fn(),
  }
  return { doc: doc as unknown as PDFDocument, raw: doc, embedded }
}

describe('embeddedFonts', () => {
  it('embeds each key once, as a subset, only when asked', async () => {
    const { doc, embedded } = fakeDoc()
    const bytesOf = vi.fn(async (key: string) => new TextEncoder().encode(key))
    const fontOf = embeddedFonts(doc, bytesOf)
    expect(bytesOf).not.toHaveBeenCalled()
    const [a, b, again] = await Promise.all([
      fontOf('x:regular'),
      fontOf('y:bold'),
      fontOf('x:regular'),
    ])
    expect(again).toBe(a)
    expect(b).not.toBe(a)
    expect(bytesOf.mock.calls.map(([key]) => key)).toEqual(['x:regular', 'y:bold'])
    expect(embedded.map((entry) => entry.subset)).toEqual([true, true])
  })

  it('asks a family font source by face and family, Inter when absent', async () => {
    const { doc } = fakeDoc()
    const source = vi.fn(async () => new Uint8Array([1]))
    const fontOf = fontByFace(familyFaceFonts(doc, source))
    const first = await fontOf('bold')
    expect(await fontOf('bold', 'inter')).toBe(first)
    await fontOf('italic', 'serif')
    expect(source.mock.calls).toEqual([
      ['bold', 'inter'],
      ['italic', 'serif'],
    ])
  })
})

describe('registerPdfFontkit', () => {
  it('takes the module default when the UMD build has one, else the module', () => {
    const fontkit = { create: () => null }
    const withDefault = fakeDoc()
    registerPdfFontkit(withDefault.doc, { default: fontkit })
    expect(withDefault.raw.registerFontkit).toHaveBeenCalledWith(fontkit)
    const bare = fakeDoc()
    registerPdfFontkit(bare.doc, fontkit)
    expect(bare.raw.registerFontkit).toHaveBeenCalledWith(fontkit)
  })
})
