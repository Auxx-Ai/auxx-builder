/**
 * The browser's measurer for character offsets: canvas `measureText` in the run's font family, with
 * a fallback of the same class (serif, sans, mono). Kept apart from `text-selection.ts`, which
 * stays pure and takes any `TextMeasurer`. Where there is no canvas (tests, a worker without
 * `OffscreenCanvas`) the measurer answers null and runs keep the even split.
 */
import { pdfTextFontClass, type PdfTextFontClass } from '../../../integrations/pdf'
import type { TextMeasurer } from './text-selection'

/** Only the ratios of the widths matter, so one size serves; large enough to keep them precise. */
const MEASURE_SIZE_PX = 100

/** The generic family of each class, the last of every font list. */
const GENERIC: Record<PdfTextFontClass, string> = {
  serif: 'serif',
  sans: 'sans-serif',
  mono: 'monospace',
}

const GENERIC_NAMES = new Set(['serif', 'sans-serif', 'monospace'])

/** The CSS font of a run's family: the family itself, then the generic family of its class. */
export function measureFont(fontFamily: string | undefined): string {
  const generic = GENERIC[pdfTextFontClass(fontFamily)]
  const name = (fontFamily ?? '').replace(/["\\]/g, '').trim()
  const family =
    name.length === 0 || GENERIC_NAMES.has(name.toLowerCase()) ? generic : `"${name}", ${generic}`
  return `${MEASURE_SIZE_PX}px ${family}`
}

/** What the measurer needs of a 2D canvas context. */
export interface TextMeasureContext {
  font: string
  measureText(text: string): { width: number }
}

function browserContext(): TextMeasureContext | null {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const context = new OffscreenCanvas(1, 1).getContext('2d')
      if (context) return context
    }
    if (typeof document !== 'undefined') return document.createElement('canvas').getContext('2d')
  } catch {
    // No canvas here (a test environment without one): the even split remains.
  }
  return null
}

/**
 * A measurer over canvas `measureText`. The context is created at the first measure (`context`
 * gives another source, for tests) and each character's width is measured once per font, so a
 * page of many runs costs few measures. Characters are measured one by one: kerning is left out,
 * which the scaling to the run's length evens out.
 */
export function createCanvasTextMeasurer(
  context: () => TextMeasureContext | null = browserContext,
): TextMeasurer {
  let canvas: TextMeasureContext | null | undefined
  const widths = new Map<string, Map<string, number>>()
  return (text, fontFamily) => {
    if (canvas === undefined) canvas = context()
    if (!canvas) return null
    const font = measureFont(fontFamily)
    let known = widths.get(font)
    if (!known) {
      known = new Map()
      widths.set(font, known)
    }
    const advances = [0]
    let total = 0
    let fontSet = false
    for (const ch of text) {
      let width = known.get(ch)
      if (width === undefined) {
        if (!fontSet) {
          canvas.font = font
          fontSet = true
        }
        width = canvas.measureText(ch).width
        if (!Number.isFinite(width) || width < 0) return null
        known.set(ch, width)
      }
      // A character outside the basic plane takes two places of the string; its width is shared.
      for (let i = 1; i <= ch.length; i++) advances.push(total + (width * i) / ch.length)
      total += width
    }
    return advances
  }
}
