import { describe, expect, it } from 'vitest'
import { PAGE_TINT_UNIFORM, withPageTint } from '../overlay/overlay-blend'
import {
  DARK_PAGE_INK,
  DARK_PAGE_PAPER,
  keyedPhotoPixel,
  PAGE_TONE,
  PAGE_TONE_MAX_PHOTOS,
  PAGE_TONE_UNIFORMS,
  pagePaperColor,
  type Rgb,
  toneDark,
  toneDim,
  tonePixel,
  withPageTone,
} from './tone'

const gray = (value: number): Rgb => [value, value, value]
const rgb = (hex: string): Rgb => {
  const value = Number.parseInt(hex.slice(1), 16)
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}

/** WCAG relative luminance of an sRGB-encoded color. */
const luminance = ([r, g, b]: Rgb) => {
  const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
const hue = ([r, g, b]: Rgb) => {
  const high = Math.max(r, g, b)
  const chroma = high - Math.min(r, g, b)
  if (chroma === 0) return 0
  const h =
    high === r
      ? ((g - b) / chroma + 6) % 6
      : high === g
        ? (b - r) / chroma + 2
        : (r - g) / chroma + 4
  return h * 60
}
const distance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

const DISCIPLINES: Record<string, Rgb> = {
  red: [1, 0, 0],
  orange: [1, 0.5, 0],
  yellow: [1, 1, 0],
  green: [0, 0.7, 0],
  cyan: [0, 1, 1],
  blue: [0, 0, 1],
  navy: [0, 0, 0.5],
  purple: [0.5, 0, 0.5],
  magenta: [1, 0, 1],
  brown: [0.55, 0.27, 0.07],
}

describe('Dim', () => {
  it('lowers the white point and keeps black', () => {
    expect(toneDim(gray(1))).toEqual(gray(PAGE_TONE.dimPaper))
    expect(toneDim(gray(0))).toEqual(gray(0))
  })
  it('keeps the ratio between inks', () => {
    const [r, g, b] = toneDim([0.8, 0.4, 0.2])
    expect(r / g).toBeCloseTo(2)
    expect(g / b).toBeCloseTo(2)
  })
})

describe('Dark', () => {
  it('turns white to the paper and black to the ink, all three channels', () => {
    for (const channel of [0, 1, 2]) {
      expect(toneDark(gray(1))[channel]).toBeCloseTo(PAGE_TONE.darkPaper[channel])
      expect(toneDark(gray(0))[channel]).toBeCloseTo(PAGE_TONE.darkInk[channel])
    }
  })
  it('gives paper and ink the pane’s cool hue, a slight tint, the paper clear of the pane', () => {
    const pane = rgb('#181d24')
    for (const color of [rgb(DARK_PAGE_PAPER), rgb(DARK_PAGE_INK)]) {
      expect(Math.abs(hue(color) - hue(pane))).toBeLessThan(5)
      expect(Math.max(...color) - Math.min(...color)).toBeLessThan(0.05)
    }
    expect(contrast(rgb(DARK_PAGE_PAPER), pane)).toBeGreaterThan(1.2)
    expect(pagePaperColor('dark')).toBe(DARK_PAGE_PAPER)
  })
  it('has no threshold: the gray ramp falls in even steps in every channel', () => {
    for (const channel of [0, 1, 2]) {
      const step = (PAGE_TONE.darkInk[channel] - PAGE_TONE.darkPaper[channel]) / 255
      for (let i = 1; i < 256; i++) {
        const before = toneDark(gray((i - 1) / 255))[channel]
        const after = toneDark(gray(i / 255))[channel]
        expect(before - after).toBeCloseTo(step, 6)
      }
    }
  })
  it('keeps a faint gray hatch off the paper', () => {
    const hatch = toneDark(gray(0.9))
    expect(hatch[0] - PAGE_TONE.darkPaper[0]).toBeGreaterThan(0.07)
  })
  it('moves smoothly from a neutral to a color: no jump along an antialiased edge', () => {
    for (const color of Object.values(DISCIPLINES)) {
      let last = toneDark(gray(1))
      for (let a = 1; a <= 100; a++) {
        const coverage = a / 100
        const edge: Rgb = [
          1 + (color[0] - 1) * coverage,
          1 + (color[1] - 1) * coverage,
          1 + (color[2] - 1) * coverage,
        ]
        const next = toneDark(edge)
        expect(distance(next, last)).toBeLessThan(0.05)
        last = next
      }
    }
  })
  it('stays in gamut', () => {
    for (let r = 0; r <= 1; r += 0.1)
      for (let g = 0; g <= 1; g += 0.1)
        for (let b = 0; b <= 1; b += 0.1)
          for (const channel of toneDark([r, g, b])) {
            expect(channel).toBeGreaterThanOrEqual(-1e-9)
            expect(channel).toBeLessThanOrEqual(1 + 1e-9)
          }
  })
  it('keeps the hue of a saturated line; only a light warm color leans toward orange', () => {
    for (const [name, color] of Object.entries(DISCIPLINES)) {
      const delta = Math.abs(hue(toneDark(color)) - hue(color))
      expect(Math.min(delta, 360 - delta), name).toBeLessThan(name === 'yellow' ? 9 : 1)
    }
    expect(hue(toneDark(DISCIPLINES.yellow))).toBeLessThan(hue(DISCIPLINES.yellow))
  })
  it('keeps colored lines readable on the paper and apart from one another', () => {
    const paper = toneDark(gray(1))
    const shown = Object.entries(DISCIPLINES).map(
      ([name, color]) => [name, toneDark(color)] as const,
    )
    for (const [, color] of shown) expect(contrast(color, paper)).toBeGreaterThanOrEqual(3)
    for (const [a, colorA] of shown)
      for (const [b, colorB] of shown)
        if (a !== b) expect(distance(colorA, colorB), `${a} and ${b}`).toBeGreaterThan(0.12)
  })
  it('leaves black text readable on a saturated yellow fill', () => {
    expect(contrast(toneDark(gray(0)), toneDark([1, 1, 0]))).toBeGreaterThanOrEqual(2)
  })
})

describe('yellows, oranges and creams on Dark', () => {
  const WARM: Record<string, Rgb> = {
    cream: rgb('#fff9c4'),
    pale: rgb('#fff2b3'),
    butter: rgb('#ffe680'),
    peach: rgb('#ffd9b3'),
    paleOrange: rgb('#ffcc99'),
    yellow: rgb('#ffff00'),
    gold: rgb('#ffc000'),
    orange: rgb('#ff8000'),
  }
  const PALE = ['cream', 'pale', 'butter', 'peach', 'paleOrange']
  /** HSV value: a yellow under about two thirds of full reads as olive, a cream as brown. */
  const valueOf = (color: Rgb) => Math.max(...color)

  it('come up out of olive and brown', () => {
    expect(valueOf(toneDark(WARM.yellow))).toBeGreaterThan(0.7)
    expect(valueOf(toneDark(WARM.gold))).toBeGreaterThan(0.75)
    expect(valueOf(toneDark(WARM.orange))).toBeGreaterThan(0.85)
    for (const name of PALE) expect(valueOf(toneDark(WARM[name])), name).toBeGreaterThan(0.45)
  })
  it('keep yellow more yellow than gold, and gold more yellow than orange', () => {
    const shown = (name: string) => hue(toneDark(WARM[name]))
    expect(shown('yellow')).toBeGreaterThan(shown('gold') + 5)
    expect(shown('gold')).toBeGreaterThan(shown('orange') + 5)
    expect(shown('yellow')).toBeGreaterThan(48)
  })
  it('stay warm: red over green over blue', () => {
    for (const [name, color] of Object.entries(WARM)) {
      const [r, g, b] = toneDark(color)
      expect(r, name).toBeGreaterThan(g)
      expect(g, name).toBeGreaterThan(b)
    }
  })
  it('stay apart from one another and from the paper', () => {
    const paper = toneDark(gray(1))
    const shown = Object.entries(WARM).map(([name, color]) => [name, toneDark(color)] as const)
    for (const [name, color] of shown)
      expect(contrast(color, paper), name).toBeGreaterThanOrEqual(2)
    for (const [a, colorA] of shown)
      for (const [b, colorB] of shown)
        if (a !== b) expect(distance(colorA, colorB), `${a} and ${b}`).toBeGreaterThan(0.04)
  })
  it('keep a pale fill quiet, far from glare', () => {
    for (const name of PALE) expect(luminance(toneDark(WARM[name])), name).toBeLessThan(0.3)
  })
  it('leave black text readable on every one of them', () => {
    const ink = toneDark(gray(0))
    for (const [name, color] of Object.entries(WARM))
      expect(contrast(ink, toneDark(color)), name).toBeGreaterThanOrEqual(
        PALE.includes(name) ? 2.5 : 2,
      )
  })
  it('leave colors saved dark as they were: olive and brown keep their hue and the band', () => {
    for (const color of [rgb('#808000'), rgb('#8b4513')]) {
      const shown = toneDark(color)
      expect(Math.abs(hue(shown) - hue(color))).toBeLessThan(1)
      expect(Math.max(...shown)).toBeLessThan(0.7)
    }
  })
})

describe('the paper of a scan', () => {
  const YELLOWED: Rgb = [0.93, 0.87, 0.7]
  const GRAY: Rgb = [0.74, 0.74, 0.73]
  it('reaches the same paper tone in both appearances', () => {
    for (const paper of [YELLOWED, GRAY]) {
      expect(toneDark(paper, paper)[0]).toBeCloseTo(PAGE_TONE.darkPaper[0])
      expect(toneDark(paper, paper)[2]).toBeCloseTo(PAGE_TONE.darkPaper[2])
      expect(toneDim(paper, paper)[1]).toBeCloseTo(PAGE_TONE.dimPaper)
    }
  })
  it('goes dark even unmeasured, and darker than its ink', () => {
    // In steps above the paper, which is no longer at 0.15.
    expect(toneDark(YELLOWED)[1] - PAGE_TONE.darkPaper[1]).toBeLessThan(0.15)
    expect(toneDark(GRAY)[1] - PAGE_TONE.darkPaper[1]).toBeLessThan(0.2)
    expect(toneDark(gray(0.1))[1]).toBeGreaterThan(0.75)
  })
  it('clips what is whiter than the paper', () => {
    expect(toneDark(gray(1), GRAY)[0]).toBeCloseTo(PAGE_TONE.darkPaper[0])
  })
})

describe('tonePixel, paper and keyed photos', () => {
  it('leaves Original alone', () => {
    const rgb: Rgb = [0.1, 0.2, 0.3]
    expect(tonePixel('original', rgb)).toBe(rgb)
  })
  it('names the paper color of each mode', () => {
    expect(pagePaperColor('original')).toBe('#ffffff')
    expect(pagePaperColor('dim')).toBe('#c2c2c2')
    expect(pagePaperColor('dark')).toBe('#282d34')
  })
  it('keeps a keyed photo unchanged except where it is white', () => {
    const color: Rgb = [0.3, 0.6, 0.9]
    expect(keyedPhotoPixel('dark', color)).toEqual(color)
    expect(keyedPhotoPixel('dark', gray(1))[2]).toBeCloseTo(PAGE_TONE.darkPaper[2])
    expect(keyedPhotoPixel('dim', gray(1))[0]).toBeCloseTo(PAGE_TONE.dimPaper)
  })
})

describe('withPageTone', () => {
  const SHADER = '#include <common>\nvoid main() {\n#include <map_fragment>\n}'
  it('runs after the tint, whichever way it is reached', () => {
    const patched = withPageTone(withPageTint(SHADER))
    expect(patched.indexOf(`max( diffuseColor.rgb, ${PAGE_TINT_UNIFORM} )`)).toBeLessThan(
      patched.indexOf('pageToneMode != 0'),
    )
    const alone = withPageTone(SHADER)
    expect(alone.indexOf('#include <map_fragment>')).toBeLessThan(
      alone.indexOf('pageToneMode != 0'),
    )
  })
  it('declares every uniform once, with fixed arrays', () => {
    const patched = withPageTone(SHADER)
    for (const name of Object.values(PAGE_TONE_UNIFORMS))
      expect(patched.match(new RegExp(`uniform \\w+ ${name}\\b`, 'g'))).toHaveLength(1)
    expect(patched).toContain(`pagePhotoS[${PAGE_TONE_MAX_PHOTOS}]`)
  })
  it('has one source, one program: the tones are constants, not per-mode variants', () => {
    const patched = withPageTone(SHADER)
    expect(patched).toContain(`${PAGE_TONE.darkPaper[2]}`)
    expect(patched).toContain(`${PAGE_TONE.darkInk[2]}`)
    expect(patched).toContain(`${PAGE_TONE.warm.saturatedAim}`)
    expect(patched).not.toMatch(/#(if|define)/)
  })
  it('throws when three.js changed its chunks', () => {
    expect(() => withPageTone('void main() {}')).toThrow(/map or common chunk/)
  })
})
