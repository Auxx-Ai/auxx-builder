/**
 * A 2D canvas context that writes PDF operators: the board's own painters (`paintConnector`,
 * `paintStrip`) draw into it unchanged, so the vector PDF export matches the canvas look. Device
 * coordinates are PDF points with Y down (as a canvas); the recorder flips them onto the page
 * (`heightPt`).
 *
 * Only what the board's painters use is implemented: paths (move, line, arc, close, rect),
 * fill and stroke with colour, width, dash, join, cap and global alpha, `setTransform`, and text
 * (`fillText`, `strokeText`, `measureText`, `font`, `textAlign`, `textBaseline`, `maxWidth` as
 * horizontal scaling) in the embedded Inter faces. Opacity goes through `ExtGState`s named in
 * the page's resources.
 */
import {
  appendBezierCurve,
  beginText,
  closePath,
  endText,
  fill,
  lineTo,
  moveTo,
  type PDFDocument,
  type PDFFont,
  PDFName,
  type PDFOperator,
  type PDFPage,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setDashPattern,
  setFillingColor,
  setFontAndSize,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingColor,
  setTextMatrix,
  setTextRenderingMode,
  showText,
  stroke,
  LineCapStyle,
  LineJoinStyle,
  TextRenderingMode,
} from 'pdf-lib'
import { type Affine2, applyAffine, IDENTITY_AFFINE } from '../../geometry/affine2'
import { clamp01 } from '../../units/numbers'

/** The faces text is written in; text in a face not given is left out. */
export interface PdfCanvasFonts {
  regular?: PDFFont
  bold?: PDFFont
}

/** A CSS colour as RGB 0–1 and alpha, or null (transparent or unreadable). */
export function cssColor(value: string): { r: number; g: number; b: number; a: number } | null {
  const text = value.trim().toLowerCase()
  if (text === 'transparent' || text === 'none') return null
  if (text === 'white') return { r: 1, g: 1, b: 1, a: 1 }
  if (text === 'black') return { r: 0, g: 0, b: 0, a: 1 }
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text)
  if (hex) {
    const digits =
      hex[1].length === 3
        ? hex[1]
            .split('')
            .map((d) => d + d)
            .join('')
        : hex[1]
    const n = Number.parseInt(digits, 16)
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: 1 }
  }
  const fn = /^rgba?\(([^)]*)\)$/.exec(text)
  if (fn) {
    const parts = fn[1]
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number)
    if (parts.length < 3 || parts.slice(0, 3).some((v) => !Number.isFinite(v))) return null
    const a = parts.length > 3 && Number.isFinite(parts[3]) ? parts[3] : 1
    return {
      r: parts[0] / 255,
      g: parts[1] / 255,
      b: parts[2] / 255,
      a: clamp01(a),
    }
  }
  return null
}

interface State {
  transform: Affine2
  strokeStyle: string
  fillStyle: string
  lineWidth: number
  lineJoin: CanvasLineJoin
  lineCap: CanvasLineCap
  globalAlpha: number
  dash: number[]
  font: string
  textAlign: CanvasTextAlign
  textBaseline: CanvasTextBaseline
}

const initialState = (): State => ({
  transform: IDENTITY_AFFINE,
  strokeStyle: '#000000',
  fillStyle: '#000000',
  lineWidth: 1,
  lineJoin: 'miter',
  lineCap: 'butt',
  globalAlpha: 1,
  dash: [],
  font: '10px sans-serif',
  textAlign: 'start',
  textBaseline: 'alphabetic',
})

type PathCommand =
  | { op: 'm' | 'l'; x: number; y: number }
  | { op: 'c'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: 'h' }

const JOINS: Record<CanvasLineJoin, LineJoinStyle> = {
  miter: LineJoinStyle.Miter,
  round: LineJoinStyle.Round,
  bevel: LineJoinStyle.Bevel,
}
const CAPS: Record<CanvasLineCap, LineCapStyle> = {
  butt: LineCapStyle.Butt,
  round: LineCapStyle.Round,
  square: LineCapStyle.Projecting,
}

/** Records canvas calls as PDF operators for `page` (`take` hands them over). */
export class PdfCanvasRecorder {
  private ops: PDFOperator[] = []
  private state: State = initialState()
  private readonly stack: State[] = []
  private path: PathCommand[] = []
  /** The current point, device px, for arcs that continue a path. */
  private current: { x: number; y: number } | null = null
  private readonly states = new Map<number, PDFName>()
  private readonly fontNames = new Map<PDFFont, PDFName>()

  constructor(
    private readonly doc: PDFDocument,
    private readonly page: PDFPage,
    private readonly heightPt: number,
    private readonly fonts: PdfCanvasFonts = {},
  ) {}

  /** The operators recorded since the last call. */
  take(): PDFOperator[] {
    const ops = this.ops
    this.ops = []
    return ops
  }

  /** The recorder as a canvas context, for painters typed on one. */
  context(): CanvasRenderingContext2D {
    const self = this
    const ctx = {
      save: () => self.stack.push({ ...self.state, dash: [...self.state.dash] }),
      restore: () => {
        const state = self.stack.pop()
        if (state) self.state = state
      },
      setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => {
        self.state.transform = [a, b, c, d, e, f]
      },
      resetTransform: () => {
        self.state.transform = IDENTITY_AFFINE
      },
      beginPath: () => {
        self.path = []
        self.current = null
      },
      moveTo: (x: number, y: number) => self.point('m', x, y),
      lineTo: (x: number, y: number) => self.point(self.current ? 'l' : 'm', x, y),
      closePath: () => self.path.push({ op: 'h' }),
      arc: (x: number, y: number, r: number, start: number, end: number, ccw = false) =>
        self.arc(x, y, r, start, end, ccw),
      rect: (x: number, y: number, w: number, h: number) => self.rect(x, y, w, h),
      fill: () => self.paint('fill'),
      stroke: () => self.paint('stroke'),
      fillRect: (x: number, y: number, w: number, h: number) => {
        self.path = []
        self.rect(x, y, w, h)
        self.paint('fill')
      },
      strokeRect: (x: number, y: number, w: number, h: number) => {
        self.path = []
        self.rect(x, y, w, h)
        self.paint('stroke')
      },
      setLineDash: (dash: number[]) => {
        self.state.dash = [...dash]
      },
      getLineDash: () => [...self.state.dash],
      measureText: (text: string) => ({ width: self.textWidth(text) }),
      fillText: (text: string, x: number, y: number, maxWidth?: number) =>
        self.text('fill', text, x, y, maxWidth),
      strokeText: (text: string, x: number, y: number, maxWidth?: number) =>
        self.text('stroke', text, x, y, maxWidth),
    }
    for (const key of [
      'strokeStyle',
      'fillStyle',
      'lineWidth',
      'lineJoin',
      'lineCap',
      'globalAlpha',
      'font',
      'textAlign',
      'textBaseline',
    ] as const)
      Object.defineProperty(ctx, key, {
        get: () => self.state[key],
        set: (value: never) => {
          self.state[key] = value
        },
      })
    return ctx as unknown as CanvasRenderingContext2D
  }

  private device(x: number, y: number) {
    return applyAffine(this.state.transform, { x, y })
  }

  private point(op: 'm' | 'l', x: number, y: number) {
    const p = this.device(x, y)
    this.path.push({ op, x: p.x, y: p.y })
    this.current = p
  }

  private rect(x: number, y: number, w: number, h: number) {
    this.point('m', x, y)
    this.point('l', x + w, y)
    this.point('l', x + w, y + h)
    this.point('l', x, y + h)
    this.path.push({ op: 'h' })
  }

  /** An arc as cubic Béziers of at most a quarter turn (in local coordinates, then mapped). */
  private arc(cx: number, cy: number, r: number, start: number, end: number, ccw: boolean) {
    const full = Math.PI * 2
    let sweep = end - start
    if (Math.abs(sweep) >= full) sweep = ccw ? -full : full
    else if (!ccw && sweep < 0) sweep += full
    else if (ccw && sweep > 0) sweep -= full
    const at = (angle: number) => ({ x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) })
    const first = at(start)
    this.point(this.current ? 'l' : 'm', first.x, first.y)
    const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9))
    const step = sweep / pieces
    const k = (4 / 3) * Math.tan(step / 4)
    for (let i = 0; i < pieces; i++) {
      const a0 = start + i * step
      const a1 = a0 + step
      const p0 = at(a0)
      const p3 = at(a1)
      const c1 = this.device(p0.x - k * r * Math.sin(a0), p0.y + k * r * Math.cos(a0))
      const c2 = this.device(p3.x + k * r * Math.sin(a1), p3.y - k * r * Math.cos(a1))
      const end = this.device(p3.x, p3.y)
      this.path.push({ op: 'c', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: end.x, y: end.y })
      this.current = end
    }
  }

  private flip = (y: number) => this.heightPt - y

  private pathOperators(): PDFOperator[] {
    return this.path.map((command) => {
      if (command.op === 'm') return moveTo(command.x, this.flip(command.y))
      if (command.op === 'l') return lineTo(command.x, this.flip(command.y))
      if (command.op === 'c')
        return appendBezierCurve(
          command.x1,
          this.flip(command.y1),
          command.x2,
          this.flip(command.y2),
          command.x,
          this.flip(command.y),
        )
      return closePath()
    })
  }

  /** The graphics state of `alpha` (fill and stroke), named once in the page's resources. */
  private alphaState(alpha: number): PDFName {
    const key = Math.round(alpha * 1000) / 1000
    let name = this.states.get(key)
    if (!name) {
      const dict = this.doc.context.obj({ Type: 'ExtGState', CA: key, ca: key })
      name = this.page.node.newExtGState('GS', this.doc.context.register(dict))
      this.states.set(key, name)
    }
    return name
  }

  /** Opens a painting with colour and alpha set; null when nothing would show. */
  private open(kind: 'fill' | 'stroke'): PDFOperator[] | null {
    const color = cssColor(kind === 'fill' ? this.state.fillStyle : this.state.strokeStyle)
    if (!color) return null
    const alpha = color.a * clamp01(this.state.globalAlpha)
    if (alpha <= 0) return null
    const ops: PDFOperator[] = [pushGraphicsState()]
    if (alpha < 1) ops.push(setGraphicsState(this.alphaState(alpha)))
    const pdfColor = rgb(color.r, color.g, color.b)
    ops.push(kind === 'fill' ? setFillingColor(pdfColor) : setStrokingColor(pdfColor))
    if (kind === 'stroke')
      ops.push(
        setLineWidth(this.state.lineWidth),
        setLineJoin(JOINS[this.state.lineJoin] ?? LineJoinStyle.Miter),
        setLineCap(CAPS[this.state.lineCap] ?? LineCapStyle.Butt),
        setDashPattern(this.state.dash, 0),
      )
    return ops
  }

  private paint(kind: 'fill' | 'stroke') {
    if (!this.path.length) return
    const ops = this.open(kind)
    if (!ops) return
    this.ops.push(...ops, ...this.pathOperators(), kind === 'fill' ? fill() : stroke())
    this.ops.push(popGraphicsState())
  }

  // Text -----------------------------------------------------------------------------------

  private face(): { font: PDFFont | undefined; size: number } {
    const font = this.state.font
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 10)
    const bold = /\b(bold|bolder|[6-9]00)\b/.test(font)
    return { font: (bold ? this.fonts.bold : this.fonts.regular) ?? this.fonts.regular, size }
  }

  private textWidth(text: string): number {
    const { font, size } = this.face()
    return font ? font.widthOfTextAtSize(text, size) : text.length * size * 0.55
  }

  private fontName(font: PDFFont): PDFName {
    let name = this.fontNames.get(font)
    if (!name) {
      name = this.page.node.newFontDictionary('F', font.ref)
      this.fontNames.set(font, name)
    }
    return name
  }

  private text(kind: 'fill' | 'stroke', text: string, x: number, y: number, maxWidth?: number) {
    const { font, size } = this.face()
    if (!font || !text) return
    const ops = this.open(kind)
    if (!ops) return
    const natural = font.widthOfTextAtSize(text, size)
    const squeeze = maxWidth !== undefined && natural > maxWidth && maxWidth > 0
    const width = squeeze ? (maxWidth as number) : natural
    const ascent = font.heightAtSize(size, { descender: false })
    const descent = Math.max(0, font.heightAtSize(size) - ascent)
    const align = this.state.textAlign
    const dx = align === 'center' ? -width / 2 : align === 'right' || align === 'end' ? -width : 0
    const baseline = this.state.textBaseline
    const dy =
      baseline === 'middle'
        ? (ascent - descent) / 2
        : baseline === 'bottom' || baseline === 'ideographic'
          ? -descent
          : baseline === 'top' || baseline === 'hanging'
            ? ascent
            : 0
    // Text is written upright in device space at the mapped anchor (the painters only use an
    // identity or uniform transform).
    const at = this.device(x, y)
    const scaleX = squeeze ? width / natural : 1
    this.ops.push(
      ...ops,
      beginText(),
      setFontAndSize(this.fontName(font), size),
      setTextRenderingMode(kind === 'fill' ? TextRenderingMode.Fill : TextRenderingMode.Outline),
      setTextMatrix(scaleX, 0, 0, 1, at.x + dx, this.flip(at.y + dy)),
      showText(font.encodeText(text)),
      endText(),
      popGraphicsState(),
    )
  }
}

/** Device px (PDF points) per CSS px: what the painters' on-screen minimum sizes become (1/96 in). */
export const PDF_CANVAS_PX_PER_CSS_PX = 72 / 96
