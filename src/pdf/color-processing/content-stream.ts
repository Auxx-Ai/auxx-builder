/**
 * The vector path of the color modes: one content stream rewritten so every color operator (`g G rg
 * RG k K cs CS sc scn SC SCN`, device and ICC-based spaces) sets its color mapped through the mode,
 * and a paint whose color maps to No Color does not paint (`n` for a path, render mode 3 for text).
 * With `whiteTransparent` only a white fill that is the background goes: one covering at least
 * `backgroundShare` of the page box (by the area of its flattened path, `./path-area`), or the
 * first paint drawn. Pure: the PDF objects (resources, XObjects) are the caller's (`./vector`)
 * through `ContentEnvironment`.
 *
 * Kept as they are: colors in other spaces (Separation, DeviceN, Indexed, Lab, patterns),
 * shadings, inline images and Type 3 glyphs.
 */
import { type ColorMap, cmykToRgb, grayToRgb, isWhite, type Rgb, rgb01ToRgb } from './colors'
import { coveredArea, type FlatPolygon, flattenCubic } from './path-area'

/** A PDF matrix `[a b c d e f]`. */
export type Matrix = [number, number, number, number, number, number]
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** `m` then `n`: a point mapped by `m`, then by `n`. */
export const multiplyMatrix = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
]

/** A color space the rewrite understands; others are kept as they are. */
export type ColorSpaceKind = 'gray' | 'rgb' | 'cmyk'

/** The current fill or stroke color: its mapped color (null when not known) or No Color. */
export interface PaintColor {
  rgb: Rgb | null
  none: boolean
}

/** The graphics state the rewrite follows, in source terms. */
export interface ContentState {
  ctm: Matrix
  fill: PaintColor
  stroke: PaintColor
  /** The source's current color spaces (null: not one the rewrite understands). */
  fillSpace: ColorSpaceKind | null
  strokeSpace: ColorSpaceKind | null
  /** Text render mode (`Tr`). */
  textMode: number
}

export const initialContentState = (ctm: Matrix = IDENTITY): ContentState => ({
  ctm,
  fill: { rgb: [0, 0, 0], none: false },
  stroke: { rgb: [0, 0, 0], none: false },
  fillSpace: 'gray',
  strokeSpace: 'gray',
  textMode: 0,
})

/** What a content stream's rewrite needs from around it. */
export interface ContentEnvironment {
  map: ColorMap
  /** Whether colors are rewritten at all (false: only paints are dropped). */
  mapsColors: boolean
  whiteTransparent: boolean
  whiteTolerance: number
  /** The page box `[x0 y0 x1 y1]` in default user space, and the share of it a background covers. */
  pageBox: [number, number, number, number]
  backgroundShare: number
  /** Shared by every stream of the page: whether anything was painted yet. */
  shared: { painted: boolean }
  /** A `/ColorSpace` resource's kind; null when absent or not understood. */
  colorSpace(name: string): ColorSpaceKind | null
  /**
   * Called for `Do`: the XObject's kind. A form is processed by the callee with `state` as its
   * starting state (its own `/Matrix` still to apply).
   */
  xObject(name: string, state: Readonly<ContentState>): 'form' | 'image' | 'image-mask' | null
}

// --- Tokens ----------------------------------------------------------------------------------

type Operand =
  | { kind: 'number'; value: number }
  | { kind: 'name'; value: string }
  | { kind: 'other' }

/** One operator with its operands; `start` and `end` are byte offsets of the whole instruction. */
export interface Instruction {
  op: string
  operands: Operand[]
  start: number
  end: number
}

const isSpace = (b: number) => b === 0 || b === 9 || b === 10 || b === 12 || b === 13 || b === 32
const isDelimiter = (b: number) =>
  b === 0x28 ||
  b === 0x29 ||
  b === 0x3c ||
  b === 0x3e ||
  b === 0x5b ||
  b === 0x5d ||
  b === 0x7b ||
  b === 0x7d ||
  b === 0x2f ||
  b === 0x25
const isRegular = (b: number) => !isSpace(b) && !isDelimiter(b)

const latin1 = (bytes: Uint8Array, from: number, to: number) => {
  let text = ''
  for (let i = from; i < to; i++) text += String.fromCharCode(bytes[i])
  return text
}

/** The instructions of a content stream, in order. Never throws: what cannot be read ends it. */
export function parseContent(bytes: Uint8Array): Instruction[] {
  const out: Instruction[] = []
  let operands: Operand[] = []
  let start = -1
  let depth = 0 // inside arrays and dictionaries: operands there are one `other`
  let i = 0
  const n = bytes.length
  const operand = (value: Operand, at: number) => {
    if (start < 0) start = at
    if (depth === 0) operands.push(value)
  }
  while (i < n) {
    const b = bytes[i]
    if (isSpace(b)) {
      i++
      continue
    }
    const at = i
    if (b === 0x25) {
      while (i < n && bytes[i] !== 10 && bytes[i] !== 13) i++
      continue
    }
    if (b === 0x2f) {
      i++
      while (i < n && isRegular(bytes[i])) i++
      operand({ kind: 'name', value: decodeName(latin1(bytes, at + 1, i)) }, at)
      continue
    }
    if (b === 0x28) {
      let nest = 0
      while (i < n) {
        const c = bytes[i++]
        if (c === 0x5c) i++
        else if (c === 0x28) nest++
        else if (c === 0x29 && --nest === 0) break
      }
      operand({ kind: 'other' }, at)
      continue
    }
    if (b === 0x3c && bytes[i + 1] === 0x3c) {
      if (start < 0) start = at
      if (depth === 0) operands.push({ kind: 'other' })
      depth++
      i += 2
      continue
    }
    if (b === 0x3e && bytes[i + 1] === 0x3e) {
      depth = Math.max(0, depth - 1)
      i += 2
      continue
    }
    if (b === 0x3c) {
      while (i < n && bytes[i] !== 0x3e) i++
      i++
      operand({ kind: 'other' }, at)
      continue
    }
    if (b === 0x5b) {
      if (start < 0) start = at
      if (depth === 0) operands.push({ kind: 'other' })
      depth++
      i++
      continue
    }
    if (b === 0x5d) {
      depth = Math.max(0, depth - 1)
      i++
      continue
    }
    if (!isRegular(b)) {
      i++
      continue
    }
    while (i < n && isRegular(bytes[i])) i++
    const word = latin1(bytes, at, i)
    const number = /^[+-]?(\d+\.?\d*|\.\d+)$/.test(word) ? Number(word) : Number.NaN
    if (!Number.isNaN(number)) {
      operand({ kind: 'number', value: number }, at)
      continue
    }
    if (word === 'true' || word === 'false' || word === 'null' || depth > 0) {
      operand({ kind: 'other' }, at)
      continue
    }
    if (word === 'BI') {
      // An inline image: its dictionary, `ID`, binary data, then `EI` between white space.
      const end = inlineImageEnd(bytes, i)
      out.push({ op: 'BI', operands: [], start: start < 0 ? at : start, end })
      i = end
    } else {
      out.push({ op: word, operands, start: start < 0 ? at : start, end: i })
    }
    operands = []
    start = -1
  }
  return out
}

const decodeName = (raw: string) =>
  raw.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  )

function inlineImageEnd(bytes: Uint8Array, from: number): number {
  const n = bytes.length
  let i = from
  // `ID` as a word, then one white-space byte.
  for (; i + 1 < n; i++) {
    if (
      bytes[i] === 0x49 &&
      bytes[i + 1] === 0x44 &&
      isSpace(bytes[i - 1]) &&
      (i + 2 >= n || isSpace(bytes[i + 2]))
    ) {
      i += 3
      break
    }
  }
  for (; i + 1 < n; i++) {
    if (
      bytes[i] === 0x45 &&
      bytes[i + 1] === 0x49 &&
      isSpace(bytes[i - 1]) &&
      (i + 2 >= n || isSpace(bytes[i + 2]))
    ) {
      return i + 2
    }
  }
  return n
}

// --- Rewrite ---------------------------------------------------------------------------------

const DEVICE_SPACES: Readonly<Record<string, ColorSpaceKind>> = {
  DeviceGray: 'gray',
  G: 'gray',
  DeviceRGB: 'rgb',
  RGB: 'rgb',
  DeviceCMYK: 'cmyk',
  CMYK: 'cmyk',
}
const COMPONENTS: Readonly<Record<ColorSpaceKind, number>> = { gray: 1, rgb: 3, cmyk: 4 }

const sourceColor = (space: ColorSpaceKind, v: readonly number[]): Rgb =>
  space === 'gray'
    ? grayToRgb(v[0])
    : space === 'rgb'
      ? rgb01ToRgb(v[0], v[1], v[2])
      : cmykToRgb(v[0], v[1], v[2], v[3])

/** The initial color of a space (ISO 32000-1 §8.6.8): black for the ones understood here. */
const INITIAL: Readonly<Record<ColorSpaceKind, number[]>> = {
  gray: [0],
  rgb: [0, 0, 0],
  cmyk: [0, 0, 0, 1],
}

const formatNumber = (v: number) => {
  const text = (Math.round(v * 10000) / 10000).toString()
  return text === '-0' ? '0' : text
}
const rgbOperator = ([r, g, b]: Rgb, stroke: boolean) =>
  `${formatNumber(r / 255)} ${formatNumber(g / 255)} ${formatNumber(b / 255)} ${stroke ? 'RG' : 'rg'}`

const copyState = (s: ContentState): ContentState => ({
  ...s,
  ctm: [...s.ctm] as Matrix,
  fill: { ...s.fill },
  stroke: { ...s.stroke },
})

const FILLS = new Set(['f', 'F', 'f*'])
const STROKES = new Set(['S', 's'])
const BOTH = new Set(['B', 'B*', 'b', 'b*'])
const TEXT_SHOWS = new Set(['Tj', 'TJ', "'", '"'])
const PATH_OPS = new Set(['m', 'l', 'c', 'v', 'y', 're', 'h'])

/**
 * The stream rewritten through `env`, starting from `initial`; null when nothing changes. Calls
 * `env.xObject` for each `Do` in order, so nested forms are processed in drawing order.
 */
export function rewriteContent(
  bytes: Uint8Array,
  env: ContentEnvironment,
  initial: ContentState = initialContentState(),
): Uint8Array | null {
  const instructions = parseContent(bytes)
  const replacements: { start: number; end: number; text: string }[] = []
  const replace = (ins: Instruction, text: string) =>
    replacements.push({ start: ins.start, end: ins.end, text })
  const stack: ContentState[] = []
  let state = copyState(initial)
  // The current path's subpaths flattened in default user space; the current and the subpath's
  // start point in the path's own space (for `v`, `y` and `h`).
  let subpaths: FlatPolygon[] = []
  let subpath: FlatPolygon | null = null
  let cx = 0
  let cy = 0
  let sx = 0
  let sy = 0
  const out: Rgb = [0, 0, 0]

  const toPage = (x: number, y: number): [number, number] => {
    const m = state.ctm
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
  }
  const moveTo = (x: number, y: number) => {
    subpath = [...toPage(x, y)]
    subpaths.push(subpath)
    cx = sx = x
    cy = sy = y
  }
  /** The current subpath, a new one at the current point when it was closed. */
  const open = (): FlatPolygon => {
    if (!subpath) moveTo(cx, cy)
    return subpath!
  }
  const lineTo = (x: number, y: number) => {
    open().push(...toPage(x, y))
    cx = x
    cy = y
  }
  const curveTo = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
    const points = open()
    const [px0, py0] = toPage(cx, cy)
    const [px1, py1] = toPage(x1, y1)
    const [px2, py2] = toPage(x2, y2)
    const [px3, py3] = toPage(x3, y3)
    flattenCubic(points, px0, py0, px1, py1, px2, py2, px3, py3)
    cx = x3
    cy = y3
  }
  const resetPath = () => {
    subpaths = []
    subpath = null
  }
  const pageArea = () => {
    const [x0, y0, x1, y1] = env.pageBox
    return Math.abs((x1 - x0) * (y1 - y0))
  }
  const coversBackground = (): boolean => {
    const area = pageArea()
    if (!subpaths.length || area <= 0) return false
    return coveredArea(subpaths, env.pageBox) / area >= env.backgroundShare - 1e-9
  }

  /** Sets the fill or stroke color from a source color (null: not understood, kept as is). */
  const setColor = (ins: Instruction, stroke: boolean, source: Rgb | null) => {
    const key = stroke ? 'stroke' : 'fill'
    if (!source) {
      state[key] = { rgb: null, none: false }
      return
    }
    if (!env.map(source[0], source[1], source[2], out)) {
      state[key] = { rgb: null, none: true }
      // Any valid color: nothing is painted with it.
      if (env.mapsColors) replace(ins, rgbOperator([0, 0, 0], stroke))
      return
    }
    state[key] = { rgb: [out[0], out[1], out[2]], none: false }
    if (env.mapsColors) replace(ins, rgbOperator(state[key].rgb!, stroke))
  }

  const numbers = (ins: Instruction): number[] | null => {
    const values: number[] = []
    for (const o of ins.operands) {
      if (o.kind !== 'number') return null
      values.push(o.value)
    }
    return values
  }

  const paintDecision = () => {
    const first = !env.shared.painted
    env.shared.painted = true
    const fillWhite =
      env.whiteTransparent &&
      state.fill.rgb !== null &&
      isWhite(state.fill.rgb[0], state.fill.rgb[1], state.fill.rgb[2], env.whiteTolerance)
    const dropFill = state.fill.none || (fillWhite && (first || coversBackground()))
    return { dropFill, dropStroke: state.stroke.none }
  }

  for (const ins of instructions) {
    const { op } = ins
    switch (op) {
      case 'q':
        stack.push(copyState(state))
        break
      case 'Q':
        state = stack.pop() ?? state
        break
      case 'cm': {
        const v = numbers(ins)
        if (v && v.length === 6) state.ctm = multiplyMatrix(v as Matrix, state.ctm)
        break
      }
      case 'g':
      case 'G':
      case 'rg':
      case 'RG':
      case 'k':
      case 'K': {
        const stroke = op === 'G' || op === 'RG' || op === 'K'
        const space: ColorSpaceKind =
          op.toLowerCase() === 'g' ? 'gray' : op.toLowerCase() === 'rg' ? 'rgb' : 'cmyk'
        const v = numbers(ins)
        if (stroke) state.strokeSpace = space
        else state.fillSpace = space
        setColor(ins, stroke, v && v.length === COMPONENTS[space] ? sourceColor(space, v) : null)
        break
      }
      case 'cs':
      case 'CS': {
        const stroke = op === 'CS'
        const name = ins.operands[0]?.kind === 'name' ? ins.operands[0].value : ''
        const space = DEVICE_SPACES[name] ?? env.colorSpace(name)
        if (stroke) state.strokeSpace = space
        else state.fillSpace = space
        // An unknown space stays as the source sets it; a known one becomes its mapped black.
        setColor(ins, stroke, space ? sourceColor(space, INITIAL[space]) : null)
        break
      }
      case 'sc':
      case 'scn':
      case 'SC':
      case 'SCN': {
        const stroke = op === 'SC' || op === 'SCN'
        const space = stroke ? state.strokeSpace : state.fillSpace
        const v = numbers(ins)
        if (!space || !v || v.length !== COMPONENTS[space]) {
          const key = stroke ? 'stroke' : 'fill'
          state[key] = { rgb: null, none: false }
          break
        }
        setColor(ins, stroke, sourceColor(space, v))
        break
      }
      case 'Tr': {
        const v = numbers(ins)
        if (v && v.length === 1) state.textMode = v[0]
        break
      }
      case 'n':
        resetPath()
        break
      case 'Do': {
        const name = ins.operands[0]?.kind === 'name' ? ins.operands[0].value : null
        if (!name) break
        const kind = env.xObject(name, state)
        if (kind === 'image' || kind === 'image-mask') {
          env.shared.painted = true
          if (kind === 'image-mask' && state.fill.none) replace(ins, '')
        }
        break
      }
      case 'sh':
      case 'BI':
        env.shared.painted = true
        break
      default:
        if (PATH_OPS.has(op)) {
          const v = numbers(ins) ?? []
          if (op === 'm' && v.length === 2) moveTo(v[0], v[1])
          else if (op === 'l' && v.length === 2) lineTo(v[0], v[1])
          else if (op === 'c' && v.length === 6) curveTo(v[0], v[1], v[2], v[3], v[4], v[5])
          else if (op === 'v' && v.length === 4) curveTo(cx, cy, v[0], v[1], v[2], v[3])
          else if (op === 'y' && v.length === 4) curveTo(v[0], v[1], v[2], v[3], v[2], v[3])
          else if (op === 're' && v.length === 4) {
            const [x, y, w, h] = v
            moveTo(x, y)
            lineTo(x + w, y)
            lineTo(x + w, y + h)
            lineTo(x, y + h)
            subpath = null
            cx = x
            cy = y
          } else if (op === 'h') {
            subpath = null
            cx = sx
            cy = sy
          }
        } else if (FILLS.has(op)) {
          if (paintDecision().dropFill) replace(ins, 'n')
          resetPath()
        } else if (STROKES.has(op)) {
          if (paintDecision().dropStroke) replace(ins, 'n')
          resetPath()
        } else if (BOTH.has(op)) {
          const { dropFill, dropStroke } = paintDecision()
          const closes = op === 'b' || op === 'b*'
          const evenOdd = op.endsWith('*')
          if (dropFill && dropStroke) replace(ins, 'n')
          else if (dropFill) replace(ins, closes ? 's' : 'S')
          else if (dropStroke) replace(ins, `${closes ? 'h ' : ''}${evenOdd ? 'f*' : 'f'}`)
          resetPath()
        } else if (TEXT_SHOWS.has(op)) {
          env.shared.painted = true
          const mode = state.textMode
          const fills = mode === 0 || mode === 2 || mode === 4 || mode === 6
          const strokes = mode === 1 || mode === 2 || mode === 5 || mode === 6
          const fill = fills && !state.fill.none
          const strokeOn = strokes && !state.stroke.none
          const clip = mode >= 4
          const next = clip
            ? fill && strokeOn
              ? 6
              : fill
                ? 4
                : strokeOn
                  ? 5
                  : 7
            : fill && strokeOn
              ? 2
              : fill
                ? 0
                : strokeOn
                  ? 1
                  : 3
          if (next !== mode) {
            const source = latin1(bytes, ins.start, ins.end)
            replace(ins, `${next} Tr ${source} ${formatNumber(mode)} Tr`)
          }
        }
    }
  }
  if (!replacements.length) return null
  return splice(bytes, replacements)
}

function splice(bytes: Uint8Array, replacements: { start: number; end: number; text: string }[]) {
  const parts: Uint8Array[] = []
  let at = 0
  for (const r of replacements) {
    parts.push(bytes.subarray(at, r.start))
    // Spaces around keep the replacement apart from its neighbours.
    parts.push(latin1Bytes(` ${r.text} `))
    at = r.end
  }
  parts.push(bytes.subarray(at))
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

const latin1Bytes = (text: string) => {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff
  return out
}
