/**
 * Writing an owned widget's appearance into a PDF with pdf-lib (`FA-b`; export calls it in `FA-c`):
 * the draw list of the appearance builder (`appearance.ts`) as a form XObject whose `/BBox` is the
 * widget's form space and whose `/Matrix` turns it by the widget's `/MK /R`, with the fonts it uses
 * in its `/Resources`. One builder, so the exported widget looks as Auxx draws it.
 *
 * - `writeFormAppearanceStream`: one draw list as a stream (its reference).
 * - `writeFormWidgetAppearance`: a widget's `/AP` dictionary for a value: `/N` one stream, or for a
 *   checkbox or radio button `/N` with its on state (the widget's `onValue`) and `/Off`.
 * - `formWidgetMk`, `formWidgetBs`: the widget's `/MK` and `/BS` from its style.
 * - Fonts come from a `FormFontProvider`; `standardFormFonts` embeds Helvetica, Times-Roman and
 *   Courier, and Inter from the caller (export's bundled faces), else Helvetica. Text a standard
 *   face cannot encode (outside WinAnsi) is drawn with Inter when the provider has it, else its
 *   missing characters become `?`.
 */
import {
  type PDFDict,
  type PDFDocument,
  type PDFFont,
  PDFName,
  PDFNumber,
  type PDFRef,
  PDFString,
  StandardFonts,
} from 'pdf-lib'
import type { PdfFormValue } from '../model/form'
import type {
  PdfFormFieldRecord,
  PdfFormFont,
  PdfFormWidgetRecord,
  PdfFormWidgetRotation,
  PdfFormWidgetStyle,
} from '../model/owned-form'
import {
  defaultCheckStyle,
  FORM_FONT_RESOURCES,
  type FormValueFormatter,
  formAppearanceContent,
  formAppearanceMatrix,
  formColorComponents,
  formWidgetAppearance,
  formWidgetOn,
  zapfCharacterOf,
} from './appearance'
import type { FormDrawItem, FormDrawList } from './appearance-paint'

/** The embedded font of a face; null when the document has none for it. */
export type FormFontProvider = (font: PdfFormFont) => Promise<PDFFont | null>

/**
 * A button image embedded in the document (FA28, `FA-k`: `embedFormButtonImages` in
 * `export/form-buttons.ts`) with its size in pixels; null when the asset is missing.
 */
export type FormImageProvider = (
  assetId: string,
) => { ref: PDFRef; width: number; height: number } | null

const STANDARD: Readonly<Record<Exclude<PdfFormFont, 'inter'>, StandardFonts>> = {
  helvetica: StandardFonts.Helvetica,
  times: StandardFonts.TimesRoman,
  courier: StandardFonts.Courier,
}

/**
 * The standard faces embedded in `doc` once each, and Inter from `inter` (export's bundled face);
 * without it Inter is drawn with Helvetica.
 */
export function standardFormFonts(
  doc: PDFDocument,
  inter?: () => Promise<PDFFont>,
): FormFontProvider {
  const cache = new Map<PdfFormFont, Promise<PDFFont | null>>()
  const provide = (font: PdfFormFont): Promise<PDFFont | null> => {
    let embedded = cache.get(font)
    if (!embedded) {
      embedded =
        font === 'inter'
          ? inter
            ? inter().catch(() => provide('helvetica'))
            : provide('helvetica')
          : doc.embedFont(STANDARD[font])
      cache.set(font, embedded)
    }
    return embedded
  }
  return provide
}

function textItemsOf(items: readonly FormDrawItem[], out: FormDrawItem[] = []): FormDrawItem[] {
  for (const item of items)
    if (item.kind === 'text') out.push(item)
    else if (item.kind === 'clip') textItemsOf(item.items, out)
  return out
}

/** Whether `font` encodes every character of `text`. */
function encodes(font: PDFFont, text: string): boolean {
  const set = charSets.get(font) ?? new Set(font.getCharacterSet())
  charSets.set(font, set)
  for (const char of text) if (!set.has(char.codePointAt(0) ?? 0)) return false
  return true
}
const charSets = new WeakMap<PDFFont, Set<number>>()

/**
 * Writes `list` as a form XObject turned by `rotation` and returns its reference. `marked` wraps the
 * content in `/Tx BMC … EMC` (text fields and choices, as Acrobat writes them).
 */
export async function writeFormAppearanceStream(
  doc: PDFDocument,
  list: FormDrawList,
  rotation: PdfFormWidgetRotation,
  fonts: FormFontProvider,
  options: { marked?: boolean; images?: FormImageProvider } = {},
): Promise<PDFRef> {
  // Fonts first (async), then the content (sync).
  const chosen = new Map<string, { font: PDFFont; resource: string }>()
  const fontRefs = new Map<string, PDFRef>()
  for (const item of textItemsOf(list.items)) {
    if (item.kind !== 'text' || chosen.has(`${item.font}\u0000${item.text}`)) continue
    let face = item.font
    let font = await fonts(face)
    if (font && face !== 'inter' && !encodes(font, item.text)) {
      const inter = await fonts('inter')
      if (inter && inter !== font && encodes(inter, item.text)) {
        face = 'inter'
        font = inter
      }
    }
    if (!font) continue
    const resource = FORM_FONT_RESOURCES[face]
    chosen.set(`${item.font}\u0000${item.text}`, { font, resource })
    fontRefs.set(resource, font.ref)
  }
  const imageResources = new Map<string, string>()
  const imageRefs = new Map<string, PDFRef>()
  const { content } = formAppearanceContent(
    list,
    (face, text) => {
      const hit = chosen.get(`${face}\u0000${text}`)
      if (!hit) return { resource: FORM_FONT_RESOURCES[face], hex: '' }
      let shown = text
      if (!encodes(hit.font, shown))
        shown = [...shown].map((char) => (encodes(hit.font, char) ? char : '?')).join('')
      return { resource: hit.resource, hex: hit.font.encodeText(shown).asString() }
    },
    options.marked,
    (assetId) => {
      const embedded = options.images?.(assetId)
      if (!embedded) return null
      let resource = imageResources.get(assetId)
      if (!resource) {
        resource = `Im${imageResources.size + 1}`
        imageResources.set(assetId, resource)
        imageRefs.set(resource, embedded.ref)
      }
      return { resource, width: embedded.width, height: embedded.height }
    },
  )
  const { context } = doc
  const fontDict = context.obj({})
  for (const [name, ref] of fontRefs) fontDict.set(PDFName.of(name), ref)
  const resources = context.obj({ Font: fontDict })
  if (imageRefs.size) {
    const xobjects = context.obj({})
    for (const [name, ref] of imageRefs) xobjects.set(PDFName.of(name), ref)
    resources.set(PDFName.of('XObject'), xobjects)
  }
  const stream = context.stream(content, {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: [0, 0, list.width, list.height],
    Matrix: [...formAppearanceMatrix(rotation, list.width, list.height)],
    Resources: resources,
  })
  return context.register(stream)
}

/** What `writeFormWidgetAppearance` gives: the `/AP` and, for a two-state widget, its states. */
export interface WrittenFormAppearance {
  /** The widget's `/AP`. */
  ap: PDFDict
  /** A checkbox's or radio button's on state name (its `onValue`, else `Yes`). */
  onState?: string
  /** The state `/AS` should name for the value: the on state or `Off`. */
  state?: string
}

export interface FormWidgetAppearanceOptions {
  fonts: FormFontProvider
  /** FA27 (`FA-f`). */
  formatValue?: FormValueFormatter
  /** Buttons' images (FA28, `FA-k`); absent: buttons are written without them. */
  images?: FormImageProvider
}

/** The `/AP` of `widget` of `field` showing `value` (module notes). */
export async function writeFormWidgetAppearance(
  doc: PDFDocument,
  field: PdfFormFieldRecord,
  widget: PdfFormWidgetRecord,
  value: PdfFormValue | null,
  options: FormWidgetAppearanceOptions,
): Promise<WrittenFormAppearance> {
  const { context } = doc
  const build = (state?: 'on' | 'off') =>
    formWidgetAppearance(field, widget, value, {
      ...(options.formatValue ? { formatValue: options.formatValue } : {}),
      ...(state ? { state } : {}),
    })
  if (field.kind === 'checkbox' || field.kind === 'radio') {
    const onState = widget.onValue || 'Yes'
    const on = await writeFormAppearanceStream(doc, build('on'), widget.rotation, options.fonts)
    const off = await writeFormAppearanceStream(doc, build('off'), widget.rotation, options.fonts)
    const normal = context.obj({})
    normal.set(PDFName.of(onState), on)
    normal.set(PDFName.of('Off'), off)
    const ap = context.obj({})
    ap.set(PDFName.of('N'), normal)
    return { ap, onState, state: formWidgetOn(field, widget, value) ? onState : 'Off' }
  }
  const marked = field.kind === 'text' || field.kind === 'dropdown' || field.kind === 'listbox'
  const normal = await writeFormAppearanceStream(doc, build(), widget.rotation, options.fonts, {
    marked,
    ...(options.images ? { images: options.images } : {}),
  })
  const ap = context.obj({})
  ap.set(PDFName.of('N'), normal)
  return { ap }
}

const colorArray = (doc: PDFDocument, color: string) =>
  doc.context.obj(formColorComponents(color).map((part) => Math.round(part * 1000) / 1000))

/** The widget's `/MK`: rotation, border and fill colors, and the mark or the button's caption. */
export function formWidgetMk(
  doc: PDFDocument,
  field: Pick<PdfFormFieldRecord, 'kind' | 'button'>,
  widget: Pick<PdfFormWidgetRecord, 'rotation' | 'style'>,
): PDFDict {
  const mk = doc.context.obj({})
  if (widget.rotation) mk.set(PDFName.of('R'), PDFNumber.of(widget.rotation))
  if (widget.style.borderColor) mk.set(PDFName.of('BC'), colorArray(doc, widget.style.borderColor))
  if (widget.style.fillColor) mk.set(PDFName.of('BG'), colorArray(doc, widget.style.fillColor))
  if (field.kind === 'checkbox' || field.kind === 'radio')
    mk.set(
      PDFName.of('CA'),
      PDFString.of(zapfCharacterOf(widget.style.checkStyle ?? defaultCheckStyle(field.kind))),
    )
  else if (field.kind === 'button' && field.button?.label)
    mk.set(PDFName.of('CA'), PDFString.of(field.button.label))
  return mk
}

const BS_NAMES: Readonly<Record<PdfFormWidgetStyle['borderStyle'], string>> = {
  solid: 'S',
  dashed: 'D',
  beveled: 'B',
  inset: 'I',
  underline: 'U',
}

/** The widget's `/BS`: width (0 without a border color) and style. */
export function formWidgetBs(
  doc: PDFDocument,
  widget: Pick<PdfFormWidgetRecord, 'style'>,
): PDFDict {
  const { style } = widget
  const bs = doc.context.obj({
    W: style.borderColor ? style.borderWidth : 0,
    S: PDFName.of(BS_NAMES[style.borderStyle]),
  })
  if (style.borderStyle === 'dashed') bs.set(PDFName.of('D'), doc.context.obj([3]))
  return bs
}
