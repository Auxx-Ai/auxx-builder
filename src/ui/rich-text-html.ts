/**
 * Pasted HTML to rich text: HTML copied from Word, Google Docs, web pages or the rich text editor
 * itself, cleaned down to what the run model holds. Pure and DOM-free (a small tolerant tokenizer),
 * so it runs in unit tests and, later, reads `/RC` rich text of imported PDF annotations.
 *
 * What survives (the allow-list):
 * - **Characters:** bold, italic, underline, strikethrough, superscript and subscript, a highlight
 *   (a background colour, `<mark>` or Word's `mso-highlight`), a text colour other than black, and
 *   the font family mapped to a bundled family by name (`familyForFontName`: Arial → Arimo,
 *   Calibri → Carlito, other monospaced names and `<code>` → mono, serif names → serif, any other
 *   name → Arimo).
 * - **Paragraphs:** alignment; bullet and numbered lists (HTML lists, nested up to three levels,
 *   and Word's `mso-list` paragraphs); `<br>` and block elements start a paragraph.
 * - **Tables:** each row becomes a paragraph, its cells separated by tabs.
 * - **With `HtmlRichTextFeatures`** (the design's notes): all caps from `text-transform: uppercase`
 *   (and editor-copied `caps`), and lettered lists from `<ol type="a">`, `list-style-type:
 *   lower-alpha` / `upper-alpha` (or `-latin`) and Word's single-letter markers. Without them (the
 *   PDF's saved data refuses both) caps is dropped and a lettered list is numbered. With
 *   `references`, an editor-copied parameter reference (`data-rich-reference`, the reference chip
 *   of `rich-text-prosemirror.ts`) comes back as a reference run with the emphasis around it;
 *   without, its label stays as text.
 *
 * What is dropped: images, scripts, styles and comments; font sizes and black text from other
 * sources (the pasted text takes the box's size and colour, as Word's "merge formatting"); links
 * (their text stays). HTML the editor itself copied (`data-rich-mark` and `data-rich-paragraph`
 * attributes) keeps every value exactly.
 */
import { familyForFontName, fontNameIsRecognized } from '../geometry/text-font-choice'
import { isTextFamily, type TextFamily } from '../geometry/text-fonts'
import { isOneOf } from '../model/validation'
import {
  isCountedListKind,
  normalizeTabStops,
  RICH_LIST_KINDS,
  type RichList,
  type RichParagraph,
  type RichReferenceRun,
  type RichRun,
  type RichScript,
  type RichText,
  type RichTextAlign,
} from '../model/rich-text'

type Format = Omit<RichRun<TextFamily>, 'text'>
/** A format change of an element: `null` clears a value its parent set (script, highlight). */
type FormatPatch = { [K in keyof Format]?: Format[K] | null }

/** Elements whose content is never text. */
const SKIPPED = new Set([
  'head',
  'style',
  'script',
  'title',
  'template',
  'noscript',
  'svg',
  'math',
  'object',
  'iframe',
  'video',
  'audio',
  'canvas',
  'select',
  'textarea',
  'button',
])
/** Elements whose content the tokenizer must read as raw text up to their end tag. */
const RAW_TEXT = new Set(['style', 'script', 'title', 'textarea', 'template', 'noscript'])
const VOID = new Set([
  'br',
  'img',
  'hr',
  'meta',
  'link',
  'input',
  'col',
  'area',
  'base',
  'wbr',
  'source',
  'embed',
  'param',
  'track',
])
/** Elements that make a paragraph of their text. */
const PARAGRAPH_LIKE = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'pre',
  'blockquote',
  'dt',
  'dd',
  'figcaption',
  'address',
])
/** Other elements that break a paragraph but make none of their own. */
const BLOCK = new Set([
  'div',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'nav',
  'ul',
  'ol',
  'dl',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'figure',
  'hr',
  'body',
  'html',
  'center',
])

const TAG_FORMAT: Record<string, FormatPatch> = {
  b: { bold: true },
  strong: { bold: true },
  h1: { bold: true },
  h2: { bold: true },
  h3: { bold: true },
  h4: { bold: true },
  h5: { bold: true },
  h6: { bold: true },
  th: { bold: true },
  i: { italic: true },
  em: { italic: true },
  cite: { italic: true },
  var: { italic: true },
  dfn: { italic: true },
  u: { underline: true },
  ins: { underline: true },
  s: { strike: true },
  strike: { strike: true },
  del: { strike: true },
  sup: { script: 'super' },
  sub: { script: 'sub' },
  mark: { highlight: '#ffff00' },
  code: { family: 'mono' },
  kbd: { family: 'mono' },
  samp: { family: 'mono' },
  tt: { family: 'mono' },
  pre: { family: 'mono' },
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  ldquo: '“',
  rdquo: '”',
  bdquo: '„',
  bull: '•',
  middot: '·',
  deg: '°',
  plusmn: '±',
  times: '×',
  divide: '÷',
  frac14: '¼',
  frac12: '½',
  frac34: '¾',
  sup2: '²',
  sup3: '³',
  prime: '′',
  Prime: '″',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  sect: '§',
  para: '¶',
  shy: '­',
}

/** Decodes character references (`&amp;`, `&#176;`, `&#xB0;`); unknown names stay as written. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);?/gi, (whole, ref: string) => {
    if (ref[0] === '#') {
      const code =
        ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : Number(ref.slice(1))
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole
    }
    return ENTITIES[ref] ?? whole
  })
}

const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  lime: '#00ff00',
  blue: '#0000ff',
  yellow: '#ffff00',
  cyan: '#00ffff',
  aqua: '#00ffff',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  gray: '#808080',
  grey: '#808080',
  silver: '#c0c0c0',
  maroon: '#800000',
  olive: '#808000',
  navy: '#000080',
  purple: '#800080',
  teal: '#008080',
  orange: '#ffa500',
  // Word's `mso-highlight` names.
  darkblue: '#00008b',
  darkcyan: '#008b8b',
  darkgreen: '#006400',
  darkmagenta: '#8b008b',
  darkred: '#8b0000',
  darkyellow: '#808000',
  darkgray: '#a9a9a9',
  lightgray: '#d3d3d3',
}

const hex2 = (n: number) =>
  Math.round(Math.min(255, Math.max(0, n)))
    .toString(16)
    .padStart(2, '0')

/** A CSS colour as `#rrggbb`, or null when transparent, inherited or not understood. */
export function cssColor(value: string): string | null {
  const v = value
    .trim()
    .toLowerCase()
    .replace(/\s*!important$/, '')
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v)
  if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
  if (/^#[0-9a-f]{6}$/.test(v)) return v
  if (/^#[0-9a-f]{8}$/.test(v)) return v.endsWith('00') ? null : v.slice(0, 7)
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(
    v,
  )
  if (rgb) {
    const alpha =
      rgb[4] === undefined ? 1 : Number.parseFloat(rgb[4]) / (rgb[4].endsWith('%') ? 100 : 1)
    if (alpha === 0) return null
    return `#${hex2(Number(rgb[1]))}${hex2(Number(rgb[2]))}${hex2(Number(rgb[3]))}`
  }
  return NAMED_COLORS[v] ?? null
}

/**
 * A CSS `font-family` list mapped to a bundled family (`familyForFontName`): the first name known
 * by its exact name or as monospaced or serif decides ("Segoe UI, Calibri" is Carlito); else the
 * first name, any of which draws as Arimo (FNTQ4); an empty list is Inter.
 */
export function familyOfCss(value: string): TextFamily {
  const names = value
    .split(',')
    .map((raw) => raw.trim().replace(/^["']|["']$/g, ''))
    .filter((name) => name.length > 0)
  return familyForFontName(names.find(fontNameIsRecognized) ?? names[0] ?? '')
}

function parseStyle(style: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const part of decodeEntities(style).split(';')) {
    const colon = part.indexOf(':')
    if (colon < 0) continue
    out.set(part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim())
  }
  return out
}

const BLACK = new Set(['#000000', 'windowtext', 'auto'])

/** The format a `style` attribute sets (sizes and black dropped, see the module comment). */
function styleFormat(style: Map<string, string>): FormatPatch {
  const out: FormatPatch = {}
  const weight = style.get('font-weight')?.toLowerCase()
  if (weight) {
    const n = Number(weight)
    if (weight === 'bold' || weight === 'bolder' || n >= 600) out.bold = true
    else if (weight === 'normal' || weight === 'lighter' || n > 0) out.bold = false
  }
  const fontStyle = style.get('font-style')?.toLowerCase()
  if (fontStyle) out.italic = fontStyle.startsWith('italic') || fontStyle.startsWith('oblique')
  const decoration = (
    style.get('text-decoration-line') ?? style.get('text-decoration')
  )?.toLowerCase()
  if (decoration) {
    if (decoration.includes('none')) {
      out.underline = false
      out.strike = false
    }
    if (decoration.includes('underline')) out.underline = true
    if (decoration.includes('line-through')) out.strike = true
  }
  const vertical = style.get('vertical-align')?.toLowerCase()
  if (vertical === 'super' || vertical === 'top' || vertical === 'text-top') out.script = 'super'
  else if (vertical === 'sub' || vertical === 'bottom' || vertical === 'text-bottom')
    out.script = 'sub'
  else if (vertical === 'baseline') out.script = null
  const color = style.get('color')
  if (color && !BLACK.has(color.trim().toLowerCase())) {
    const parsed = cssColor(color)
    if (parsed && parsed !== '#000000') out.color = parsed
  }
  const background = style.get('background-color') ?? style.get('background')
  if (background !== undefined) {
    const parsed = cssColor(background.split(/\s+/)[0] ?? '')
    out.highlight = parsed && parsed !== '#ffffff' ? parsed : null
  }
  const msoHighlight = style.get('mso-highlight')
  if (msoHighlight) out.highlight = cssColor(msoHighlight)
  const family = style.get('font-family')
  if (family) out.family = familyOfCss(family)
  const transform = style.get('text-transform')?.toLowerCase()
  if (transform === 'uppercase') out.caps = true
  else if (transform === 'none') out.caps = null
  return out
}

/** The lettered list kind a `type` attribute or `list-style-type` names, else undefined. */
function letterKindOf(
  type: string | undefined,
  listStyle: string | undefined,
): RichList['kind'] | undefined {
  if (type === 'a') return 'letter'
  if (type === 'A') return 'letter-upper'
  const style = listStyle?.toLowerCase().split(/\s+/)[0]
  if (style === 'lower-alpha' || style === 'lower-latin') return 'letter'
  if (style === 'upper-alpha' || style === 'upper-latin') return 'letter-upper'
  return undefined
}

/** Saved-data features the caller's text may hold beyond the PDF's (`RichTextFeatures`). */
export interface HtmlRichTextFeatures {
  caps?: boolean
  letterLists?: boolean
  /** Editor-copied parameter references stay references (else their label is text). */
  references?: boolean
}

/** A pasted reference's identity (`data-rich-reference`), or null. */
function referenceOfJson(json: string | undefined): RichReferenceRun | null {
  if (!json) return null
  try {
    const value = JSON.parse(json) as Record<string, unknown>
    if (
      value?.kind !== 'reference' ||
      typeof value.source !== 'string' ||
      typeof value.parameterId !== 'string'
    )
      return null
    const out: Record<string, unknown> = {
      kind: 'reference',
      source: value.source,
      parameterId: value.parameterId,
    }
    if (typeof value.label === 'string') out.label = value.label
    if (value.format && typeof value.format === 'object') out.format = value.format
    if (value.row && typeof value.row === 'object') out.row = value.row
    return out as unknown as RichReferenceRun
  } catch {
    return null
  }
}

/** The value of an editor-copied mark (`data-value`), typed by its key. */
function markValue(key: string, value: string): FormatPatch {
  switch (key) {
    case 'bold':
    case 'italic':
    case 'underline':
    case 'strike':
      return value === 'true' || value === 'false' ? { [key]: value === 'true' } : {}
    case 'sizePt': {
      const n = Number(value)
      return Number.isFinite(n) && n > 0 ? { sizePt: n } : {}
    }
    case 'family':
      return isTextFamily(value) ? { family: value } : {}
    case 'color':
    case 'highlight': {
      const color = cssColor(value)
      return color ? { [key]: color } : {}
    }
    case 'script':
      return value === 'super' || value === 'sub' ? { script: value as RichScript } : {}
    case 'caps':
      return value === 'true' ? { caps: true } : {}
    default:
      return {}
  }
}

function alignOf(value: string | undefined): RichTextAlign | undefined {
  switch (value?.trim().toLowerCase()) {
    case 'left':
    case 'start':
      return 'left'
    case 'center':
    case 'middle':
      return 'center'
    case 'right':
    case 'end':
      return 'right'
    case 'justify':
      return 'justify'
    default:
      return undefined
  }
}

// ── Tokenizer ───────────────────────────────────────────────────────────────────────────────

type Token =
  | { type: 'open'; name: string; attrs: Map<string, string>; selfClosing: boolean }
  | { type: 'close'; name: string }
  | { type: 'text'; text: string }

const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g

/** Tokens of an HTML fragment: tags with lower-case names, decoded attributes, raw text. */
export function tokenizeHtml(html: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < html.length) {
    const lt = html.indexOf('<', i)
    if (lt < 0) {
      tokens.push({ type: 'text', text: html.slice(i) })
      break
    }
    if (lt > i) tokens.push({ type: 'text', text: html.slice(i, lt) })
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4)
      i = end < 0 ? html.length : end + 3
      continue
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      const end = html.indexOf('>', lt)
      i = end < 0 ? html.length : end + 1
      continue
    }
    const tag = /^<(\/?)([a-zA-Z][\w:-]*)([^>]*)>/.exec(html.slice(lt))
    if (!tag) {
      tokens.push({ type: 'text', text: '<' })
      i = lt + 1
      continue
    }
    const name = tag[2].toLowerCase()
    i = lt + tag[0].length
    if (tag[1]) {
      tokens.push({ type: 'close', name })
      continue
    }
    const attrs = new Map<string, string>()
    const body = tag[3]
    for (const match of body.matchAll(ATTRIBUTE)) {
      const key = match[1].toLowerCase()
      if (!attrs.has(key)) attrs.set(key, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ''))
    }
    const selfClosing = body.trimEnd().endsWith('/')
    tokens.push({ type: 'open', name, attrs, selfClosing })
    if (RAW_TEXT.has(name) && !selfClosing) {
      const end = html.toLowerCase().indexOf(`</${name}`, i)
      i = end < 0 ? html.length : end
    }
  }
  return tokens
}

// ── Conversion ──────────────────────────────────────────────────────────────────────────────

interface Frame {
  name: string
  format: FormatPatch
  skip: boolean
  /** Word's list marker span (`mso-list: Ignore`): its text decides the list kind. */
  listMarker: boolean
  pre: boolean
  align?: RichTextAlign
  /** `ul`/`ol`: the list's kind, its first number and the count so far. */
  list?: { kind: RichList['kind']; start: number | null; items: number }
  /** `tr`: cells seen. */
  cells?: number
  /** Editor-copied paragraph values (`data-rich-paragraph`). */
  paragraph?: Omit<RichParagraph, 'runs'>
}

/** A run being read: literal, or (with `references`) a reference with its format. */
type BuildingRun = RichRun<TextFamily> & { reference?: RichReferenceRun }

interface Building {
  paragraph: Omit<RichParagraph<TextFamily>, 'runs'>
  runs: BuildingRun[]
  /** A `&nbsp;` was read: an otherwise empty paragraph element is a blank line (Word). */
  sawNbsp: boolean
  /** Word's list marker text, while reading it. */
  marker: string
}

const isSpace = (c: string | undefined) => c === ' ' || c === '\t'

/**
 * Rich text from pasted HTML, with absolute values (the editor normalizes against its defaults).
 * Empty input gives one empty paragraph.
 */
export function htmlToRichText(
  html: string,
  features: HtmlRichTextFeatures & { references: true },
): RichText<TextFamily, RichReferenceRun>
export function htmlToRichText(html: string, features?: HtmlRichTextFeatures): RichText<TextFamily>
export function htmlToRichText(
  html: string,
  features: HtmlRichTextFeatures = {},
): RichText<TextFamily, RichReferenceRun> {
  const paragraphs: RichParagraph<TextFamily, RichReferenceRun>[] = []
  const stack: Frame[] = [{ name: '#root', format: {}, skip: false, listMarker: false, pre: false }]
  const top = () => stack[stack.length - 1]
  const inCell = () => stack.some((frame) => frame.name === 'td' || frame.name === 'th')
  const fresh = (): Building => ({ paragraph: {}, runs: [], sawNbsp: false, marker: '' })
  let current = fresh()

  const currentFormat = (): Format => {
    const out: FormatPatch = {}
    for (const frame of stack) Object.assign(out, frame.format)
    for (const key of Object.keys(out) as (keyof Format)[]) if (out[key] === null) delete out[key]
    return out as Format
  }
  const blockAlign = (): RichTextAlign | undefined => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].align) return stack[i].align
    return undefined
  }

  /**
   * Ends the paragraph being read: kept when it has text (or `force`). An element opening inside
   * it (`keep`) leaves an empty one in place, with its list and alignment (`<li><p>`).
   */
  const emit = (force: boolean, keep = false) => {
    // A table cell's paragraphs join its row's paragraph.
    if (inCell()) return
    const runs = current.runs
    const last = runs[runs.length - 1]
    if (last && !last.reference) last.text = last.text.replace(/ +$/, '')
    const kept = runs.filter((run) => run.reference || run.text.length > 0)
    if (kept.length || force) {
      const text = kept.map((run) => (run.reference ? '\uFFFC' : run.text)).join('')
      // A paragraph of spaces only is a blank line.
      const out: RichParagraph<TextFamily, RichReferenceRun> = {
        ...current.paragraph,
        runs: text.trim()
          ? kept.map(({ reference, ...run }) =>
              reference
                ? referenceRunOf(reference, run)
                : { ...run, text: run.text.replace(/ /g, ' ') },
            )
          : [],
      }
      paragraphs.push(out)
    } else if (keep) return
    current = fresh()
    startParagraph()
  }
  /** The values a paragraph starting here takes from its open elements. */
  const startParagraph = () => {
    const align = blockAlign()
    if (align) current.paragraph.align = align
    for (let i = stack.length - 1; i >= 0; i--)
      if (stack[i].paragraph) {
        Object.assign(current.paragraph, stack[i].paragraph)
        break
      }
  }

  const append = (raw: string) => {
    const frame = top()
    if (frame.skip) return
    if (stack.some((f) => f.listMarker)) {
      current.marker += decodeEntities(raw)
      return
    }
    let text = decodeEntities(raw)
    if (text.includes(' ')) current.sawNbsp = true
    if (stack.some((f) => f.pre)) {
      const lines = text.replace(/\r\n?/g, '\n').split('\n')
      lines.forEach((line, index) => {
        if (index > 0) emit(true)
        if (line) pushRun(line)
      })
      return
    }
    text = text.replace(/[ \t\n\r\f]+/g, ' ')
    const runs = current.runs
    const lastRun = runs[runs.length - 1]
    // A reference reads as one character: a space after it is kept.
    const previous = lastRun?.reference ? '\uFFFC' : lastRun?.text
    if (isSpace(text[0]) && (!previous || isSpace(previous[previous.length - 1])))
      text = text.slice(1)
    if (text) pushRun(text)
  }
  const pushRun = (text: string) => {
    const format = currentFormat()
    const runs = current.runs
    const last = runs[runs.length - 1]
    if (last && !last.reference && sameFormat(last, format)) last.text += text
    else runs.push({ text, ...format })
  }

  const close = (name: string) => {
    const at = stack.map((frame) => frame.name).lastIndexOf(name)
    if (at <= 0) return
    while (stack.length > at) {
      const frame = stack.pop() as Frame
      afterClose(frame)
    }
  }
  const afterClose = (frame: Frame) => {
    if (frame.listMarker) {
      const marker = current.marker.replace(/ /g, ' ').trim()
      if (current.paragraph.list)
        current.paragraph.list = {
          ...current.paragraph.list,
          kind: /^[a-hj-uwyz][.)]$/.test(marker)
            ? 'letter'
            : /^[A-HJ-UWYZ][.)]$/.test(marker)
              ? 'letter-upper'
              : /^(\d+|[a-z]{1,4})[.)]$/i.test(marker)
                ? 'number'
                : 'bullet',
        }
      current.marker = ''
      return
    }
    if (frame.skip) return
    if (PARAGRAPH_LIKE.has(frame.name)) emit(current.sawNbsp)
    else if (BLOCK.has(frame.name) || frame.name === 'td' || frame.name === 'th') {
      if (frame.name !== 'td' && frame.name !== 'th') emit(false)
    }
  }

  startParagraph()
  for (const token of tokenizeHtml(html)) {
    if (token.type === 'text') {
      append(token.text)
      continue
    }
    if (token.type === 'close') {
      if (!VOID.has(token.name)) close(token.name)
      continue
    }
    const { name, attrs } = token
    const parent = top()
    if (parent.skip) {
      if (!VOID.has(name) && !token.selfClosing)
        stack.push({ name, format: {}, skip: true, listMarker: false, pre: false })
      continue
    }
    if (name === 'br') {
      if (inCell()) append(' ')
      else emit(true)
      continue
    }
    if (name === 'img' || name === 'hr' || VOID.has(name)) {
      if (name === 'hr') emit(false)
      continue
    }
    // A block inside an open paragraph (unclosed `<p>`, `<li>`) ends it, as browsers do.
    if (PARAGRAPH_LIKE.has(name) || BLOCK.has(name)) {
      if (name === 'li') closeOpen(['li'], ['ul', 'ol'])
      if (name === 'tr') closeOpen(['tr'], ['table', 'tbody', 'thead', 'tfoot'])
      if (top().name === 'p') close('p')
    }
    if (name === 'td' || name === 'th') closeOpen(['td', 'th'], ['tr'])
    const style = parseStyle(attrs.get('style') ?? '')
    const frame: Frame = {
      name,
      format: { ...TAG_FORMAT[name] },
      skip: SKIPPED.has(name) || /display\s*:\s*none/i.test(attrs.get('style') ?? ''),
      listMarker: /mso-list\s*:\s*ignore/i.test(attrs.get('style') ?? ''),
      pre: name === 'pre' || /white-space\s*:\s*pre/i.test(attrs.get('style') ?? ''),
    }
    if (name === 'font') {
      const color = attrs.get('color')
      const parsed = color ? cssColor(color) : null
      if (parsed && parsed !== '#000000') frame.format.color = parsed
      const face = attrs.get('face')
      if (face) frame.format.family = familyOfCss(face)
    }
    Object.assign(frame.format, styleFormat(style))
    const richMark = attrs.get('data-rich-mark')
    if (richMark) Object.assign(frame.format, markValue(richMark, attrs.get('data-value') ?? ''))
    const reference = features.references ? referenceOfJson(attrs.get('data-rich-reference')) : null
    if (reference) {
      // One atomic run with the emphasis around it; the chip's label text is not read.
      const format: FormatPatch = { ...currentFormat(), ...frame.format }
      for (const key of Object.keys(format) as (keyof Format)[])
        if (format[key] === null) delete format[key]
      current.runs.push({ text: '', ...(format as Format), reference })
      frame.skip = true
    }
    if (PARAGRAPH_LIKE.has(name) || BLOCK.has(name) || name === 'td' || name === 'th') {
      const align = alignOf(style.get('text-align') ?? attrs.get('align'))
      if (align) frame.align = align
    }
    const richParagraph = attrs.get('data-rich-paragraph')
    if (richParagraph) frame.paragraph = parseRichParagraph(richParagraph)
    if (name === 'ul' || name === 'ol') {
      const start = Number(attrs.get('start'))
      frame.list = {
        kind:
          name === 'ol'
            ? (letterKindOf(attrs.get('type'), style.get('list-style-type')) ?? 'number')
            : 'bullet',
        start: name === 'ol' && Number.isInteger(start) && start >= 0 && start !== 1 ? start : null,
        items: 0,
      }
    }
    if (name === 'tr') frame.cells = 0
    const opensParagraph =
      PARAGRAPH_LIKE.has(name) || BLOCK.has(name) || (name === 'li' && !frame.skip)
    if (opensParagraph && !frame.skip) emit(false, true)
    stack.push(frame)
    if (frame.skip) continue
    if (name === 'li') {
      const lists = stack.filter((f) => f.list)
      const list = lists[lists.length - 1]?.list
      if (list) {
        // Google Docs nests a list's levels with `aria-level` on the item.
        const ariaLevel = Number(attrs.get('aria-level'))
        const depth = Number.isInteger(ariaLevel) && ariaLevel > 0 ? ariaLevel : lists.length
        const level = Math.min(depth - 1, 2) as RichList['level']
        const value = Number(attrs.get('value'))
        const start = isCountedListKind(list.kind)
          ? Number.isInteger(value) && value >= 0
            ? value
            : list.items === 0 && list.start !== null
              ? list.start
              : undefined
          : undefined
        list.items += 1
        current.paragraph.list = {
          kind: list.kind,
          level,
          ...(start !== undefined ? { start } : {}),
        }
      }
    }
    const msoList = /mso-list\s*:\s*l\d+\s+level(\d+)/i.exec(attrs.get('style') ?? '')
    if (msoList && PARAGRAPH_LIKE.has(name))
      current.paragraph.list = {
        kind: 'bullet',
        level: Math.min(Math.max(Number(msoList[1]) - 1, 0), 2) as RichList['level'],
      }
    if (opensParagraph) {
      const align = blockAlign()
      if (align) current.paragraph.align = align
      if (frame.paragraph) Object.assign(current.paragraph, frame.paragraph)
    }
    if (name === 'td' || name === 'th') {
      const row = [...stack].reverse().find((f) => f.cells !== undefined)
      if (row && (row.cells as number) > 0) pushRun('\t')
      if (row) row.cells = (row.cells as number) + 1
    }
    if (token.selfClosing) close(name)
  }
  while (stack.length > 1) afterClose(stack.pop() as Frame)
  emit(false)
  for (const paragraph of paragraphs) {
    if (!features.letterLists && paragraph.list && paragraph.list.kind.startsWith('letter'))
      paragraph.list = { ...paragraph.list, kind: 'number' }
    if (!features.caps) for (const run of paragraph.runs) delete run.caps
  }
  return { paragraphs: paragraphs.length ? paragraphs : [{ runs: [] }] }

  /** Closes the innermost open element of `names` unless one of `scopes` is closer. */
  function closeOpen(names: string[], scopes: string[]) {
    for (let i = stack.length - 1; i > 0; i--) {
      if (scopes.includes(stack[i].name)) return
      if (names.includes(stack[i].name)) {
        close(stack[i].name)
        return
      }
    }
  }
}

const RUN_FORMAT_KEYS = [
  'family',
  'sizePt',
  'bold',
  'italic',
  'underline',
  'strike',
  'color',
  'highlight',
  'script',
  'caps',
] as const

/** A reference run with the emphasis it was pasted with (no family, size or colour). */
function referenceRunOf(reference: RichReferenceRun, format: Format): RichReferenceRun {
  const out: RichReferenceRun = { ...reference }
  for (const key of ['bold', 'italic', 'underline', 'strike'] as const)
    if (format[key] !== undefined) out[key] = format[key]
  if (format.script) out.script = format.script
  if (format.caps) out.caps = true
  return out
}

const sameFormat = (run: Format, format: Format): boolean =>
  RUN_FORMAT_KEYS.every((key) => run[key] === format[key])

function parseRichParagraph(json: string): Omit<RichParagraph, 'runs'> | undefined {
  try {
    const value = JSON.parse(json) as Record<string, unknown>
    const out: Omit<RichParagraph, 'runs'> = {}
    const align = alignOf(typeof value.align === 'string' ? value.align : undefined)
    if (align) out.align = align
    const list = value.list as RichList | undefined
    if (
      list &&
      isOneOf(RICH_LIST_KINDS, list.kind) &&
      (list.level === 0 || list.level === 1 || list.level === 2)
    )
      out.list = {
        kind: list.kind,
        level: list.level,
        ...(isCountedListKind(list.kind) && Number.isInteger(list.start)
          ? { start: list.start }
          : {}),
      }
    for (const key of ['lineSpacing', 'spaceBeforePt', 'spaceAfterPt'] as const) {
      const n = value[key]
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) out[key] = n
    }
    if (Array.isArray(value.tabStopsMm)) {
      const stops = normalizeTabStops(
        value.tabStopsMm.filter((stop): stop is number => typeof stop === 'number'),
      )
      if (stops.length) out.tabStopsMm = stops
    }
    return out
  } catch {
    return undefined
  }
}
