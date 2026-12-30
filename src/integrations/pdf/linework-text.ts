/**
 * The text items of a page's operator list: one item per `showText` op that paints, with the
 * ordinal of its op, its characters, its box in page millimetres, its font, size and fill and the
 * chain of ops it flows with. `readLinework` follows the text state beside the graphic state and
 * adds an item per show op when read with `ordinals`.
 *
 * - **Text state:** as pdf.js's canvas keeps it (`CanvasGraphics`, part of the graphic state, so
 *   pushed and popped with `save` and `restore`).
 * - **Boxes:** from the glyph widths the list carries, `PAGE_TEXT_ASCENT` above the baseline and
 *   `PAGE_TEXT_DESCENT` under it, per em of the font's size. Good for finding an item, not for
 *   measuring it: the font's own matrix is not in the list (a Type 3 font's differs from the usual
 *   1/1000) and vertical fonts are read as horizontal.
 * - **Chains:** a show op starts where the last one ended, unless the text was placed anew between
 *   them (`Tm`, `Td`, `T*`, a new `BT`), and pdf.js advances the text position while it draws. A
 *   show op that is skipped does not advance it, so the ops after it in the same chain would move.
 *   Hide a chain whole or not at all (`hideableOrdinals`, `./hidden-ops.ts`).
 * - **Text that paints nothing** (render mode 3 and 7, an OCR layer) is no item; its op still
 *   counts as an ordinal. Text that also clips (modes 4 to 6) is an item with ordinal -1: the clip
 *   is built while it draws, so it cannot be skipped.
 */
import { PAGE_TEXT_ASCENT, PAGE_TEXT_DESCENT } from './text'

/**
 * The text operators of pdf.js read here (`OPS` of pdfjs-dist 6; part of `LINEWORK_OPS`, checked
 * against the library in the tests).
 */
export const TEXT_OPS = Object.freeze({
  beginText: 31,
  setCharSpacing: 33,
  setWordSpacing: 34,
  setHScale: 35,
  setLeading: 36,
  setFont: 37,
  setTextRenderingMode: 38,
  setTextRise: 39,
  moveText: 40,
  setLeadingMoveText: 41,
  setTextMatrix: 42,
  nextLine: 43,
  showText: 44,
  showSpacedText: 45,
})

/** The text's part of the graphic state. */
export interface TextState {
  /** The font's name in the list (pdf.js's loaded name), '' before `setFont`. */
  font: string
  /** Text size as set; negative mirrors the text. */
  size: number
  charSpacing: number
  wordSpacing: number
  /** Horizontal scale, 1 for 100 %. */
  hScale: number
  leading: number
  rise: number
  /** Text rendering mode, 0 to 7. */
  mode: number
  /** The text matrix, null before `setTextMatrix`. */
  matrix: ArrayLike<number> | null
  /** Where the next character goes, and the start of the line, in the text matrix's space. */
  x: number
  y: number
  lineX: number
  lineY: number
  /** The first item of the chain the next show op continues; -1 when the text was placed anew. */
  chain: number
}

export const BASE_TEXT: TextState = {
  font: '',
  size: 0,
  charSpacing: 0,
  wordSpacing: 0,
  hScale: 1,
  leading: 0,
  rise: 0,
  mode: 0,
  matrix: null,
  x: 0,
  y: 0,
  lineX: 0,
  lineY: 0,
  chain: -1,
}

/** The look of a text item (`LineworkTexts`). */
export interface LineworkTextStyle {
  /** The font's name in the list, the same for the same font on a page. */
  font: string
  /** The font's size on the page, mm. */
  sizeMm: number
  /** The fill color as the operator list gives it (`#rrggbb` for most), null when unknown. */
  fill: string | null
}

/**
 * The painted text of a page (`readLinework` with `ordinals: true`), one item per show op, in
 * drawing order.
 */
export interface LineworkTexts {
  count: number
  /** The ordinal of each item's op (`./hidden-ops.ts`), -1 when the text also clips. */
  ordinal: Int32Array
  /** The characters of each item. */
  strings: readonly string[]
  /** `[minX, minY, maxX, maxY]` per item, page mm (see the module comment). */
  boxes: Float64Array
  /** Index into `styles` per item. */
  style: Int32Array
  styles: readonly LineworkTextStyle[]
  /** Index into `PageLinework.groups` per item, -1 outside optional content. */
  groups: Int32Array
  /** The first item of each item's chain (see the module comment); a chain's items are in a row. */
  chain: Int32Array
}

const placed = (text: TextState, x: number, y: number): TextState => ({
  ...text,
  x: text.lineX + x,
  y: text.lineY + y,
  lineX: text.lineX + x,
  lineY: text.lineY + y,
  chain: -1,
})

const numberAt = (args: readonly unknown[] | null, at: number): number => {
  const value = args?.[at]
  return typeof value === 'number' ? value : 0
}

/** The text state after an operator of `TEXT_OPS` that is no show op. */
export function textStep(text: TextState, fn: number, args: readonly unknown[] | null): TextState {
  switch (fn) {
    case TEXT_OPS.beginText:
      return { ...text, matrix: null, x: 0, y: 0, lineX: 0, lineY: 0, chain: -1 }
    case TEXT_OPS.setCharSpacing:
      return { ...text, charSpacing: numberAt(args, 0) }
    case TEXT_OPS.setWordSpacing:
      return { ...text, wordSpacing: numberAt(args, 0) }
    case TEXT_OPS.setHScale:
      return { ...text, hScale: numberAt(args, 0) / 100 }
    case TEXT_OPS.setLeading:
      return { ...text, leading: -numberAt(args, 0) }
    case TEXT_OPS.setFont:
      return { ...text, font: String(args?.[0] ?? ''), size: numberAt(args, 1) }
    case TEXT_OPS.setTextRenderingMode:
      return { ...text, mode: numberAt(args, 0) }
    case TEXT_OPS.setTextRise:
      return { ...text, rise: numberAt(args, 0) }
    case TEXT_OPS.moveText:
      return placed(text, numberAt(args, 0), numberAt(args, 1))
    case TEXT_OPS.setLeadingMoveText:
      return placed({ ...text, leading: numberAt(args, 1) }, numberAt(args, 0), numberAt(args, 1))
    case TEXT_OPS.nextLine:
      return placed(text, 0, text.leading)
    case TEXT_OPS.setTextMatrix: {
      const matrix = args?.[0] as ArrayLike<number> | undefined
      return {
        ...text,
        matrix: matrix && matrix.length >= 6 ? matrix : text.matrix,
        x: 0,
        y: 0,
        lineX: 0,
        lineY: 0,
        chain: -1,
      }
    }
    default:
      return text
  }
}

/** A glyph of a `showText` op (the numbers between glyphs are spacing, in 1/1000 em). */
interface Glyph {
  width?: number
  unicode?: string
  isSpace?: boolean
}

/** The items of one reading, added to as the list is walked. */
export function createTextItems() {
  const ordinals: number[] = []
  const strings: string[] = []
  const boxes: number[] = []
  const styles: number[] = []
  const groups: number[] = []
  const chains: number[] = []
  const styleIndex = new Map<string, number>()
  const styleList: { font: string; sizeMm: number; fill: number }[] = []

  return {
    /**
     * Adds the item of a show op drawn with `text` under `m` (user space to page mm) and returns
     * the text state after it. `ordinal` is the op's, `group` and `fill` the reader's numbers.
     */
    show(
      text: TextState,
      glyphs: readonly unknown[],
      m: ArrayLike<number>,
      ordinal: number,
      group: number,
      fill: number,
    ): TextState {
      const size = Math.abs(text.size)
      const direction = text.size < 0 ? -1 : 1
      let advance = 0
      let string = ''
      for (const glyph of glyphs) {
        if (typeof glyph === 'number') {
          advance -= (glyph * size) / 1000
          continue
        }
        if (!glyph || typeof glyph !== 'object') continue
        const { width, unicode, isSpace } = glyph as Glyph
        const spacing = (isSpace ? text.wordSpacing : 0) + text.charSpacing
        advance += (width ?? 0) * size * 0.001 + spacing * direction
        string += unicode ?? ''
      }
      const endX = text.x + advance * text.hScale * direction
      if (text.mode === 3 || text.mode === 7) return { ...text, x: endX }

      const t = text.matrix ?? [1, 0, 0, 1, 0, 0]
      /** A point of the text matrix's space in page mm. */
      const corner = (x: number, y: number) => {
        const ux = t[0] * x + t[2] * y + t[4]
        const uy = t[1] * x + t[3] * y + t[5]
        return [m[0] * ux + m[2] * uy + m[4], m[1] * ux + m[3] * uy + m[5]]
      }
      const bottom = text.y + text.rise - PAGE_TEXT_DESCENT * size
      const top = text.y + text.rise + PAGE_TEXT_ASCENT * size
      const points = [
        corner(text.x, bottom),
        corner(endX, bottom),
        corner(endX, top),
        corner(text.x, top),
      ]
      const up = [m[0] * t[2] + m[2] * t[3], m[1] * t[2] + m[3] * t[3]]
      const sizeMm = size * Math.hypot(up[0], up[1])
      const key = `${text.font}|${Math.round(sizeMm * 1000)}|${fill}`
      let style = styleIndex.get(key)
      if (style === undefined) {
        style = styleList.length
        styleIndex.set(key, style)
        styleList.push({ font: text.font, sizeMm, fill })
      }
      const item = ordinals.length
      const chain = text.chain >= 0 ? text.chain : item
      ordinals.push(text.mode >= 4 ? -1 : ordinal)
      strings.push(string)
      boxes.push(
        Math.min(...points.map((p) => p[0])),
        Math.min(...points.map((p) => p[1])),
        Math.max(...points.map((p) => p[0])),
        Math.max(...points.map((p) => p[1])),
      )
      styles.push(style)
      groups.push(group)
      chains.push(chain)
      return { ...text, x: endX, chain }
    },

    /** The items read; `colorName` names a fill number. */
    finish(colorName: (fill: number) => string | null): LineworkTexts {
      return {
        count: ordinals.length,
        ordinal: Int32Array.from(ordinals),
        strings,
        boxes: Float64Array.from(boxes),
        style: Int32Array.from(styles),
        styles: styleList.map((s) => ({
          font: s.font,
          sizeMm: s.sizeMm,
          fill: colorName(s.fill),
        })),
        groups: Int32Array.from(groups),
        chain: Int32Array.from(chains),
      }
    },
  }
}
