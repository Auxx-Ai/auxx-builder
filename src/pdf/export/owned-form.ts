/**
 * Export and Save of an owned form (`FA-c`). A document with `records.form` writes its form from
 * the records, never through B2's value path (`form.ts`); a document whose form is the file's keeps
 * B2's path unchanged.
 *
 * Two steps around the page copy of `export-pdf.ts`:
 *
 * 1. **`prepareOwnedFormSource`** on the source (before pages are copied): the fields written as
 *    the file had them (FA19: adopted, `fileRef.unchanged`, every widget the file's object on its
 *    own page) are chosen; their terminal field takes the attributes it inherited, leaves the
 *    file's tree (`/Parent`) and keeps only the widgets on exported pages in `/Kids`. Every other
 *    widget leaves every page's `/Annots`, the file's field tree and its `/AcroForm` (with `/XFA`)
 *    leave the file, so a copied page carries only the widgets kept (B2's `carryAcroForm` has
 *    nothing left to carry).
 * 2. **`writeOwnedForm`** on the written file (after pages are placed, before the markups): every
 *    field with a widget on an exported page (B2's F10 rule applied to records) is written. Kept
 *    fields are their file objects, widget dictionaries and `/AP` unchanged (only `/T` and
 *    `/Parent` when the name's hierarchy needs them, and `/AuxxId` with Auxx data); a document
 *    value that differs from the file's is written into them as B2 writes values. The others are
 *    new objects: a field (`/FT`, `/T`, `/Ff`, `/TU`, `/DA`, `/Q`, `/MaxLen`, `/Opt`, `/V`, `/DV`,
 *    `/I`, `/AA` from the hooks) with its widgets as kids (`/Rect`, `/P`, `/F` Print, `/MK`, `/BS`,
 *    `/DA`, `/AP` from the appearance builder, `/AS`, `/A` from the hooks). Dotted names become
 *    non-terminal fields. One `/AcroForm`: `/Fields`, `/DR` (Helvetica, Times, Courier, Inter only
 *    when used, and the source's fonts kept fields may name), `/DA`, `/CO` from the hooks,
 *    `/SigFlags` 1 when a signature field is written; never `/NeedAppearances` or `/XFA`. Each
 *    page's widgets are put in `/Annots` in Tab order with `/Tabs /S`.
 *
 * Flattened: the same, then B2's `flattenFormWidgets` draws every widget into its page and the
 * form leaves the file. None: nothing (the file's own form, as B2).
 *
 * Later packages plug in through `OwnedFormExportHooks` (formats `FA-f`, calculations `FA-g`, Tab
 * order `FA-h`, linked values `FA-j`, buttons and signatures `FA-k`); without them: the saved Tab
 * order, the document's values as saved, no scripts and no button action.
 */
import {
  PDFArray,
  PDFDict,
  type PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  type PDFPage,
  PDFRef,
  PDFString,
} from 'pdf-lib'
import { FORM_FONT_RESOURCES, type FormValueFormatter, formWidgetDa } from '../forms/appearance'
import {
  type FormFontProvider,
  type FormImageProvider,
  formWidgetBs,
  formWidgetMk,
  standardFormFonts,
  writeFormWidgetAppearance,
} from '../forms/appearance-pdf'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PdfFormValue, PdfFormValues } from '../model/form'
import {
  emptyFormValue,
  formFieldHasValue,
  type PdfFormFieldRecord,
  type PdfFormWidgetRecord,
  type PdfOwnedForm,
} from '../model/owned-form'
import type { ExportFontOf } from './appearance'
import { markAuxxAnnotations } from './auxx-data'
import { flattenFormWidgets, writeChangedFormValues } from './form'
import type { PdfExportMode } from './options'
import { pageSpace, pdfLibPageFrame } from './page-space'

const N = (name: string) => PDFName.of(name)
const refKey = (ref: PDFRef): string => `${ref.objectNumber} ${ref.generationNumber} R`
const refOf = (ref: { objectNumber: number; generation: number }) =>
  PDFRef.of(ref.objectNumber, ref.generation)

// ---------------------------------------------------------------------------------------------
// Hooks

/** A field's Acrobat format, keystroke and validate scripts (`/AA /F`, `/K`, `/V`; `FA-f`). */
export interface OwnedFormFormatActions {
  format?: string
  keystroke?: string
  validate?: string
}

/** A field's value for export (`FA-j`): the field's `/V` and, per widget, what it shows. */
export interface OwnedFormResolvedValue {
  value: PdfFormValue | null
  /** Per widget id, the value its appearance shows (page-dependent links); else `value`. */
  widgets?: ReadonlyMap<string, PdfFormValue | null>
}

/** What a hook writing PDF objects may use. */
export interface OwnedFormWriteContext {
  doc: PDFDocument
  /** The written page of a document page id, or null when it is not exported. */
  pageOf(pageId: string): PDFPage | null
  /** The written field object of a field id, or null when it is not written. */
  fieldRefOf(fieldId: string): PDFRef | null
}

/**
 * The parts later packages add to an owned form's export. Every hook is optional; absent, the
 * export writes the saved Tab order, the document's values as saved, no scripts, no `/CO` and no
 * button action. Hooks are not asked for fields written as the file had them (FA19).
 */
export interface OwnedFormExportHooks {
  /** `FA-f`: the text shown for a value in appearances (FA27); default the value as is. */
  formatValue?: FormValueFormatter
  /** `FA-f`: the field's `/AA /F`, `/K`, `/V` scripts; null or absent: none. */
  formatActions?: (field: PdfFormFieldRecord) => OwnedFormFormatActions | null
  /** `FA-g`: the field's `/AA /C` calculation script; null or absent: none. */
  calculationScript?: (field: PdfFormFieldRecord, form: PdfOwnedForm) => string | null
  /** `FA-g`: field ids in calculation order (`/CO`; ids not written are left out). */
  calculationOrder?: (form: PdfOwnedForm) => readonly string[] | null
  /** `FA-h`: a page's widget ids in `/Annots` order; default `form.tabOrder[pageId]`. */
  pageWidgetOrder?: (pageId: string, form: PdfOwnedForm) => readonly string[]
  /**
   * `FA-j`: the value to export; `saved` is the document's (`records.formValues`, else the
   * default, else the kind's empty value).
   */
  resolvedValue?: (
    field: PdfFormFieldRecord,
    saved: PdfFormValue | null,
  ) => OwnedFormResolvedValue | null
  /** `FA-k`: a push button widget's `/A`; null or absent: none. */
  buttonAction?: (
    field: PdfFormFieldRecord,
    widget: PdfFormWidgetRecord,
    context: OwnedFormWriteContext,
  ) => PDFObject | null
  /** `FA-k`: `/SigFlags` when signature fields are written; default 1 (SignaturesExist). */
  sigFlags?: (form: PdfOwnedForm) => number
}

// ---------------------------------------------------------------------------------------------
// Step 1: the source

/** What `prepareOwnedFormSource` chose on the source. */
export interface OwnedFormSourcePlan {
  /** Fields written as the file had them (FA19), by field id: the source objects. */
  passThrough: ReadonlyMap<string, { field: PDFRef; widgets: ReadonlyMap<string, PDFRef> }>
  /** The source `/DR /Font` entries (kept fields' `/DA` may name them). */
  sourceFonts: readonly [PDFName, PDFObject][]
}

/** Field attributes a terminal field may inherit (ISO 32000-1, 12.7.3.1). */
const INHERITED = ['FT', 'Ff', 'V', 'DV', 'DA', 'Q', 'MaxLen'] as const

const isWidgetDict = (dict: PDFDict): boolean => dict.get(N('Subtype')) === N('Widget')

/**
 * Prepares `original` (the export's own load of the source) for an owned form: see the module
 * notes. `exportedPageIds` are the document pages written. Run before pages are copied.
 */
export function prepareOwnedFormSource(
  original: PDFDocument,
  document: Pick<PdfDocument, 'pages' | 'records'>,
  exportedPageIds: ReadonlySet<string>,
): OwnedFormSourcePlan {
  const form = document.records.form
  const { context } = original
  const acroEntry = original.catalog.get(N('AcroForm'))
  const acroForm = original.catalog.lookupMaybe(N('AcroForm'), PDFDict)
  const sourceFonts: [PDFName, PDFObject][] = []
  const drFonts = acroForm?.lookupMaybe(N('DR'), PDFDict)?.lookupMaybe(N('Font'), PDFDict)
  if (drFonts) for (const entry of drFonts.entries()) sourceFonts.push(entry)

  const pages = original.getPages()
  const pageOfWidget = new Map<string, number>()
  pages.forEach((page, index) => {
    for (const entry of page.node.Annots()?.asArray() ?? [])
      if (entry instanceof PDFRef) pageOfWidget.set(refKey(entry), index)
  })
  const docPages = new Map(document.pages.map((page) => [page.id, page]))

  // FA19: the fields that can be written as the file had them.
  const passThrough = new Map<string, { field: PDFRef; widgets: Map<string, PDFRef> }>()
  const used = new Set<string>()
  for (const field of form?.fields ?? []) {
    if (!field.fileRef?.unchanged) continue
    const fieldRef = refOf(field.fileRef)
    if (!(context.lookup(fieldRef) instanceof PDFDict) || used.has(refKey(fieldRef))) continue
    const widgets = new Map<string, PDFRef>()
    const refs: string[] = []
    let ok = field.widgets.length > 0
    for (const widget of field.widgets) {
      const page = docPages.get(widget.pageId)
      const ref = widget.fileRef ? refOf(widget.fileRef) : null
      const dict = ref ? context.lookup(ref) : undefined
      if (
        !page ||
        !ref ||
        !(dict instanceof PDFDict) ||
        !isWidgetDict(dict) ||
        used.has(refKey(ref)) ||
        refs.includes(refKey(ref)) ||
        pageOfWidget.get(refKey(ref)) !== page.sourceIndex ||
        (refKey(ref) !== refKey(fieldRef) && !sameRef(dict.get(N('Parent')), fieldRef))
      ) {
        ok = false
        break
      }
      refs.push(refKey(ref))
      if (exportedPageIds.has(widget.pageId)) widgets.set(widget.id, ref)
    }
    if (!ok) continue
    used.add(refKey(fieldRef))
    for (const key of refs) used.add(key)
    if (widgets.size) passThrough.set(field.id, { field: fieldRef, widgets })
  }

  // Kept fields leave the file's tree with what they inherited, and only their kept widgets.
  for (const { field, widgets } of passThrough.values()) {
    const dict = context.lookup(field) as PDFDict
    for (let parent = dict.lookup(N('Parent')), depth = 0; depth < 32; depth++) {
      if (!(parent instanceof PDFDict)) break
      for (const key of INHERITED)
        if (!dict.has(N(key)) && parent.has(N(key)))
          dict.set(N(key), parent.get(N(key)) as PDFObject)
      parent = parent.lookup(N('Parent'))
    }
    dict.delete(N('Parent'))
    const kids = dict.lookup(N('Kids'))
    if (kids instanceof PDFArray) dict.set(N('Kids'), context.obj([...widgets.values()]))
  }

  // Every other widget leaves the pages.
  const kept = new Set<string>()
  for (const { widgets } of passThrough.values())
    for (const ref of widgets.values()) kept.add(refKey(ref))
  const gone = new Set<PDFRef>()
  for (const page of pages) {
    const annots = page.node.Annots()
    if (!annots) continue
    const entries = annots.asArray()
    const keep = entries.filter((entry) => {
      const dict = entry instanceof PDFRef ? context.lookup(entry) : entry
      if (!(dict instanceof PDFDict) || !isWidgetDict(dict)) return true
      if (entry instanceof PDFRef && kept.has(refKey(entry))) return true
      if (entry instanceof PDFRef) gone.add(entry)
      return false
    })
    if (keep.length === entries.length) continue
    if (keep.length) page.node.set(N('Annots'), context.obj(keep))
    else page.node.delete(N('Annots'))
  }

  // The file's form leaves the file: its tree, the widgets taken off, their appearances.
  const keptFields = new Set([...passThrough.values()].map(({ field }) => refKey(field)))
  const visit = (entry: PDFObject | undefined, depth: number) => {
    if (!(entry instanceof PDFRef) || depth > 32 || gone.has(entry)) return
    if (keptFields.has(refKey(entry)) || kept.has(refKey(entry))) return
    gone.add(entry)
    const dict = context.lookup(entry)
    const kids = dict instanceof PDFDict ? dict.lookup(N('Kids')) : undefined
    if (kids instanceof PDFArray) for (const kid of kids.asArray()) visit(kid, depth + 1)
  }
  const fields = acroForm?.lookup(N('Fields'))
  if (fields instanceof PDFArray) for (const field of fields.asArray()) visit(field, 0)
  const streams = new Set<PDFRef>()
  for (const ref of gone) {
    const dict = context.lookup(ref)
    const ap = dict instanceof PDFDict ? dict.lookup(N('AP')) : undefined
    if (!(ap instanceof PDFDict)) continue
    for (const [, value] of ap.entries()) {
      if (value instanceof PDFRef) streams.add(value)
      const states = value instanceof PDFRef ? context.lookup(value) : value
      if (states instanceof PDFDict && !states.has(N('Subtype')))
        for (const [, state] of states.entries()) if (state instanceof PDFRef) streams.add(state)
    }
  }
  for (const ref of [...gone, ...streams]) context.delete(ref)
  if (acroEntry instanceof PDFRef) context.delete(acroEntry)
  original.catalog.delete(N('AcroForm'))
  return { passThrough, sourceFonts }
}

const sameRef = (value: PDFObject | undefined, ref: PDFRef): boolean =>
  value instanceof PDFRef && refKey(value) === refKey(ref)

// ---------------------------------------------------------------------------------------------
// Step 2: the written file

export interface OwnedFormWriteInput {
  mode: PdfExportMode
  /** The exported document pages, in the written file's page order. */
  pages: readonly PdfPage[]
  fontOf: ExportFontOf
  /** With Auxx data: `/AuxxId` (the widget record's id) on every widget. */
  auxx: boolean
  /** A source object as the written file has it: itself, or its copy for copied pages. */
  carry: (object: PDFObject) => PDFObject
  hooks?: OwnedFormExportHooks
  /** Buttons' images embedded in `doc` (`embedFormButtonImages`, FA28); absent: labels only. */
  images?: FormImageProvider
}

// `/Ff` bits (ISO 32000-1 tables 221, 226, 228, 230).
const FF = {
  readOnly: 1 << 0,
  required: 1 << 1,
  noExport: 1 << 2,
  multiline: 1 << 12,
  password: 1 << 13,
  noToggleToOff: 1 << 14,
  radio: 1 << 15,
  pushButton: 1 << 16,
  combo: 1 << 17,
  edit: 1 << 18,
  sort: 1 << 19,
  multiSelect: 1 << 21,
  doNotScroll: 1 << 23,
  comb: 1 << 24,
} as const
/** Annotation `/F` Print. */
const F_PRINT = 1 << 2

const FIELD_TYPES: Readonly<Record<PdfFormFieldRecord['kind'], string>> = {
  text: 'Tx',
  checkbox: 'Btn',
  radio: 'Btn',
  button: 'Btn',
  dropdown: 'Ch',
  listbox: 'Ch',
  signature: 'Sig',
}

const ALIGN_Q = { left: 0, center: 1, right: 2 } as const

/** A field's `/Ff` from its record. */
export function ownedFieldFlags(field: PdfFormFieldRecord): number {
  let ff = 0
  if (field.readOnly) ff |= FF.readOnly
  if (field.required) ff |= FF.required
  if (field.noExport) ff |= FF.noExport
  switch (field.kind) {
    case 'text': {
      const text = field.text
      if (text?.multiline) ff |= FF.multiline
      if (text?.password) ff |= FF.password
      if (text?.scroll === false) ff |= FF.doNotScroll
      if (text?.comb && text.maxLength && !text.multiline && !text.password) ff |= FF.comb
      break
    }
    case 'radio':
      ff |= FF.radio | FF.noToggleToOff
      break
    case 'button':
      ff |= FF.pushButton
      break
    case 'dropdown':
      ff |= FF.combo
      if (field.choice?.editable) ff |= FF.edit
      if (field.choice?.sort) ff |= FF.sort
      break
    case 'listbox':
      if (field.choice?.multiSelect) ff |= FF.multiSelect
      if (field.choice?.sort) ff |= FF.sort
      break
    default:
      break
  }
  return ff
}

/** The value saved for `field`: the document's, else its default, else the kind's empty value. */
function savedValue(field: PdfFormFieldRecord, values: PdfFormValues | undefined) {
  if (values && Object.hasOwn(values, field.name)) return values[field.name]
  return field.defaultValue ?? emptyFormValue(field.kind)
}

/** A value as `/V` (or `/DV`) of `field` with its written `widgets`; undefined: none. */
function valueObject(
  doc: PDFDocument,
  field: PdfFormFieldRecord,
  widgets: readonly PdfFormWidgetRecord[],
  value: PdfFormValue | null,
): PDFObject | undefined {
  if (value === null || !formFieldHasValue(field.kind)) return undefined
  switch (field.kind) {
    case 'text': {
      if (typeof value !== 'string') return undefined
      const max = field.text?.maxLength
      return PDFHexString.fromText(max ? value.slice(0, max) : value)
    }
    case 'checkbox': {
      if (value !== true) return N('Off')
      return N(widgets.find((widget) => widget.onValue)?.onValue || 'Yes')
    }
    case 'radio': {
      const chosen = typeof value === 'object' && !Array.isArray(value) ? value.radio : null
      return chosen && widgets.some((widget) => widget.onValue === chosen) ? N(chosen) : N('Off')
    }
    case 'dropdown':
      return typeof value === 'string' && value ? PDFHexString.fromText(value) : undefined
    case 'listbox': {
      const chosen = choicesOf(field, value)
      if (!chosen.length) return undefined
      if (chosen.length === 1) return PDFHexString.fromText(chosen[0])
      return doc.context.obj(chosen.map((item) => PDFHexString.fromText(item)))
    }
    default:
      return undefined
  }
}

/** A list box's chosen export values in the options' order (one unless multi-select). */
function choicesOf(field: PdfFormFieldRecord, value: PdfFormValue): string[] {
  const wanted = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : []
  const options = field.choice?.options ?? []
  const chosen = options.map((option) => option.value).filter((item) => wanted.includes(item))
  return field.choice?.multiSelect ? chosen : chosen.slice(0, 1)
}

/** A JavaScript action. */
const jsAction = (doc: PDFDocument, script: string) =>
  doc.context.obj({ S: 'JavaScript', JS: PDFHexString.fromText(script) })

/**
 * Writes the owned form of `document` into `doc` (module notes, step 2). Does nothing for None or
 * a document without `records.form`.
 */
export async function writeOwnedForm(
  doc: PDFDocument,
  document: Pick<PdfDocument, 'records'>,
  plan: OwnedFormSourcePlan,
  input: OwnedFormWriteInput,
): Promise<void> {
  const form = document.records.form
  if (!form || input.mode === 'none') return
  const { context } = doc
  const hooks = input.hooks ?? {}
  const pageIndex = new Map(input.pages.map((page, index) => [page.id, index]))
  const pageOf = (pageId: string): PDFPage | null => {
    const index = pageIndex.get(pageId)
    return index === undefined ? null : doc.getPage(index)
  }
  let usesInter = false
  const provider = standardFormFonts(doc, () => input.fontOf('regular', 'inter'))
  const fonts: FormFontProvider = (font) => {
    if (font === 'inter') usesInter = true
    return provider(font)
  }
  const values = document.records.formValues

  // Non-terminal fields of dotted names, by their full name.
  const top: PDFRef[] = []
  const nodes = new Map<string, { dict: PDFDict; ref: PDFRef; kids: PDFRef[] }>()
  const parentOf = (name: string): PDFRef | null => {
    const parts = name.split('.')
    let parent: { dict: PDFDict; ref: PDFRef; kids: PDFRef[] } | null = null
    for (let i = 1; i < parts.length; i++) {
      const prefix = parts.slice(0, i).join('.')
      let node = nodes.get(prefix)
      if (!node) {
        const dict = context.obj({ T: PDFHexString.fromText(parts[i - 1]) }) as PDFDict
        node = { dict, ref: context.register(dict), kids: [] }
        nodes.set(prefix, node)
        if (parent) {
          dict.set(N('Parent'), parent.ref)
          parent.kids.push(node.ref)
        } else top.push(node.ref)
      }
      parent = node
    }
    return parent?.ref ?? null
  }
  const attach = (name: string, ref: PDFRef, dict: PDFDict) => {
    const parent = parentOf(name)
    const partial = name.split('.').at(-1) as string
    const t = dict.lookup(N('T'))
    const current = t instanceof PDFString || t instanceof PDFHexString ? t.decodeText() : null
    if (current !== partial) dict.set(N('T'), PDFHexString.fromText(partial))
    if (parent) {
      dict.set(N('Parent'), parent)
      const prefix = name.split('.').slice(0, -1).join('.')
      nodes.get(prefix)?.kids.push(ref)
    } else top.push(ref)
  }

  const fieldRefs = new Map<string, PDFRef>()
  const widgetRefs = new Map<string, PDFRef>()
  const widgetPage = new Map<string, string>()
  const passValues: PdfFormValues = {}
  const writeContext: OwnedFormWriteContext = {
    doc,
    pageOf,
    fieldRefOf: (id) => fieldRefs.get(id) ?? null,
  }
  let signature = false
  const later: (() => void)[] = []

  for (const field of form.fields) {
    const shown = field.widgets.filter((widget) => pageIndex.has(widget.pageId))
    if (!shown.length) continue
    const saved = savedValue(field, values)
    const resolved = hooks.resolvedValue?.(field, saved) ?? { value: saved }
    if (field.kind === 'signature') signature = true

    // FA19: the file's objects.
    const pass = plan.passThrough.get(field.id)
    if (pass) {
      const ref = input.carry(pass.field)
      const dict = ref instanceof PDFRef ? context.lookup(ref) : undefined
      if (ref instanceof PDFRef && dict instanceof PDFDict) {
        attach(field.name, ref, dict)
        fieldRefs.set(field.id, ref)
        for (const [id, source] of pass.widgets) {
          const widgetRef = input.carry(source)
          if (!(widgetRef instanceof PDFRef)) continue
          widgetRefs.set(id, widgetRef)
          widgetPage.set(id, field.widgets.find((w) => w.id === id)?.pageId ?? '')
          const widgetDict = context.lookup(widgetRef)
          if (input.auxx && widgetDict instanceof PDFDict) markAuxxAnnotations([widgetDict], id)
        }
        if (formFieldHasValue(field.kind) && resolved.value !== null)
          passValues[field.name] = resolved.value
        continue
      }
    }

    const ff = ownedFieldFlags(field)
    const first = shown[0]
    const dict = context.obj({ FT: N(FIELD_TYPES[field.kind]) }) as PDFDict
    if (ff) dict.set(N('Ff'), PDFNumber.of(ff))
    if (field.tooltip) dict.set(N('TU'), PDFHexString.fromText(field.tooltip))
    const da = formWidgetDa(first.style)
    if (field.kind !== 'signature') dict.set(N('DA'), PDFString.of(da))
    if (field.kind === 'text' || field.kind === 'dropdown' || field.kind === 'listbox')
      dict.set(N('Q'), PDFNumber.of(ALIGN_Q[field.text?.align ?? 'left']))
    if (field.kind === 'text' && field.text?.maxLength)
      dict.set(N('MaxLen'), PDFNumber.of(field.text.maxLength))
    if (field.choice && (field.kind === 'dropdown' || field.kind === 'listbox'))
      dict.set(
        N('Opt'),
        context.obj(
          field.choice.options.map((option) =>
            option.label === option.value
              ? PDFHexString.fromText(option.value)
              : context.obj([
                  PDFHexString.fromText(option.value),
                  PDFHexString.fromText(option.label),
                ]),
          ),
        ),
      )
    const v = valueObject(doc, field, shown, resolved.value)
    if (v) dict.set(N('V'), v)
    const dv = field.defaultValue ? valueObject(doc, field, shown, field.defaultValue) : undefined
    if (dv) dict.set(N('DV'), dv)
    if (field.kind === 'listbox' && resolved.value !== null) {
      const chosen = choicesOf(field, resolved.value)
      const options = field.choice?.options ?? []
      if (chosen.length)
        dict.set(
          N('I'),
          context.obj(chosen.map((item) => options.findIndex((option) => option.value === item))),
        )
    }
    const aa = context.obj({}) as PDFDict
    const format = field.kind === 'text' ? hooks.formatActions?.(field) : null
    if (format?.format) aa.set(N('F'), jsAction(doc, format.format))
    if (format?.keystroke) aa.set(N('K'), jsAction(doc, format.keystroke))
    if (format?.validate) aa.set(N('V'), jsAction(doc, format.validate))
    const calculation = hooks.calculationScript?.(field, form)
    if (calculation) aa.set(N('C'), jsAction(doc, calculation))
    if (aa.entries().length) dict.set(N('AA'), aa)
    const ref = context.register(dict)
    attach(field.name, ref, dict)
    fieldRefs.set(field.id, ref)

    const kids: PDFRef[] = []
    for (const widget of shown) {
      const page = pageOf(widget.pageId) as PDFPage
      const space = pageSpace(pdfLibPageFrame(page))
      const display = resolved.widgets?.get(widget.id) ?? resolved.value
      const appearance = await writeFormWidgetAppearance(doc, field, widget, display, {
        fonts,
        ...(hooks.formatValue ? { formatValue: hooks.formatValue } : {}),
        ...(input.images ? { images: input.images } : {}),
      })
      const widgetDict = context.obj({
        Type: 'Annot',
        Subtype: 'Widget',
        Rect: space.rectOf(widget.box),
        P: page.ref,
        F: F_PRINT,
        Parent: ref,
        MK: formWidgetMk(doc, field, widget),
        BS: formWidgetBs(doc, widget),
        AP: appearance.ap,
      }) as PDFDict
      if (field.kind !== 'signature')
        widgetDict.set(N('DA'), PDFString.of(formWidgetDa(widget.style)))
      if (appearance.state) widgetDict.set(N('AS'), N(appearance.state))
      if (input.auxx) markAuxxAnnotations([widgetDict], widget.id)
      const widgetRef = context.register(widgetDict)
      kids.push(widgetRef)
      widgetRefs.set(widget.id, widgetRef)
      widgetPage.set(widget.id, widget.pageId)
      page.node.addAnnot(widgetRef)
      if (field.kind === 'button' && hooks.buttonAction)
        later.push(() => {
          const action = hooks.buttonAction?.(field, widget, writeContext)
          if (action) widgetDict.set(N('A'), action)
        })
    }
    dict.set(N('Kids'), context.obj(kids))
  }
  if (!top.length) return
  for (const node of nodes.values()) node.dict.set(N('Kids'), context.obj(node.kids))
  // Button actions may name any written field or page.
  for (const run of later) run()

  // `/Annots` in Tab order, `/Tabs /S`.
  const byPage = new Map<string, string[]>()
  for (const [id, pageId] of widgetPage) {
    const list = byPage.get(pageId)
    if (list) list.push(id)
    else byPage.set(pageId, [id])
  }
  for (const [pageId, ids] of byPage) {
    const page = pageOf(pageId)
    if (!page) continue
    const order = hooks.pageWidgetOrder?.(pageId, form) ?? form.tabOrder[pageId] ?? []
    orderPageWidgets(
      page,
      ids.map((id) => widgetRefs.get(id) as PDFRef),
      order.map((id) => widgetRefs.get(id)),
    )
    page.node.set(N('Tabs'), N('S'))
  }

  // `/AcroForm`.
  const fontDict = context.obj({}) as PDFDict
  for (const [name, font] of plan.sourceFonts) fontDict.set(name, input.carry(font))
  for (const face of ['helvetica', 'times', 'courier'] as const) {
    const font = await fonts(face)
    if (font) fontDict.set(N(FORM_FONT_RESOURCES[face]), font.ref)
  }
  if (usesInter || form.fields.some((f) => f.widgets.some((w) => w.style.font === 'inter'))) {
    const inter = await provider('inter')
    if (inter) fontDict.set(N(FORM_FONT_RESOURCES.inter), inter.ref)
  }
  const acroForm = context.obj({
    Fields: top,
    DR: { Font: fontDict },
    DA: PDFString.of('/Helv 0 Tf 0 g'),
  }) as PDFDict
  const order = hooks.calculationOrder?.(form)
  const co = (order ?? []).map((id) => fieldRefs.get(id)).filter((ref) => !!ref) as PDFRef[]
  if (co.length) acroForm.set(N('CO'), context.obj(co))
  if (signature) acroForm.set(N('SigFlags'), PDFNumber.of(hooks.sigFlags?.(form) ?? 1))
  doc.catalog.set(N('AcroForm'), context.register(acroForm))

  // FA19: a document value that differs from the file's, written into the kept field.
  await writeChangedFormValues(doc, passValues, input.fontOf)
  if (input.mode === 'flattened') flattenFormWidgets(doc)
}

/**
 * Puts `widgets` (all on `page`) in the order of `order` in the slots they take in `/Annots`;
 * widgets `order` does not list follow in their place.
 */
function orderPageWidgets(
  page: PDFPage,
  widgets: readonly PDFRef[],
  order: readonly (PDFRef | undefined)[],
): void {
  const annots = page.node.Annots()
  if (!annots) return
  const mine = new Set(widgets.map(refKey))
  const rank = new Map<string, number>()
  order.forEach((ref, index) => {
    if (ref && !rank.has(refKey(ref))) rank.set(refKey(ref), index)
  })
  const slots: number[] = []
  const placed: PDFRef[] = []
  annots.asArray().forEach((entry, index) => {
    if (entry instanceof PDFRef && mine.has(refKey(entry))) {
      slots.push(index)
      placed.push(entry)
    }
  })
  const sorted = placed
    .map((ref, index) => ({ ref, index, rank: rank.get(refKey(ref)) ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
  slots.forEach((slot, i) => {
    annots.set(slot, sorted[i].ref)
  })
}
