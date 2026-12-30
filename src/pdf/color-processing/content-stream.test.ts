import { describe, expect, it } from 'vitest'
import { colorMapper, mapsColors, type PdfPictureColors } from './colors'
import {
  type ContentEnvironment,
  type ContentState,
  initialContentState,
  parseContent,
  rewriteContent,
} from './content-stream'

const text = (bytes: Uint8Array | null) => (bytes ? new TextDecoder('latin1').decode(bytes) : null)
const ops = (bytes: Uint8Array | null) => (bytes ? parseContent(bytes).map((i) => i.op) : [])

const environment = (
  colors: PdfPictureColors,
  extra: Partial<ContentEnvironment> = {},
): ContentEnvironment => ({
  map: colorMapper(colors),
  mapsColors: mapsColors(colors),
  whiteTransparent: colors.whiteTransparent,
  whiteTolerance: 10,
  pageBox: [0, 0, 100, 100],
  backgroundShare: 0.5,
  shared: { painted: false },
  colorSpace: () => null,
  xObject: () => null,
  ...extra,
})

const rewrite = (content: string, colors: PdfPictureColors, extra?: Partial<ContentEnvironment>) =>
  rewriteContent(new TextEncoder().encode(content), environment(colors, extra))

const WHITE_TRANSPARENT: PdfPictureColors = { mode: 'none', whiteTransparent: true }

describe('content stream parsing', () => {
  it('reads operators with their operands, skipping strings, arrays, dictionaries and comments', () => {
    const parsed = parseContent(
      new TextEncoder().encode(
        '% a comment\n/P <</MCID 0>> BDC (a (nested) \\) string) Tj [(x) -20 (y)] TJ 1 0 0 rg EMC',
      ),
    )
    expect(parsed.map((i) => i.op)).toEqual(['BDC', 'Tj', 'TJ', 'rg', 'EMC'])
    expect(parsed[0].operands.map((o) => o.kind)).toEqual(['name', 'other'])
    expect(parsed[3].operands).toEqual([
      { kind: 'number', value: 1 },
      { kind: 'number', value: 0 },
      { kind: 'number', value: 0 },
    ])
  })

  it('skips an inline image’s binary data', () => {
    const parsed = parseContent(
      new TextEncoder().encode('q BI /W 1 /H 1 /BPC 8 /CS /G ID ÿEIÿ EI Q'),
    )
    expect(parsed.map((i) => i.op)).toEqual(['q', 'BI', 'Q'])
  })
})

describe('content stream rewrite', () => {
  it('changes nothing for a stream with no background white', () => {
    expect(rewrite('0 g 10 10 20 20 re f', WHITE_TRANSPARENT)).toBeNull()
  })

  it('drops the white background fill and keeps lines over it', () => {
    const out = rewrite('1 g 0 0 100 100 re f 0 G 0 0 m 100 100 l S', WHITE_TRANSPARENT)
    expect(ops(out)).toEqual(['g', 're', 'n', 'G', 'm', 'l', 'S'])
  })

  it('keeps small white fills (wipeouts) and white strokes, drops a large one', () => {
    const out = rewrite(
      '0 g 0 0 1 1 re f 1 g 10 10 20 20 re f 1 G 0 0 m 5 5 l S 1 g 0 0 80 80 re f',
      WHITE_TRANSPARENT,
    )
    expect(ops(out)).toEqual(['g', 're', 'f', 'g', 're', 'f', 'G', 'm', 'l', 'S', 'g', 're', 'n'])
  })

  it('drops a white first paint whatever its size', () => {
    expect(ops(rewrite('1 1 1 rg 0 0 10 10 re f', WHITE_TRANSPARENT))).toEqual(['rg', 're', 'n'])
  })

  it('measures fills in page space through cm and only within the page box', () => {
    // A 10 × 10 square scaled by 8: 80 × 80 of the 100 × 100 page.
    expect(
      ops(rewrite('0 g 0 0 1 1 re f q 8 0 0 8 0 0 cm 1 g 0 0 10 10 re f Q', WHITE_TRANSPARENT)),
    ).toContain('n')
    // Mostly off the page: 10 × 100 on it.
    expect(rewrite('0 g 0 0 1 1 re f 1 g 90 0 500 100 re f', WHITE_TRANSPARENT)).toBeNull()
  })

  it('measures a fill by its path’s area, not its bounding box', () => {
    const share = { backgroundShare: 0.6 }
    // A diagonal triangle: half the page, though its box is all of it.
    expect(
      rewrite('0 g 0 0 1 1 re f 1 g 0 0 m 100 0 l 0 100 l h f', WHITE_TRANSPARENT, share),
    ).toBeNull()
    // A rotated square through cm: 50 × 50 turned 45°, its box 70.7 × 70.7 = half the page.
    expect(
      rewrite(
        '0 g 0 0 1 1 re f q 0.7071 0.7071 -0.7071 0.7071 50 0 cm 1 g 0 0 50 50 re f Q',
        WHITE_TRANSPARENT,
        { backgroundShare: 0.3 },
      ),
    ).toBeNull()
    // A circle of radius 50 drawn with curves (`c`, `v`, `y`): 78.5 % of the page.
    const k = 27.6
    const circle = [
      '1 g 100 50 m',
      `100 ${50 + k} ${50 + k} 100 50 100 c`,
      `${50 - k} 100 0 ${50 + k} 0 50 c`,
      `0 ${50 - k} ${50 - k} 0 50 0 c`,
      `${50 + k} 0 100 ${50 - k} 100 50 c f`,
    ].join(' ')
    expect(ops(rewrite(`0 g 0 0 1 1 re f ${circle}`, WHITE_TRANSPARENT, share))).toContain('n')
    const curves = `1 g 0 0 m 100 0 l 100 100 0 100 v 0 0 0 0 y f`
    expect(ops(rewrite(`0 g 0 0 1 1 re f ${curves}`, WHITE_TRANSPARENT, share))).toContain('n')
  })

  it('maps device colors through the mode', () => {
    const out = rewrite('1 0 0 rg 0 0 1 RG 0 0 0 1 k', {
      mode: 'colorize',
      color: '#00ff00',
      whiteTransparent: false,
    })
    // Red (luma 76) and blue (luma 29) become lightened green; CMYK black becomes green.
    expect(ops(out)).toEqual(['rg', 'RG', 'rg'])
    expect(text(out)).toContain('0 1 0 rg')
  })

  it('maps ICC-based sc colors and the initial color of cs', () => {
    const out = rewrite(
      '/CS0 cs 1 0 0 sc /CS1 cs /P0 scn',
      { mode: 'grayscale', whiteTransparent: false },
      {
        colorSpace: (name) => (name === 'CS0' ? 'rgb' : null),
      },
    )
    expect(ops(out)).toEqual(['rg', 'rg', 'cs', 'scn'])
  })

  it('turns a No Color paint into n, and a fill-and-stroke into the remaining paint', () => {
    const colors: PdfPictureColors = {
      mode: 'modify',
      rows: [{ from: '#ff0000', to: null, tolerance: 0 }],
      whiteTransparent: false,
    }
    expect(ops(rewrite('1 0 0 rg 0 0 1 1 re f', colors))).toEqual(['rg', 're', 'n'])
    expect(ops(rewrite('1 0 0 rg 0 G 0 0 1 1 re B', colors))).toEqual(['rg', 'RG', 're', 'S'])
    expect(ops(rewrite('0 g 1 0 0 RG 0 0 1 1 re b*', colors))).toEqual([
      'rg',
      'RG',
      're',
      'h',
      'f*',
    ])
  })

  it('drops every white with Modify White → None, wipeouts included', () => {
    const colors: PdfPictureColors = {
      mode: 'modify',
      rows: [{ from: '#ffffff', to: null, tolerance: 5 }],
      whiteTransparent: false,
    }
    // Mapping colors writes every known color as RGB.
    expect(ops(rewrite('0 g 0 0 1 1 re f 1 g 10 10 5 5 re f', colors))).toEqual([
      'rg',
      're',
      'f',
      'rg',
      're',
      'n',
    ])
  })

  it('hides text of No Color with render mode 3 and restores the mode', () => {
    const colors: PdfPictureColors = {
      mode: 'modify',
      rows: [{ from: '#000000', to: null, tolerance: 0 }],
      whiteTransparent: false,
    }
    const out = rewrite('BT 0 g /F1 12 Tf (Hi) Tj ET', colors)
    expect(text(out)).toContain('3 Tr (Hi) Tj 0 Tr')
  })

  it('keeps white text with white transparent', () => {
    expect(rewrite('0 g 0 0 1 1 re f BT 1 g /F1 12 Tf (Hi) Tj ET', WHITE_TRANSPARENT)).toBeNull()
  })

  it('hands forms their state and counts images as the first paint', () => {
    const seen: ContentState[] = []
    const shared = { painted: false }
    rewrite('q 2 0 0 2 5 5 cm 1 0 0 rg /Fm0 Do Q', WHITE_TRANSPARENT, {
      shared,
      xObject: (_name, state) => {
        seen.push(state)
        return 'form'
      },
    })
    expect(seen[0].ctm).toEqual([2, 0, 0, 2, 5, 5])
    expect(seen[0].fill.rgb).toEqual([255, 0, 0])
    expect(shared.painted).toBe(false)
    const out = rewrite('/Im0 Do 1 g 0 0 10 10 re f', WHITE_TRANSPARENT, { xObject: () => 'image' })
    expect(out).toBeNull()
  })

  it('removes an image mask drawn in No Color', () => {
    const colors: PdfPictureColors = {
      mode: 'modify',
      rows: [{ from: '#000000', to: null, tolerance: 0 }],
      whiteTransparent: false,
    }
    expect(ops(rewrite('0 g /Im0 Do', colors, { xObject: () => 'image-mask' }))).toEqual(['rg'])
  })

  it('starts from a given state', () => {
    const out = rewriteContent(
      new TextEncoder().encode('0 0 100 100 re f'),
      environment(WHITE_TRANSPARENT),
      { ...initialContentState(), fill: { rgb: [255, 255, 255], none: false } },
    )
    expect(ops(out)).toEqual(['re', 'n'])
  })
})
