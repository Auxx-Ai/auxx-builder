/**
 * One PDFium page as the drawing readers take a page:
 *
 * - **Linework:** PDFium's page objects written out as the pdf.js operator list `readLinework`
 *   walks (`LineworkPageSource`), so the walk itself (transforms, clip boxes, curve flattening at
 *   `PDF_CONTENT_SNAP.curveFlatnessMm`, arc fitting, joined lines, hatching, solid fills, the cap)
 *   is the same code for both engines. Per path object: its clip (the clip paths PDFium keeps on
 *   the object, in its container's space, written as `clip` + `constructPath` and shared by the
 *   objects after it until it changes), its matrix (`transform` in a `save`/`restore`), its line
 *   width, dash and colors (PDFium's RGB, `#rrggbb`), its paint (`FPDFPath_GetDrawMode`) and its
 *   segments. Form XObjects recurse inside `paintFormXObjectBegin`/`End` with the form's matrix;
 *   their `/BBox` is in the clip PDFium keeps on the form's objects. Optional content is the `OC`
 *   marks of each object, named by the group's `/Name` (PDFium gives no object reference); an
 *   `/OCMD` is read as no condition. Images and shadings are counted.
 * - **Text:** the text page's characters folded into pdf.js-like text items (one per run of
 *   characters of one text object, PDFium's generated spaces as space items and its generated line
 *   breaks as `hasEOL`), read by the same `textRunsFromItems`.
 *
 * What PDFium cannot give and pdf.js does is listed in the plan's "Gaps": annotation appearances,
 * pattern colors told from plain ones, `/OCMD` expressions and the group ids pdf.js uses.
 */
import { LINEWORK_OPS as OP } from '../linework'
import type { PdfTextItemLike, PdfTextStylesLike } from '../text'
import type { PdfiumModule } from './pdfium-module'

/** pdf.js path commands (`DrawOPS`), as `readLinework` reads a `constructPath` buffer. */
const DRAW_MOVE = 0
const DRAW_LINE = 1
const DRAW_CURVE = 2
const DRAW_CLOSE = 4

/** `FPDFPageObj_GetType`. */
const OBJ_TEXT = 1
const OBJ_PATH = 2
const OBJ_IMAGE = 3
const OBJ_SHADING = 4
const OBJ_FORM = 5

/** `FPDFPathSegment_GetType`. */
const SEG_LINE = 0
const SEG_BEZIER = 1
const SEG_MOVE = 2

/** `FPDF_OBJECT_STRING`, `FPDF_OBJECT_NAME` (`FPDFPageObjMark_GetParamValueType`). */
const VALUE_STRING = 3
const VALUE_NAME = 4

/** An operator list as `LineworkPageSource.getOperatorList` resolves it. */
export interface PdfiumOperatorList {
  fnArray: number[]
  argsArray: unknown[]
  /** Path, form, text, image and shading objects read; clip scopes written. */
  counts: {
    paths: number
    forms: number
    texts: number
    images: number
    shadings: number
    clips: number
  }
}

/** The page's box as pdf.js names it (`view`: crop box within the media box, user space). */
export function pdfiumPageView(M: PdfiumModule, page: number): number[] {
  const s = M.scratch
  if (!M.X.FPDF_GetPageBoundingBox(page, s)) return [0, 0, 612, 792]
  const h = M.heapF32()
  const i = s >> 2
  // FS_RECTF: left, top, right, bottom.
  const left = h[i]
  const top = h[i + 1]
  const right = h[i + 2]
  const bottom = h[i + 3]
  return [
    Math.min(left, right),
    Math.min(top, bottom),
    Math.max(left, right),
    Math.max(top, bottom),
  ]
}

/** A UTF-16LE string PDFium wrote at `ptr`, `bytes` long with its terminator. */
function utf16(M: PdfiumModule, ptr: number, bytes: number): string {
  if (bytes <= 2) return ''
  const heap = M.heapU8()
  let out = ''
  for (let i = 0; i + 1 < bytes - 2; i += 2)
    out += String.fromCharCode(heap[ptr + i] | (heap[ptr + i + 1] << 8))
  return out
}

/** Optional content of one object: the `OC` marks' groups by name, outermost first. */
function optionalContentOf(M: PdfiumModule, obj: number): unknown[] | null {
  const { X } = M
  const count = X.FPDFPageObj_CountMarks(obj)
  if (count <= 0) return null
  const s = M.scratch
  const text = s + 64
  let out: unknown[] | null = null
  for (let k = 0; k < count; k++) {
    const mark = X.FPDFPageObj_GetMark(obj, k)
    if (!mark || !X.FPDFPageObjMark_GetName(mark, text, 256, s)) continue
    if (utf16(M, text, M.heapU32()[s >> 2]) !== 'OC') continue
    let type = 'OCG'
    let name: string | null = null
    let policy: string | null = null
    const params = X.FPDFPageObjMark_CountParams(mark)
    for (let p = 0; p < params; p++) {
      if (!X.FPDFPageObjMark_GetParamKey(mark, p, text, 256, s)) continue
      const key = utf16(M, text, M.heapU32()[s >> 2])
      if (key !== 'Type' && key !== 'Name' && key !== 'P') continue
      const keyPtr = keyPointer(M, key)
      const valueType = X.FPDFPageObjMark_GetParamValueType(mark, keyPtr)
      if (valueType !== VALUE_STRING && valueType !== VALUE_NAME) continue
      if (!X.FPDFPageObjMark_GetParamStringValue(mark, keyPtr, text, 512, s)) continue
      const value = utf16(M, text, M.heapU32()[s >> 2])
      if (key === 'Type') type = value
      else if (key === 'Name') name = value
      else policy = value
    }
    out ??= []
    // An /OCMD names its groups by reference, which PDFium does not give: read as no condition.
    if (type === 'OCMD') out.push({ type: 'OCMD', ids: [], policy })
    else out.push({ type: 'OCG', id: name ?? 'Unnamed layer' })
  }
  return out
}

/** The NUL-terminated byte string `key` in WASM memory, kept for the module's life. */
const keyPointers = new WeakMap<PdfiumModule, Map<string, number>>()
function keyPointer(M: PdfiumModule, key: string): number {
  let map = keyPointers.get(M)
  if (!map) {
    map = new Map()
    keyPointers.set(M, map)
  }
  let ptr = map.get(key)
  if (ptr === undefined) {
    const bytes = new TextEncoder().encode(`${key}\0`)
    ptr = M.X.malloc(bytes.length)
    M.heapU8().set(bytes, ptr)
    map.set(key, ptr)
  }
  return ptr
}

/** The object's matrix `[a, b, c, d, e, f]`. */
function matrixOf(M: PdfiumModule, obj: number): number[] {
  const s = M.scratch
  if (!M.X.FPDFPageObj_GetMatrix(obj, s)) return [1, 0, 0, 1, 0, 0]
  const h = M.heapF32()
  const i = s >> 2
  return [h[i], h[i + 1], h[i + 2], h[i + 3], h[i + 4], h[i + 5]]
}

/** A path object's segments as a pdf.js path buffer. */
function pathBuffer(M: PdfiumModule, obj: number): number[] {
  const { X } = M
  const s = M.scratch
  const n = X.FPDFPath_CountSegments(obj)
  const out: number[] = []
  let bezier = 0
  for (let k = 0; k < n; k++) {
    const seg = X.FPDFPath_GetPathSegment(obj, k)
    if (!seg) continue
    const type = X.FPDFPathSegment_GetType(seg)
    X.FPDFPathSegment_GetPoint(seg, s, s + 4)
    const h = M.heapF32()
    const x = h[s >> 2]
    const y = h[(s >> 2) + 1]
    if (type === SEG_MOVE) {
      bezier = 0
      out.push(DRAW_MOVE, x, y)
    } else if (type === SEG_LINE) {
      bezier = 0
      out.push(DRAW_LINE, x, y)
    } else if (type === SEG_BEZIER) {
      // PDFium lists a Bézier as three points: two control points, then the end.
      if (bezier === 0) out.push(DRAW_CURVE)
      out.push(x, y)
      bezier = (bezier + 1) % 3
    }
    if (bezier === 0 && X.FPDFPathSegment_GetClose(seg)) out.push(DRAW_CLOSE)
  }
  return out
}

/** The object's clip paths as pdf.js path buffers (container space), or null without a clip. */
function clipBuffers(M: PdfiumModule, obj: number): number[][] | null {
  const { X } = M
  const clip = X.FPDFPageObj_GetClipPath(obj)
  if (!clip) return null
  const paths = X.FPDFClipPath_CountPaths(clip)
  if (paths <= 0) return null
  const s = M.scratch
  const out: number[][] = []
  for (let p = 0; p < paths; p++) {
    const n = X.FPDFClipPath_CountPathSegments(clip, p)
    const buffer: number[] = []
    let bezier = 0
    for (let k = 0; k < n; k++) {
      const seg = X.FPDFClipPath_GetPathSegment(clip, p, k)
      if (!seg) continue
      const type = X.FPDFPathSegment_GetType(seg)
      X.FPDFPathSegment_GetPoint(seg, s, s + 4)
      const h = M.heapF32()
      const x = h[s >> 2]
      const y = h[(s >> 2) + 1]
      if (type === SEG_MOVE) {
        bezier = 0
        buffer.push(DRAW_MOVE, x, y)
      } else if (type === SEG_LINE) {
        bezier = 0
        buffer.push(DRAW_LINE, x, y)
      } else if (type === SEG_BEZIER) {
        if (bezier === 0) buffer.push(DRAW_CURVE)
        buffer.push(x, y)
        bezier = (bezier + 1) % 3
      }
      if (bezier === 0 && X.FPDFPathSegment_GetClose(seg)) buffer.push(DRAW_CLOSE)
    }
    if (buffer.length > 0) out.push(buffer)
  }
  return out.length > 0 ? out : null
}

function sameClip(a: number[][] | null, b: number[][] | null): boolean {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let p = 0; p < a.length; p++) {
    const x = a[p]
    const y = b[p]
    if (x.length !== y.length) return false
    for (let k = 0; k < x.length; k++) if (x[k] !== y[k]) return false
  }
  return true
}

const hex = (r: number, g: number, b: number) =>
  `#${((1 << 24) | ((r & 255) << 16) | ((g & 255) << 8) | (b & 255)).toString(16).slice(1)}`

/** A stroke or fill color as `readLinework` interns it: `#rrggbb`, `none` when transparent. */
function colorOf(M: PdfiumModule, obj: number, stroke: boolean): string | null {
  const s = M.scratch
  const ok = stroke
    ? M.X.FPDFPageObj_GetStrokeColor(obj, s, s + 4, s + 8, s + 12)
    : M.X.FPDFPageObj_GetFillColor(obj, s, s + 4, s + 8, s + 12)
  if (!ok) return null
  const h = M.heapU32()
  const i = s >> 2
  if (h[i + 3] === 0) return 'none'
  return hex(h[i], h[i + 1], h[i + 2])
}

/** The graphic state the operator list has set, to write only what changes. */
interface WrittenStyle {
  width: number
  dash: string
  stroke: string
  fill: string
}

/** The page's drawing as a pdf.js operator list (see the module comment). */
export function pdfiumOperatorList(M: PdfiumModule, page: number): PdfiumOperatorList {
  const { X } = M
  const s = M.scratch
  const fnArray: number[] = []
  const argsArray: unknown[] = []
  const op = (fn: number, args: unknown) => {
    fnArray.push(fn)
    argsArray.push(args)
  }
  const counts = { paths: 0, forms: 0, texts: 0, images: 0, shadings: 0, clips: 0 }
  /** The optional content conditions written (open marked content), outermost first. */
  const written: string[] = []
  const writeMarks = (wanted: readonly unknown[]) => {
    const keysWanted = wanted.map((c) => JSON.stringify(c))
    let common = 0
    while (
      common < written.length &&
      common < keysWanted.length &&
      written[common] === keysWanted[common]
    )
      common++
    while (written.length > common) {
      written.pop()
      op(OP.endMarkedContent, null)
    }
    for (let k = common; k < keysWanted.length; k++) {
      written.push(keysWanted[k])
      op(OP.beginMarkedContentProps, ['OC', wanted[k]])
    }
  }

  /** Walks objects with the style in force where they start (a form starts with its caller's). */
  const walk = (
    count: number,
    get: (i: number) => number,
    outer: readonly unknown[],
    inherited: WrittenStyle,
  ) => {
    let style = inherited
    let clip: number[][] | null = null
    let clipStyle: WrittenStyle | null = null
    const setClip = (next: number[][] | null) => {
      if (sameClip(clip, next)) return
      if (clip) {
        op(OP.restore, null)
        style = clipStyle ?? style
      }
      clip = next
      if (next) {
        counts.clips++
        op(OP.save, null)
        clipStyle = style
        for (const buffer of next) {
          op(OP.clip, null)
          op(OP.constructPath, [OP.endPath, [buffer], null])
        }
      }
    }
    for (let k = 0; k < count; k++) {
      const obj = get(k)
      if (!obj) continue
      const type = X.FPDFPageObj_GetType(obj)
      if (type === OBJ_TEXT) {
        counts.texts++
        continue
      }
      if (type !== OBJ_PATH && type !== OBJ_FORM && type !== OBJ_IMAGE && type !== OBJ_SHADING)
        continue
      const marks = optionalContentOf(M, obj)
      writeMarks(marks ? [...outer, ...marks] : outer)
      if (type === OBJ_IMAGE) {
        counts.images++
        op(OP.paintImageXObject, null)
        continue
      }
      if (type === OBJ_SHADING) {
        counts.shadings++
        op(OP.shadingFill, null)
        continue
      }
      setClip(clipBuffers(M, obj))
      if (type === OBJ_FORM) {
        counts.forms++
        op(OP.paintFormXObjectBegin, [matrixOf(M, obj), null])
        walk(
          X.FPDFFormObj_CountObjects(obj),
          (i) => X.FPDFFormObj_GetObject(obj, i),
          marks ? [...outer, ...marks] : outer,
          style,
        )
        op(OP.paintFormXObjectEnd, null)
        continue
      }
      // A path: its paint, then its style where it changed, then the path in its matrix.
      if (!X.FPDFPath_GetDrawMode(obj, s, s + 4)) continue
      const h32 = M.heapU32()
      const fillMode = h32[s >> 2]
      const stroked = h32[(s >> 2) + 1] !== 0
      const filled = fillMode !== 0
      if (!stroked && !filled) continue
      counts.paths++
      const paint = stroked && filled ? OP.fillStroke : stroked ? OP.stroke : OP.fill
      if (stroked) {
        if (X.FPDFPageObj_GetStrokeWidth(obj, s)) {
          const width = M.heapF32()[s >> 2]
          if (width !== style.width) {
            op(OP.setLineWidth, [width])
            style = { ...style, width }
          }
        }
        const dashCount = X.FPDFPageObj_GetDashCount(obj)
        let dash: number[] = []
        if (dashCount > 0 && X.FPDFPageObj_GetDashArray(obj, s, Math.min(dashCount, 64))) {
          const h = M.heapF32()
          dash = Array.from(h.subarray(s >> 2, (s >> 2) + Math.min(dashCount, 64)))
        }
        const dashKey = dash.join(',')
        if (dashKey !== style.dash) {
          op(OP.setDash, [dash, 0])
          style = { ...style, dash: dashKey }
        }
        const color = colorOf(M, obj, true)
        if (color && color !== style.stroke) {
          op(color === 'none' ? OP.setStrokeTransparent : OP.setStrokeRGBColor, [color])
          style = { ...style, stroke: color }
        }
      }
      if (filled) {
        const color = colorOf(M, obj, false)
        if (color && color !== style.fill) {
          op(color === 'none' ? OP.setFillTransparent : OP.setFillRGBColor, [color])
          style = { ...style, fill: color }
        }
      }
      const buffer = pathBuffer(M, obj)
      if (buffer.length === 0) continue
      op(OP.save, null)
      op(OP.transform, matrixOf(M, obj))
      op(OP.constructPath, [paint, [buffer], null])
      op(OP.restore, null)
    }
    setClip(null)
  }
  walk(X.FPDFPage_CountObjects(page), (i) => X.FPDFPage_GetObject(page, i), [], {
    width: 1,
    dash: '',
    stroke: '#000000',
    fill: '#000000',
  })
  writeMarks([])
  return { fnArray, argsArray, counts }
}

/** `FPDFText_GetFontInfo` flags (PDF font descriptor flags). */
const FONT_FIXED_PITCH = 1
const FONT_SERIF = 2

/**
 * pdf.js's spacing between glyphs, as fractions of the font size (`compareWithLastPosition` in
 * its text content): closer than `TRACK` continues the item, up to `SPACE_MAX` continues it after
 * a space, farther (or further back than `NEGATIVE`, or off the baseline by `SHIFT`) starts a new
 * item.
 */
const TEXT_TRACK = 0.102
const TEXT_SPACE_MAX = 0.6
const TEXT_NEGATIVE = -0.2
const TEXT_SHIFT = 0.25

interface TextItemDraft {
  font: number
  size: number
  str: string
  transform: number[]
  ux: number
  uy: number
  ox: number
  oy: number
  /** The farthest the item reaches along its baseline from its origin, user units. */
  far: number
  /** The font height in user units (the gaps are measured in it). */
  height: number
  fontName: string
}

/**
 * The text of a PDFium text page as pdf.js-like text items and their styles (module comment):
 * characters of consecutive text objects in one font and size on one baseline are one item, with
 * a space where pdf.js would put one, as pdf.js folds its show-text operators.
 */
export function pdfiumTextItems(
  M: PdfiumModule,
  textPage: number,
  page?: number,
): { items: PdfTextItemLike[]; styles: PdfTextStylesLike } {
  const { X } = M
  const s = M.scratch
  const n = X.FPDFText_CountChars(textPage)
  const items: PdfTextItemLike[] = []
  const styles: Record<string, { fontFamily: string }> = {
    'pdfium-sans': { fontFamily: 'sans-serif' },
    'pdfium-serif': { fontFamily: 'serif' },
    'pdfium-mono': { fontFamily: 'monospace' },
  }
  let current: TextItemDraft | null = null
  let lastObj = 0
  /** The text object whose font, size and scale along the baseline `glyphAdvance` holds. */
  let advanceObj = 0
  let advanceFont = 0
  let advanceSize = 1
  let advanceScale = 1
  /** A glyph's advance along the baseline in user units (0 when PDFium has no width for it). */
  const glyphAdvance = (obj: number, unicode: number): number => {
    if (obj !== advanceObj) {
      advanceObj = obj
      advanceFont = X.FPDFTextObj_GetFont(obj)
      advanceSize = X.FPDFTextObj_GetFontSize(obj, s) ? M.heapF32()[s >> 2] || 1 : 1
      const m = matrixOf(M, obj)
      advanceScale = Math.hypot(m[0], m[1]) || 1
    }
    if (!advanceFont || !X.FPDFFont_GetGlyphWidth(advanceFont, unicode, advanceSize, s)) return 0
    return M.heapF32()[s >> 2] * advanceScale
  }
  /** The text object whose turned quad was last read into `far`. */
  let quadObj = 0
  /** A space since the last character, in the file or put by PDFium. */
  let generatedSpace = false
  /** PDFium put a line break since the last character (it breaks turned text at every glyph). */
  let lineBreak = false
  const flush = (eol: boolean) => {
    if (!current) {
      const last = items.at(-1)
      if (last && eol) last.hasEOL = true
      return
    }
    items.push({
      str: current.str,
      transform: current.transform,
      width: Math.max(0, current.far),
      hasEOL: eol,
      fontName: current.fontName,
    })
    current = null
  }
  const space = () => {
    const previous = items.at(-1)
    if (previous && !previous.hasEOL)
      items.push({ str: ' ', transform: previous.transform, width: 0, hasEOL: false })
  }
  const ordered = contentOrderChars(M, textPage, n, page)
  for (const { i, u, obj, space: spaceBefore, lineBreak: breakBefore } of ordered.chars) {
    generatedSpace = spaceBefore
    lineBreak = breakBefore
    X.FPDFText_GetCharOrigin(textPage, i, s, s + 8)
    const h64 = M.heapF64()
    const ox = h64[s >> 3]
    const oy = h64[(s >> 3) + 1]
    if (current && obj === lastObj && Math.abs(current.ux * current.uy) >= 1e-3) {
      // Turned text within one text object: no glyph advances to judge gaps by (the boxes are
      // grown to the axes), so the object stays one item, with PDFium's spaces.
      if (generatedSpace) current.str += ' '
    } else if (current) {
      // Every character after the first: continue the item when pdf.js would.
      const c: TextItemDraft = current
      let sameStyle = true
      if (obj !== lastObj) {
        const font = obj ? X.FPDFTextObj_GetFont(obj) : 0
        let size = c.size
        if (obj && X.FPDFTextObj_GetFontSize(obj, s)) size = M.heapF32()[s >> 2] || 1
        const m: number[] = obj ? matrixOf(M, obj) : [1, 0, 0, 1, 0, 0]
        const along = Math.hypot(m[0], m[1]) || 1
        sameStyle =
          font === c.font &&
          Math.abs(size - c.size) <= 1e-3 * c.size &&
          Math.abs(m[0] / along - c.ux) < 1e-3 &&
          Math.abs(m[1] / along - c.uy) < 1e-3
      }
      const dx = ox - c.ox
      const dy = oy - c.oy
      const gap = dx * c.ux + dy * c.uy - c.far
      const shift = Math.abs(-dx * c.uy + dy * c.ux)
      const newLine = shift > TEXT_SHIFT * c.height
      if (!sameStyle || newLine || gap < TEXT_NEGATIVE * c.height) flush(newLine || lineBreak)
      else if (gap > TEXT_SPACE_MAX * c.height) {
        flush(false)
        space()
      } else if (gap > TEXT_TRACK * c.height) c.str += ' '
    } else if (lineBreak) flush(true)
    lineBreak = false
    generatedSpace = false
    lastObj = obj
    if (!current) {
      const m: number[] = obj ? matrixOf(M, obj) : [1, 0, 0, 1, 0, 0]
      let size = 1
      if (obj && X.FPDFTextObj_GetFontSize(obj, s)) size = M.heapF32()[s >> 2] || 1
      const along = Math.hypot(m[0], m[1]) || 1
      const across = Math.hypot(m[2], m[3]) || along
      let fontName = 'pdfium-sans'
      X.FPDFText_GetFontInfo(textPage, i, 0, 0, s)
      const flags = M.heapU32()[s >> 2]
      if (flags & FONT_FIXED_PITCH) fontName = 'pdfium-mono'
      else if (flags & FONT_SERIF) fontName = 'pdfium-serif'
      current = {
        font: obj ? X.FPDFTextObj_GetFont(obj) : 0,
        size,
        str: '',
        transform: [m[0] * size, m[1] * size, m[2] * size, m[3] * size, ox, oy],
        ux: m[0] / along,
        uy: m[1] / along,
        ox,
        oy,
        far: 0,
        height: across * size,
        fontName,
      }
    }
    const c: TextItemDraft = current
    c.str += String.fromCodePoint(u > 0 && u <= 0x10ffff ? u : 0xfffd)
    // The item reaches the far side of this character along its baseline: its origin plus the
    // font's width of the glyph (`/Widths`, as pdf.js measures), where PDFium maps the character
    // back to its code. Else its loose box for upright or turned-by-90° text (the loose box takes
    // the width from the font program, which can differ from `/Widths`); for text at another angle
    // that box is the glyph's turned box grown to the axes, so the text object's own turned quad is
    // read (once per object).
    const upright = Math.abs(c.ux * c.uy) < 1e-3
    const advance = obj ? glyphAdvance(obj, u) : 0
    if (advance > 0) {
      const d = (ox - c.ox) * c.ux + (oy - c.oy) * c.uy + advance
      if (d > c.far) c.far = d
    } else if (upright && X.FPDFText_GetLooseCharBox(textPage, i, s)) {
      const h = M.heapF32()
      const i4 = s >> 2
      const left = h[i4]
      const top = h[i4 + 1]
      const right = h[i4 + 2]
      const bottom = h[i4 + 3]
      for (const x of [left, right])
        for (const y of [top, bottom]) {
          const d = (x - c.ox) * c.ux + (y - c.oy) * c.uy
          if (d > c.far) c.far = d
        }
    } else if (!upright && X.FPDFText_GetLooseCharBox(textPage, i, s)) {
      // Turned text: the loose box (advance by font height, turned) grown to the axes is
      // W = w|cos| + t|sin| by H = w|sin| + t|cos|; solved for the advance w where that is well
      // conditioned (away from 45°), else the text object's turned quad (its ink).
      const h = M.heapF32()
      const i4 = s >> 2
      const W = Math.abs(h[i4 + 2] - h[i4])
      const H = Math.abs(h[i4 + 1] - h[i4 + 3])
      const cos = Math.abs(c.ux)
      const sin = Math.abs(c.uy)
      const det = cos * cos - sin * sin
      const along = (ox - c.ox) * c.ux + (oy - c.oy) * c.uy
      if (Math.abs(det) > 0.05) {
        const w = (W * cos - H * sin) / det
        if (w > 0 && along + w > c.far) c.far = along + w
      } else if (obj && obj !== quadObj && X.FPDFPageObj_GetRotatedBounds(obj, s)) {
        quadObj = obj
        const q8 = M.heapF32()
        const j = s >> 2
        for (let q = 0; q < 4; q++) {
          const d = (q8[j + 2 * q] - c.ox) * c.ux + (q8[j + 2 * q + 1] - c.oy) * c.uy
          if (d > c.far) c.far = d
        }
      }
    }
  }
  flush(ordered.trailingBreak)
  return { items, styles }
}

/** The code PDFium's text page gives a hyphen it reads as a word break at a line end. */
const PDFIUM_HYPHEN = 2

/** A character of the text page to fold, with the white space PDFium had before it. */
interface OrderedChar {
  /** The character's index on the text page. */
  i: number
  u: number
  obj: number
  /** A space (in the file or put by PDFium) since the character before it. */
  space: boolean
  /** A line break put by PDFium since the character before it. */
  lineBreak: boolean
}

/**
 * The text page's characters (white space left out) in the order of the content stream, as pdf.js
 * reads its show-text operators. PDFium's text page reorders text objects on one line by position
 * (a column tag drawn "3" then "C" reads "C", "3"), which pdf.js does not: its items then join where
 * pdf.js's split (a backward step ends an item), and tags such as "C" over "3" read as "C 3". So
 * the characters are put back in their text objects' content order (`page`'s objects, forms
 * walked in place), each object's characters kept as PDFium lists them. PDFium's spaces and line
 * breaks are kept only between characters that stay neighbours; elsewhere the gap decides, as it
 * does in pdf.js. Without `page` (or with nothing out of order) PDFium's order is kept.
 */
function contentOrderChars(
  M: PdfiumModule,
  textPage: number,
  n: number,
  page: number | undefined,
): { chars: OrderedChar[]; trailingBreak: boolean } {
  const { X } = M
  const chars: OrderedChar[] = []
  let space = false
  let lineBreak = false
  for (let i = 0; i < n; i++) {
    const u = X.FPDFText_GetUnicode(textPage, i)
    if (X.FPDFText_IsGenerated(textPage, i) === 1) {
      // PDFium's own breaks and spaces are judged by the gap, as pdf.js judges them.
      if (u === 13 || u === 10) lineBreak = true
      else if (u === 32) space = true
      continue
    }
    if (u === 32 || u === 9 || u === 0xa0) {
      // White space in the file: pdf.js leaves it out and spaces by the gap (turned text too).
      space = true
      continue
    }
    // PDFium's text page writes a hyphen it takes for a word break at a line end as U+0002
    // (its own marker); pdf.js keeps the file's hyphen.
    chars.push({
      i,
      u: u === PDFIUM_HYPHEN ? 0x2d : u,
      obj: X.FPDFText_GetTextObject(textPage, i),
      space,
      lineBreak,
    })
    space = false
    lineBreak = false
  }
  // A line break after the last character (PDFium's order).
  const trailingBreak = lineBreak
  if (page === undefined || chars.length < 2) return { chars, trailingBreak }
  const order = textObjectOrder(M, page)
  // An object the walk did not meet keeps the place of the character before it.
  const keys = new Float64Array(chars.length)
  let sorted = true
  let last = -1
  for (let k = 0; k < chars.length; k++) {
    const key = order.get(chars[k].obj) ?? last
    keys[k] = key
    if (key < last) sorted = false
    last = key
  }
  if (sorted) return { chars, trailingBreak }
  const ranks = Array.from({ length: chars.length }, (_, k) => k)
  ranks.sort((a, b) => keys[a] - keys[b] || a - b)
  return {
    chars: ranks.map((k, at) =>
      at > 0 && ranks[at - 1] === k - 1
        ? chars[k]
        : { ...chars[k], space: false, lineBreak: false },
    ),
    trailingBreak: trailingBreak && ranks[ranks.length - 1] === chars.length - 1,
  }
}

/** The page's text objects in content order (form XObjects walked where they are drawn). */
function textObjectOrder(M: PdfiumModule, page: number): Map<number, number> {
  const { X } = M
  const order = new Map<number, number>()
  const walk = (count: number, get: (i: number) => number) => {
    for (let k = 0; k < count; k++) {
      const obj = get(k)
      if (!obj) continue
      const type = X.FPDFPageObj_GetType(obj)
      if (type === OBJ_TEXT) order.set(obj, order.size)
      else if (type === OBJ_FORM)
        walk(X.FPDFFormObj_CountObjects(obj), (i) => X.FPDFFormObj_GetObject(obj, i))
    }
  }
  walk(X.FPDFPage_CountObjects(page), (i) => X.FPDFPage_GetObject(page, i))
  return order
}
