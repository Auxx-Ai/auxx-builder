/**
 * Form values in an exported or saved PDF (`FORM-d`). `export-pdf.ts` calls `writeExportForm` once
 * the pages are placed (in place, or copied with the form carried by `carryAcroForm`) and before
 * the markups:
 *
 * - **With annotations** (Export, and Save in place, which writes through the same export): each
 *   override of `records.formValues` is written to the field of that full name through pdf-lib's
 *   typed fields: text, checkbox, radio (`{ radio }`, the chosen button's export value or state
 *   name), dropdown (an export value, or custom text in an editable combo box), list box (export
 *   values, one unless multi-select). Fields the file does not have, read-only fields, signatures,
 *   push buttons and values of another kind's shape are left alone. Only changed fields get new
 *   appearances; every other field keeps its own, byte for byte, and `/NeedAppearances` is not
 *   set. A checkbox or radio button keeps its appearance states (only `/AS` turns), unless it
 *   lacks one.
 * - **Flattened:** the same, then every widget of the exported pages is drawn into its page with
 *   its current appearance and taken off it, and the form leaves the file (fields, widgets and the
 *   `/AcroForm`), so nothing stays editable. Text boxes are drawn too, so no `/DR` is needed.
 * - **None:** nothing; the file's own values.
 *
 * Fonts of new appearances: the standard face the field's `/DA` font names in `/DR` (Helvetica,
 * Times or Courier, by base font name, also for Arial and the like), else Helvetica; text that face
 * cannot encode (outside WinAnsi) is drawn with the bundled Inter of the same weight and slant,
 * embedded through `options.fonts` as text boxes are. The field's `/DA` stays as the file had it
 * (pdf-lib's generator would rewrite it to its own font name and size, losing auto size).
 */
import {
  PDFArray,
  PDFBool,
  PDFCheckBox,
  PDFDict,
  type PDFDocument,
  PDFDropdown,
  type PDFField,
  type PDFFont,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFOperator,
  PDFOptionList,
  type PDFPage,
  PDFRadioGroup,
  PDFRef,
  PDFString,
  PDFTextField,
  StandardFonts,
  defaultDropdownAppearanceProvider,
  defaultOptionListAppearanceProvider,
  defaultTextFieldAppearanceProvider,
} from 'pdf-lib'
import type { TextFace } from '../../geometry/text-layout'
import type { PdfFormValue, PdfFormValues } from '../model/form'
import { formatFieldText } from '../forms/formats'
import type { ExportFontOf } from './appearance'
import { fieldDictFormat } from './form-formats'
import { appearanceOnRect } from './imported'
import type { PdfExportMode } from './options'

const N = (name: string) => PDFName.of(name)

/** Writes the form part of an export (module comment): values, then flattening when flattened. */
export async function writeExportForm(
  doc: PDFDocument,
  values: PdfFormValues | undefined,
  mode: PdfExportMode,
  fontOf: ExportFontOf,
): Promise<void> {
  if (mode === 'none') return
  if (values && Object.keys(values).length) await writeFormValues(doc, values, fontOf)
  if (mode === 'flattened') {
    await drawMissingAppearances(doc, values, fontOf)
    flattenFormWidgets(doc)
  }
}

/**
 * Before flattening: the fields without an override whose widgets have no appearance, or every
 * one of them when the form asks viewers to draw them (`/NeedAppearances true`, as files filled
 * by PDFBox or pdftk do), get one for the file's own value, so flattening draws the value rather
 * than dropping the widget or burning in a stale picture. Read-only fields too: they are drawn.
 */
async function drawMissingAppearances(
  doc: PDFDocument,
  values: PdfFormValues | undefined,
  fontOf: ExportFontOf,
): Promise<void> {
  const acroForm = doc.catalog.lookupMaybe(N('AcroForm'), PDFDict)
  if (!acroForm) return
  const all = acroForm.lookup(N('NeedAppearances')) === PDFBool.True
  acroForm.delete(N('XFA'))
  const fonts = new FieldFonts(doc, acroForm, fontOf)
  for (const field of doc.getForm().getFields()) {
    if (values && Object.hasOwn(values, field.getName())) continue
    try {
      if (!all && !field.needsAppearancesUpdate()) continue
      if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
        // Their value is the state `/AS` picks; only a button without its states gets new ones.
        if (field.needsAppearancesUpdate())
          keepingDefaultAppearance(field, () => field.defaultUpdateAppearances())
        continue
      }
      const value = fileValueOf(field)
      if (value !== null) await writeField(field, value, fonts)
    } catch {
      // A field pdf-lib cannot draw keeps what it has.
    }
  }
}

/** A text or choice field's own value as pdf-lib reads it, as `writeField` takes it; else null. */
function fileValueOf(field: PDFField): PdfFormValue | null {
  if (field instanceof PDFTextField) return field.getText() ?? ''
  if (field instanceof PDFDropdown) return field.getSelected()[0] ?? ''
  if (field instanceof PDFOptionList) return field.getSelected()
  return null
}

/**
 * Writes `values` into the fields of `doc` by full name, with new appearances for the changed
 * fields only. A field pdf-lib cannot write keeps the file's value. `PDFDocument.save` must be
 * called with `updateFieldAppearances: false`, else pdf-lib redraws untouched fields too.
 */
export async function writeFormValues(
  doc: PDFDocument,
  values: PdfFormValues,
  fontOf: ExportFontOf,
): Promise<void> {
  const acroForm = doc.catalog.lookupMaybe(N('AcroForm'), PDFDict)
  if (!acroForm) return
  // Values written here outdate an XFA copy of the form (pdf-lib would drop it with a warning).
  acroForm.delete(N('XFA'))
  const form = doc.getForm()
  const byName = new Map<string, PDFField[]>()
  for (const field of form.getFields()) {
    const name = field.getName()
    byName.set(name, [...(byName.get(name) ?? []), field])
  }
  const fonts = new FieldFonts(doc, acroForm, fontOf)
  for (const [name, value] of Object.entries(values))
    for (const field of byName.get(name) ?? []) {
      if (field.isReadOnly()) continue
      try {
        await writeField(field, value, fonts)
      } catch {
        // An odd field pdf-lib refuses keeps the file's value rather than failing the export.
      }
    }
}

/**
 * `writeFormValues` for the fields of `values` that do not show their value already (form
 * authoring, FA19, `FA-c`): an adopted, untouched field written as the file had it keeps its
 * objects byte for byte unless the document's value differs from the file's.
 */
export async function writeChangedFormValues(
  doc: PDFDocument,
  values: PdfFormValues,
  fontOf: ExportFontOf,
): Promise<void> {
  if (!Object.keys(values).length) return
  if (!doc.catalog.lookupMaybe(N('AcroForm'), PDFDict)) return
  const changed: PdfFormValues = {}
  for (const field of doc.getForm().getFields()) {
    const name = field.getName()
    if (Object.hasOwn(values, name) && !showsValue(field, values[name]))
      changed[name] = values[name]
  }
  if (Object.keys(changed).length) await writeFormValues(doc, changed, fontOf)
}

/** Whether `field` holds `value` as `writeField` would write it (nothing to write then). */
function showsValue(field: PDFField, value: PdfFormValue): boolean {
  try {
    if (field instanceof PDFTextField)
      return typeof value === 'string' && (field.getText() ?? '') === value
    if (field instanceof PDFCheckBox)
      return typeof value === 'boolean' && field.isChecked() === value
    if (field instanceof PDFRadioGroup) {
      if (typeof value !== 'object' || Array.isArray(value)) return true
      const state = radioState(field, value.radio)
      return state !== null && (field.acroField.getValue() ?? N('Off')) === state
    }
    if (field instanceof PDFDropdown) {
      if (typeof value !== 'string') return true
      const selected = field.getSelected()
      return value ? selected.length === 1 && selected[0] === value : selected.length === 0
    }
    if (field instanceof PDFOptionList) {
      const wanted =
        typeof value === 'string' ? (value ? [value] : []) : Array.isArray(value) ? value : null
      if (!wanted) return true
      const selected = field.getSelected()
      return selected.length === wanted.length && wanted.every((item) => selected.includes(item))
    }
  } catch {
    return false
  }
  return true
}

async function writeField(field: PDFField, value: PdfFormValue, fonts: FieldFonts): Promise<void> {
  if (field instanceof PDFTextField) {
    if (typeof value !== 'string') return
    const maxLength = field.getMaxLength()
    const text = maxLength !== undefined ? value.slice(0, maxLength) : value
    field.setText(text)
    // A cleared field is an empty value, not an absent one (F3).
    if (!text) field.acroField.dict.set(N('V'), PDFString.of(''))
    // A format (`/AA /F`, FA27) draws the value as the field shows it; `/V` stays unformatted.
    const format = fieldDictFormat(field.acroField.dict)
    const shown = format ? formatFieldText(format, text) : text
    const font = await fonts.forField(field, [shown])
    keepingDefaultAppearance(field, () =>
      shown === text
        ? field.updateAppearances(font)
        : field.updateAppearances(font, (_, widget, font) =>
            defaultTextFieldAppearanceProvider(withText(field, shown), widget, font),
          ),
    )
  } else if (field instanceof PDFCheckBox) {
    if (typeof value === 'object' && !Array.isArray(value)) chooseCheckBox(field, value.radio)
    else if (typeof value !== 'boolean') return
    else if (value) field.check()
    else field.uncheck()
    if (field.needsAppearancesUpdate())
      keepingDefaultAppearance(field, () => field.defaultUpdateAppearances())
  } else if (field instanceof PDFRadioGroup) {
    if (typeof value !== 'object' || Array.isArray(value)) return
    // No button here carries the choice (on a copied page subset, it may be on a page left out):
    // the group is written as off, so `/V` never names a button the file does not have.
    field.acroField.setValue(radioState(field, value.radio) ?? N('Off'))
    if (field.needsAppearancesUpdate())
      keepingDefaultAppearance(field, () => field.defaultUpdateAppearances())
  } else if (field instanceof PDFDropdown) {
    if (typeof value !== 'string') return
    const options = choiceOptions(field)
    const option = findOption(options, value)
    if (!option && value && !field.isEditable()) return
    const dict = field.acroField.dict
    if (option) dict.set(N('V'), option.value)
    else if (value) dict.set(N('V'), PDFHexString.fromText(value))
    else dict.delete(N('V'))
    dict.delete(N('I'))
    const labels = option ? [option.label] : value ? [value] : []
    const font = await fonts.forField(field, labels)
    const shown = withSelected(field, labels)
    keepingDefaultAppearance(field, () =>
      field.updateAppearances(font, (_, widget, font) =>
        defaultDropdownAppearanceProvider(shown, widget, font),
      ),
    )
  } else if (field instanceof PDFOptionList) {
    const wanted = typeof value === 'string' ? [value] : Array.isArray(value) ? value : null
    if (!wanted) return
    const options = choiceOptions(field)
    const chosen: ChoiceOption[] = []
    for (const item of wanted) {
      const option = findOption(options, item)
      if (option && !chosen.includes(option)) chosen.push(option)
    }
    if (!field.isMultiselect()) chosen.splice(1)
    // In the options' order, as `/I` and other viewers write them.
    chosen.sort((a, b) => a.index - b.index)
    const dict = field.acroField.dict
    if (!chosen.length) dict.delete(N('V'))
    else if (chosen.length === 1) dict.set(N('V'), chosen[0].value)
    else dict.set(N('V'), dict.context.obj(chosen.map((option) => option.value)))
    if (chosen.length) dict.set(N('I'), dict.context.obj(chosen.map((option) => option.index)))
    else dict.delete(N('I'))
    const labels = chosen.map((option) => option.label)
    const font = await fonts.forField(
      field,
      options.map((option) => option.label),
    )
    const shown = withSelected(field, labels)
    keepingDefaultAppearance(field, () =>
      field.updateAppearances(font, (_, widget, font) =>
        defaultOptionListAppearanceProvider(shown, widget, font),
      ),
    )
  }
}

/**
 * The on state of a radio group's button for `choice`: the button whose export value (`/Opt`, by
 * widget) is `choice`, else the one whose state name is; `Off` for an empty choice; null when no
 * button of the file matches (on a copied page subset, the chosen button may be left out).
 */
function radioState(field: PDFRadioGroup, choice: string): PDFName | null {
  if (!choice || choice === 'Off') return N('Off')
  const exportValues = field.acroField.getExportValues()
  const byExport = exportValues?.findIndex((value) => value.decodeText() === choice) ?? -1
  // `/Opt` is by kid, as the reader and pdf.js read it; `getOnValues` skips a kid without an
  // appearance, so its index would name the next button.
  const exported = byExport >= 0 ? field.acroField.getWidgets()[byExport]?.getOnValue() : undefined
  if (exported) return exported
  return field.acroField.getOnValues().find((value) => value.decodeText() === choice) ?? null
}

/**
 * Checkboxes of one field with different on states, chosen like a radio group (the reader reads
 * them as one): the box whose export value (`/Opt`, by kid) or state is `choice` turns on, the
 * others off; none for an empty choice or one no box here has.
 */
function chooseCheckBox(field: PDFCheckBox, choice: string): void {
  const exportValues = field.acroField.getExportValues()
  const widgets = field.acroField.getWidgets()
  const states = widgets.map((widget) => widget.getOnValue())
  const at = exportValues?.findIndex((value) => value.decodeText() === choice) ?? -1
  const state =
    (at >= 0 ? states[at] : undefined) ??
    states.find((name) => name !== undefined && name.decodeText() === choice) ??
    N('Off')
  const on = choice && choice !== 'Off' ? state : N('Off')
  field.acroField.dict.set(N('V'), on)
  for (const [i, widget] of widgets.entries())
    widget.setAppearanceState(on !== N('Off') && states[i] === on ? on : N('Off'))
}

interface ChoiceOption {
  index: number
  /** The export value as written in `/Opt`. */
  value: PDFString | PDFHexString
  exportValue: string
  label: string
}

function choiceOptions(field: PDFDropdown | PDFOptionList): ChoiceOption[] {
  return field.acroField.getOptions().map(({ value, display }, index) => ({
    index,
    value,
    exportValue: value.decodeText(),
    label: (display ?? value).decodeText(),
  }))
}

/** The option of an export value (as saved), else of a label (a value saved by its text). */
const findOption = (options: readonly ChoiceOption[], value: string): ChoiceOption | undefined =>
  options.find((option) => option.exportValue === value) ??
  options.find((option) => option.label === value)

/**
 * The field as pdf-lib's choice appearance sees it, with `labels` selected: pdf-lib draws the
 * selected values, which here are export values, where a viewer shows their labels.
 */
function withSelected<T extends PDFDropdown | PDFOptionList>(field: T, labels: string[]): T {
  return Object.create(field, { getSelected: { value: () => labels } }) as T
}

/** The text field as pdf-lib's appearance sees it, showing `text` (its formatted value). */
function withText(field: PDFTextField, text: string): PDFTextField {
  return Object.create(field, { getText: { value: () => text } }) as PDFTextField
}

/** Runs `update`, then puts back the `/DA` of the field and its widgets as they were. */
function keepingDefaultAppearance(field: PDFField, update: () => void): void {
  const dicts = [field.acroField.dict, ...field.acroField.getWidgets().map((w) => w.dict)]
  const before = dicts.map((dict) => dict.get(N('DA')))
  update()
  dicts.forEach((dict, i) => {
    const da = before[i]
    if (da) dict.set(N('DA'), da)
    else dict.delete(N('DA'))
  })
}

/** `/DA`'s font resource name (its last `Tf`), or null. */
function daFontName(da: string | undefined): string | null {
  if (!da) return null
  const matches = [...da.matchAll(/\/([^\s/<>[\]()%]+)\s+[-+\d.]+\s+Tf/g)]
  return matches.at(-1)?.[1] ?? null
}

const textOf = (object: PDFObject | undefined): string | undefined =>
  object instanceof PDFString || object instanceof PDFHexString ? object.decodeText() : undefined

interface StandardFace {
  font: StandardFonts
  bold: boolean
  italic: boolean
}

const STANDARD_FAMILIES: readonly [RegExp, Record<TextFace, StandardFonts>][] = [
  [
    /^(helvetica|arial)/i,
    {
      regular: StandardFonts.Helvetica,
      bold: StandardFonts.HelveticaBold,
      italic: StandardFonts.HelveticaOblique,
      boldItalic: StandardFonts.HelveticaBoldOblique,
    },
  ],
  [
    /^times/i,
    {
      regular: StandardFonts.TimesRoman,
      bold: StandardFonts.TimesRomanBold,
      italic: StandardFonts.TimesRomanItalic,
      boldItalic: StandardFonts.TimesRomanBoldItalic,
    },
  ],
  [
    /^courier/i,
    {
      regular: StandardFonts.Courier,
      bold: StandardFonts.CourierBold,
      italic: StandardFonts.CourierOblique,
      boldItalic: StandardFonts.CourierBoldOblique,
    },
  ],
]

const faceOf = (bold: boolean, italic: boolean): TextFace =>
  bold ? (italic ? 'boldItalic' : 'bold') : italic ? 'italic' : 'regular'

/** The standard face a base font name is (a subset prefix aside), or null. */
export function standardFaceOf(baseFont: string): StandardFace | null {
  const name = baseFont.replace(/^[A-Z]{6}\+/, '')
  const bold = /bold/i.test(name)
  const italic = /italic|oblique/i.test(name)
  for (const [pattern, faces] of STANDARD_FAMILIES)
    if (pattern.test(name)) return { font: faces[faceOf(bold, italic)], bold, italic }
  return null
}

/** The fonts of new field appearances (module comment), each embedded once. */
class FieldFonts {
  private readonly standard = new Map<StandardFonts, PDFFont>()

  constructor(
    private readonly doc: PDFDocument,
    private readonly acroForm: PDFDict,
    private readonly fontOf: ExportFontOf,
  ) {}

  /** The font for `field` that can draw every one of `texts`. */
  async forField(field: PDFField, texts: readonly string[]): Promise<PDFFont> {
    const face = this.daFace(field) ?? {
      font: StandardFonts.Helvetica,
      bold: false,
      italic: false,
    }
    let font = this.standard.get(face.font)
    if (!font) {
      font = this.doc.embedStandardFont(face.font)
      this.standard.set(face.font, font)
    }
    if (texts.every((text) => encodable(font, text))) return font
    return this.fontOf(faceOf(face.bold, face.italic), 'inter')
  }

  /** The standard face of the field's `/DA` font in `/DR` (the widget's `/DA` first). */
  private daFace(field: PDFField): StandardFace | null {
    const das = [
      ...field.acroField.getWidgets().map((widget) => widget.getDefaultAppearance()),
      field.acroField.getDefaultAppearance(),
      textOf(this.acroForm.lookup(N('DA'))),
    ]
    const name = das.map(daFontName).find((found) => found !== null)
    if (!name) return null
    const fonts = this.acroForm.lookupMaybe(N('DR'), PDFDict)?.lookupMaybe(N('Font'), PDFDict)
    const font = fonts?.lookupMaybe(N(name), PDFDict)
    const baseFont = font?.lookupMaybe(N('BaseFont'), PDFName)?.decodeText()
    return baseFont ? standardFaceOf(baseFont) : null
  }
}

/** Whether `font` encodes every character of `text` (line breaks aside). */
function encodable(font: PDFFont, text: string): boolean {
  try {
    for (const line of text.split(/\r\n|\r|\n/)) font.encodeText(line)
    return true
  } catch {
    return false
  }
}

const op = (name: string, ...args: (PDFName | PDFNumber)[]) => PDFOperator.of(name as never, args)

/** Annotation flags: Hidden and NoView. */
const NOT_DRAWN_FLAGS = 2 | 32

/**
 * Flattens the form (F9): every widget on the pages of `doc` is drawn into its page with its
 * normal appearance (its `/AS` state's) fitted to `/Rect`, in the page's annotation order, and
 * taken off the page; then the field tree, the widgets and the `/AcroForm` leave the file. A
 * hidden widget, or one without an appearance, is dropped undrawn. Works on a copied file too:
 * the pages are walked, not the widgets' `/P`.
 */
export function flattenFormWidgets(doc: PDFDocument): void {
  const { context } = doc
  const gone = new Set<PDFRef>()
  for (const page of doc.getPages()) flattenPageWidgets(doc, page, gone)
  const acroForm = doc.catalog.get(N('AcroForm'))
  const formDict = acroForm instanceof PDFRef ? context.lookup(acroForm) : acroForm
  if (formDict instanceof PDFDict) {
    const fields = formDict.lookup(N('Fields'))
    const visit = (entry: PDFObject | undefined) => {
      if (!(entry instanceof PDFRef) || gone.has(entry)) return
      gone.add(entry)
      const kids = context.lookup(entry)
      const list = kids instanceof PDFDict ? kids.lookup(N('Kids')) : undefined
      if (list instanceof PDFArray) for (const kid of list.asArray()) visit(kid)
    }
    if (fields instanceof PDFArray) for (const field of fields.asArray()) visit(field)
  }
  if (acroForm instanceof PDFRef) gone.add(acroForm)
  doc.catalog.delete(N('AcroForm'))
  for (const ref of gone) context.delete(ref)
}

function flattenPageWidgets(doc: PDFDocument, page: PDFPage, gone: Set<PDFRef>): void {
  const { context } = doc
  const annots = page.node.Annots()
  if (!annots) return
  const kept: PDFObject[] = []
  const ops: PDFOperator[] = []
  for (const entry of annots.asArray()) {
    const dict = entry instanceof PDFRef ? context.lookup(entry) : entry
    if (!(dict instanceof PDFDict) || dict.get(N('Subtype')) !== N('Widget')) {
      kept.push(entry)
      continue
    }
    if (entry instanceof PDFRef) gone.add(entry)
    const flags = dict.lookup(N('F'))
    if (flags instanceof PDFNumber && flags.asNumber() & NOT_DRAWN_FLAGS) continue
    const appearance = appearanceOnRect(context, dict)
    if (!appearance || appearance === 'hidden') continue
    const name = page.node.newXObject('FlatWidget', appearance.ref)
    ops.push(
      op('q'),
      op('cm', ...appearance.matrix.map((v) => PDFNumber.of(v))),
      op('Do', name),
      op('Q'),
    )
  }
  if (kept.length === annots.size()) return
  if (kept.length) page.node.set(N('Annots'), context.obj(kept))
  else page.node.delete(N('Annots'))
  // `newXObject` normalized the page: pdf-lib wrapped its existing content in `q … Q` then.
  if (ops.length) page.node.addContentStream(context.register(context.contentStream(ops)))
}
