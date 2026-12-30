/**
 * The form field reader (`FORM-a`): the AcroForm of a PDF read with pdf-lib into plain,
 * serializable data (structured-cloneable, JSON-safe), one `PdfFormField` per fully qualified name
 * (F4). Nothing here knows the PDF document model; this module only describes what the file says.
 * The fields are derived, never saved: the PDF app reads them per source
 * (`src/pdf/forms/field-cache.ts`).
 *
 * - **Tree:** `/AcroForm /Fields` is walked down `/Kids` (cycles and depth guarded). A node whose
 *   kids carry `/T` is a non-terminal field; a terminal field's kids without `/T` are its widgets,
 *   and a terminal field with no kids is its own widget (as pdf-lib reads it). `/FT`, `/Ff`, `/V`,
 *   `/DV`, `/DA`, `/Q` and `/MaxLen` are inherited from the ancestors.
 * - **Names** are the partial names (`/T`) joined with dots; a node without `/T` takes its parent's.
 *   Fields that end with the same name are one field (their widgets share one value, F4).
 * - **Widgets** are only the ones a page lists in `/Annots` (pdf.js draws no others), in page mm
 *   (`./page-geometry`) with the frame pdf.js reads (crop box clipped to the media box, and
 *   `UserUnit`), so they land where pdf.js draws them. `rotation` is the widget's `/MK /R`.
 * - **Values:** `/V` and `/DV` as a string (text, dropdown, radio), a boolean (checkbox) or the
 *   selected strings (list box); null when absent. Radio and checkbox `/Opt` export values are
 *   applied to the on states the way pdf-lib reads them (by widget order).
 * - **F11:** `hasScripts` is true when any field or widget has `/AA` or a JavaScript `/A`, or the
 *   form has a calculation order (`/CO`); `isXfa` when the form has `/XFA` and no fields.
 * - **Scripts (form authoring, FA26):** a terminal field's own and its widgets' `/AA` actions by
 *   trigger (`C` calculate, `K`, `F`, `V`, `E` …) and a JavaScript `/A` as `A`, each the JavaScript
 *   text (`''` for an action that is no JavaScript), so the app can recognize the calculations it
 *   can run; `/CO` as the calculated fields' names (`calculationOrder`); `strayScripts` when a
 *   script sits on a node that is no terminal field or widget.
 *
 * Runs in the annotations worker (`./annotations-worker`, `readPdfFormFieldsInWorker`). pdf-lib
 * is loaded on first use.
 */
import type { PDFArray, PDFDict, PDFDocument, PDFObject } from 'pdf-lib'
import { pageFrameOf } from './annotations'
import {
  type PdfBox,
  type PdfPageFrame,
  type PdfRotation,
  normalizeRotation,
  userSpaceToPageMm,
} from './page-geometry'

/** What kind of field (`/FT` with its `/Ff` flags). */
export type PdfFormFieldKind =
  | 'text'
  | 'checkbox'
  | 'radio'
  | 'dropdown'
  | 'listbox'
  | 'signature'
  | 'button'

/**
 * A field's value as the file says it: text, dropdown and radio a string (a radio's export
 * value), checkbox a boolean, list box the selected export values; null when absent (or `Off`).
 */
export type PdfFormFieldValue = string | boolean | string[] | null

/** One choice of a dropdown or list box (`/Opt`). */
export interface PdfFormFieldOption {
  exportValue: string
  label: string
}

/** Text alignment of a widget (`/Q`). */
export type PdfFormFieldAlign = 'left' | 'center' | 'right'

/** One widget (the field's box on a page). */
export interface PdfFormWidget {
  /** The page of the source file, from 0. */
  sourceIndex: number
  /** Its position in the page's `/Annots` (the page's widget order, for Tab). */
  annotIndex: number
  /** `/Rect`, normalized, in page mm. */
  rectMm: PdfBox
  /** `/MK /R`, the widget's own rotation (0 when absent). */
  rotation: PdfRotation
  /** A checkbox's or radio button's export value when on (its `/AP /N` state, or `/Opt`). */
  onValue?: string
  /** The font size of `/DA` in pt (widget, field, then form); 0 is auto size. */
  fontSizePt: number
  /** The font resource name of `/DA` (`Helv`), or null. */
  fontName: string | null
  /** `/Q` (widget, field, then form). */
  align: PdfFormFieldAlign
  /** `/F` Hidden or NoView: pdf.js does not draw it, so it is not filled. */
  hidden: boolean
  /** The text color of `/DA` (`g`, `rg` or `k`) as `#rrggbb`; absent: black. */
  textColor?: string
  /** `/MK /BC` as `#rrggbb`; absent (or an empty array): no border. */
  borderColor?: string
  /** `/MK /BG` as `#rrggbb`; absent (or an empty array): transparent. */
  fillColor?: string
  /** `/BS /W`, else the third number of `/Border`, pt; absent: neither says (1 pt by default). */
  borderWidthPt?: number
  /** `/BS /S`: solid, dashed, beveled, inset or underline; absent: solid. */
  borderStyle?: PdfFormBorderStyleName
  /** `/MK /CA`: a push button's caption, or a checkbox's or radio button's ZapfDingbats mark. */
  caption?: string
  /** A push button's action, when it is one Auxx runs (FA28); absent: none or another. */
  action?: PdfFormWidgetAction
  /**
   * The widget's indirect object when `/Annots` or `/Kids` lists it by reference (form authoring,
   * FA19: an adopted, untouched widget is written back as the file's object).
   */
  ref?: PdfObjectRef
  /**
   * `/AuxxId`: the widget record's id when Auxx PDF wrote it (form authoring, `FA-c`: a reopened
   * owned form is matched to the file's widgets by it).
   */
  auxxId?: string
}

/**
 * A push button's action (`/A`, form authoring FA28, `FA-k`): Reset form (`/ResetForm`), Print (the
 * named action), a URI, or Go to a page of the file (`/GoTo` with an explicit destination).
 */
export type PdfFormWidgetAction =
  | { kind: 'reset' }
  | { kind: 'print' }
  | { kind: 'uri'; uri: string }
  | { kind: 'goto'; pageIndex: number }

/** A widget's border style (`/BS /S` S, D, B, I, U). */
export type PdfFormBorderStyleName = 'solid' | 'dashed' | 'beveled' | 'inset' | 'underline'

/** An indirect object of the file (`12 0 R`). */
export interface PdfObjectRef {
  objectNumber: number
  generation: number
}

/**
 * A field's JavaScript of `/AA` (form authoring, FA27 and FA26): `/F` format, `/K` keystroke,
 * `/V` validate and `/C` calculate, as the file writes them; absent when it has none.
 */
export interface PdfFormFieldActions {
  format?: string
  keystroke?: string
  validate?: string
  calculate?: string
}

/** One field by its full name. */
export interface PdfFormField {
  /** The fully qualified name (`parent.child`), the key of its value (F4). */
  name: string
  kind: PdfFormFieldKind
  /** `/Ff` bit 1. */
  readOnly: boolean
  /** `/Ff` bit 2. */
  required: boolean
  /** `/V`. */
  value: PdfFormFieldValue
  /** `/DV`. */
  defaultValue: PdfFormFieldValue
  /** `/Opt` of a dropdown or list box. */
  options?: PdfFormFieldOption[]
  /** Text fields. */
  multiline?: boolean
  maxLength?: number | null
  comb?: boolean
  password?: boolean
  /** A dropdown that also takes typed text (`/Ff` Edit). */
  editable?: boolean
  /** A list box with more than one choice (`/Ff` MultiSelect). */
  multiSelect?: boolean
  /** Its widgets on pages, in field order. */
  widgets: PdfFormWidget[]
  /** `/AA` JavaScript of the terminal field (else its first widget), for formats (FA27). */
  actions?: PdfFormFieldActions
  /**
   * The terminal field's indirect object (the first one when several terminal fields share the
   * name), when the tree lists it by reference (form authoring, FA19).
   */
  ref?: PdfObjectRef
  /**
   * The field's and its widgets' actions by `/AA` trigger (`C` is the calculation), and a
   * JavaScript `/A` as `A`: the JavaScript text, `''` for an action that is none; absent without
   * any (FA26).
   */
  scripts?: { [trigger: string]: string }
}

/** What `readPdfFormFields` returns. */
export interface PdfFormFields {
  pageCount: number
  /** Every field with a full name, in tree order (signature and push buttons included). */
  fields: PdfFormField[]
  /** F11: field or widget `/AA` or JavaScript `/A`, or a `/CO` calculation order. */
  hasScripts: boolean
  /** F11: an XFA form with no AcroForm fields. */
  isXfa: boolean
  /** `/CO`: the calculated fields' names in the file's calculation order (FA26); absent without. */
  calculationOrder?: string[]
  /** Scripts on a node that is no terminal field or widget (they belong to no one field). */
  strayScripts?: boolean
  /** The file is encrypted: values may not read and the file cannot be written (B11). */
  encrypted: boolean
}

/** Refusal of bytes pdf-lib cannot read. */
export const PDF_FORM_FIELDS_UNREADABLE_REASON = 'This file could not be read as a PDF.'

/** No form: what a file without `/AcroForm` reads as. */
export const NO_PDF_FORM_FIELDS: PdfFormFields = Object.freeze({
  pageCount: 0,
  fields: [],
  hasScripts: false,
  isXfa: false,
  encrypted: false,
}) as PdfFormFields

type PdfLib = typeof import('pdf-lib')

let pdfLibPromise: Promise<PdfLib> | undefined
const loadPdfLib = (): Promise<PdfLib> => {
  pdfLibPromise ??= import('pdf-lib').catch((error: unknown) => {
    pdfLibPromise = undefined
    throw error
  })
  return pdfLibPromise
}

/** Depth to which the field tree is followed. */
const MAX_DEPTH = 32

// `/Ff` bits (ISO 32000-1 tables 221, 226, 228, 230).
const FF_READ_ONLY = 1 << 0
const FF_REQUIRED = 1 << 1
const FF_MULTILINE = 1 << 12
const FF_PASSWORD = 1 << 13
const FF_RADIO = 1 << 15
const FF_PUSH_BUTTON = 1 << 16
const FF_COMBO = 1 << 17
const FF_EDIT = 1 << 18
const FF_MULTI_SELECT = 1 << 21
const FF_COMB = 1 << 24
// Annotation `/F` bits: Hidden, NoView.
const F_HIDDEN = 1 << 1
const F_NO_VIEW = 1 << 5

/**
 * Reads the form fields of the PDF in `bytes`. Throws an `Error` with
 * `PDF_FORM_FIELDS_UNREADABLE_REASON` when pdf-lib cannot read the file; a field or widget that
 * cannot be read is left out and the rest read on.
 */
export async function readPdfFormFields(bytes: Uint8Array): Promise<PdfFormFields> {
  const lib = await loadPdfLib()
  let doc: PDFDocument
  try {
    doc = await lib.PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    })
  } catch {
    throw new Error(PDF_FORM_FIELDS_UNREADABLE_REASON)
  }
  return readDocumentFormFields(lib, doc)
}

/** Inherited attributes on the way down the field tree. */
interface Inherited {
  name: string
  ft: string | null
  ff: number
  v: PDFObject | undefined
  dv: PDFObject | undefined
  da: string | null
  q: number | null
  maxLen: number | null
}

/** Where a widget dictionary sits: its page and position in `/Annots`. */
interface Placement {
  pageIndex: number
  annotIndex: number
}

/** `readPdfFormFields` on a document already loaded with pdf-lib (`lib` its module). */
export function readDocumentFormFields(lib: PdfLib, doc: PDFDocument): PdfFormFields {
  const N = (name: string) => lib.PDFName.of(name)
  let pages: ReturnType<PDFDocument['getPages']> = []
  try {
    pages = doc.getPages()
  } catch {
    pages = []
  }
  const result: PdfFormFields = {
    pageCount: pages.length,
    fields: [],
    hasScripts: false,
    isXfa: false,
    encrypted: doc.isEncrypted,
  }
  let form: PDFObject | undefined
  try {
    form = doc.catalog.lookup(N('AcroForm'))
  } catch {
    return result
  }
  if (!(form instanceof lib.PDFDict)) return result
  result.strayScripts = false

  const text = (value: PDFObject | undefined): string | null =>
    value instanceof lib.PDFString || value instanceof lib.PDFHexString ? value.decodeText() : null
  const nameOf = (value: PDFObject | undefined): string | null =>
    value instanceof lib.PDFName ? value.decodeText() : null
  const num = (value: PDFObject | undefined): number | null => {
    if (!(value instanceof lib.PDFNumber)) return null
    const n = value.asNumber()
    return Number.isFinite(n) ? n : null
  }
  const lookup = (dict: PDFDict, key: string): PDFObject | undefined => {
    try {
      return dict.lookup(N(key))
    } catch {
      return undefined
    }
  }

  // Pages: frames and where each widget dictionary is listed.
  const frames: PdfPageFrame[] = []
  const pageIndexByRef = new Map<string, number>()
  pages.forEach((page, pageIndex) => {
    if (!pageIndexByRef.has(page.ref.toString())) pageIndexByRef.set(page.ref.toString(), pageIndex)
  })
  /** A push button's `/A` as an action Auxx runs (FA28), or null. */
  const buttonAction = (widget: PDFDict): PdfFormWidgetAction | null => {
    const action = lookup(widget, 'A')
    if (!(action instanceof lib.PDFDict)) return null
    switch (nameOf(lookup(action, 'S'))) {
      case 'ResetForm':
        return { kind: 'reset' }
      case 'Named':
        return nameOf(lookup(action, 'N')) === 'Print' ? { kind: 'print' } : null
      case 'URI': {
        const uri = text(lookup(action, 'URI'))
        return uri?.trim() ? { kind: 'uri', uri } : null
      }
      case 'GoTo': {
        let dest: PDFObject | undefined
        try {
          dest = action.get(N('D'))
        } catch {
          return null
        }
        if (dest instanceof lib.PDFRef) dest = lookupRef(dest)
        if (!(dest instanceof lib.PDFArray) || dest.size() < 1) return null
        const target = dest.get(0)
        if (target instanceof lib.PDFRef) {
          const pageIndex = pageIndexByRef.get(target.toString())
          return pageIndex === undefined ? null : { kind: 'goto', pageIndex }
        }
        const index = num(target)
        return index !== null && Number.isInteger(index) && index >= 0 && index < pages.length
          ? { kind: 'goto', pageIndex: index }
          : null
      }
      default:
        return null
    }
  }
  const lookupRef = (ref: PDFObject): PDFObject | undefined => {
    try {
      return doc.context.lookup(ref)
    } catch {
      return undefined
    }
  }
  const placedByRef = new Map<string, Placement>()
  const placedByDict = new Map<PDFDict, Placement>()
  pages.forEach((page, pageIndex) => {
    try {
      frames[pageIndex] = pageFrameOf(lib, page)
    } catch {
      frames[pageIndex] = { view: [0, 0, 612, 792], userUnit: 1 }
    }
    let annots: PDFObject | undefined
    try {
      annots = page.node.lookup(N('Annots'))
    } catch {
      return
    }
    if (!(annots instanceof lib.PDFArray)) return
    for (let annotIndex = 0; annotIndex < annots.size(); annotIndex++) {
      try {
        const entry = annots.get(annotIndex)
        const dict = annots.lookup(annotIndex)
        const placement = { pageIndex, annotIndex }
        if (entry instanceof lib.PDFRef && !placedByRef.has(entry.toString()))
          placedByRef.set(entry.toString(), placement)
        if (dict instanceof lib.PDFDict && !placedByDict.has(dict))
          placedByDict.set(dict, placement)
      } catch {
        /* an unreadable entry holds no widget */
      }
    }
  })

  const formDa = text(lookup(form, 'DA'))
  const formQ = num(lookup(form, 'Q'))
  const co = lookup(form, 'CO')
  if (co instanceof lib.PDFArray && co.size() > 0) result.hasScripts = true

  const hasScript = (dict: PDFDict) => {
    const aa = lookup(dict, 'AA')
    if (aa instanceof lib.PDFDict && aa.keys().length > 0) return true
    const action = lookup(dict, 'A')
    return action instanceof lib.PDFDict && nameOf(lookup(action, 'S')) === 'JavaScript'
  }
  /** An action's JavaScript (`/JS` string or stream), `''` for an action that is none. */
  const javaScriptOf = (action: PDFObject | undefined): string => {
    if (!(action instanceof lib.PDFDict) || nameOf(lookup(action, 'S')) !== 'JavaScript') return ''
    const js = lookup(action, 'JS')
    return text(js) ?? streamText(js) ?? ''
  }
  /** Adds `dict`'s actions to `scripts` by trigger (the first one of a trigger kept). */
  const collectScripts = (dict: PDFDict, scripts: { [trigger: string]: string }) => {
    const aa = lookup(dict, 'AA')
    if (aa instanceof lib.PDFDict)
      for (const key of aa.keys()) {
        const trigger = key.decodeText()
        if (!Object.hasOwn(scripts, trigger)) scripts[trigger] = javaScriptOf(lookup(aa, trigger))
      }
    const action = lookup(dict, 'A')
    if (
      action instanceof lib.PDFDict &&
      nameOf(lookup(action, 'S')) === 'JavaScript' &&
      !Object.hasOwn(scripts, 'A')
    )
      scripts.A = javaScriptOf(action)
  }
  /** Each terminal field's dictionary with its full name, for `/CO`. */
  const namesByDict = new Map<PDFDict, string>()

  const byName = new Map<string, PdfFormField>()
  const seen = new Set<PDFDict>()

  const refOf = (entry: PDFObject | undefined): PdfObjectRef | undefined =>
    entry instanceof lib.PDFRef
      ? { objectNumber: entry.objectNumber, generation: entry.generationNumber }
      : undefined

  const terminal = (
    entry: PDFObject | undefined,
    dict: PDFDict,
    inherited: Inherited,
    widgetEntries: { entry: PDFObject | undefined; dict: PDFDict }[],
  ) => {
    const { name, ft, ff } = inherited
    if (!name || !ft) return
    let kind: PdfFormFieldKind
    if (ft === 'Tx') kind = 'text'
    else if (ft === 'Sig') kind = 'signature'
    else if (ft === 'Btn')
      kind = ff & FF_PUSH_BUTTON ? 'button' : ff & FF_RADIO ? 'radio' : 'checkbox'
    else if (ft === 'Ch') kind = ff & FF_COMBO ? 'dropdown' : 'listbox'
    else return

    // Radio and checkbox `/Opt`: export values by widget order (pdf-lib's reading).
    const buttonOpt = kind === 'radio' || kind === 'checkbox' ? lookup(dict, 'Opt') : undefined
    const exportValues =
      buttonOpt instanceof lib.PDFArray
        ? Array.from({ length: buttonOpt.size() }, (_, i) => text(buttonOpt.lookup(i)))
        : null

    const widgets: PdfFormWidget[] = []
    // On state → export value, from every widget (also ones no page lists).
    const states = widgetEntries.map(({ dict: widget }) =>
      kind === 'radio' || kind === 'checkbox' ? onState(widget) : null,
    )
    const stateMap = new Map<string, string>()
    states.forEach((state, widgetIndex) => {
      const exported = exportValues?.[widgetIndex] ?? null
      if (state !== null && exported !== null && !stateMap.has(state)) stateMap.set(state, exported)
    })
    widgetEntries.forEach(({ entry: widgetEntry, dict: widget }, widgetIndex) => {
      try {
        if (hasScript(widget)) result.hasScripts = true
        const placement =
          (widgetEntry instanceof lib.PDFRef
            ? placedByRef.get(widgetEntry.toString())
            : undefined) ?? placedByDict.get(widget)
        // A widget no page lists is not drawn by pdf.js; it is not filled either.
        if (!placement) return
        const frame = frames[placement.pageIndex]
        const rect = numbers(lookup(widget, 'Rect'))
        if (!rect || rect.length < 4) return
        const a = userSpaceToPageMm(frame, { x: rect[0], y: rect[1] })
        const b = userSpaceToPageMm(frame, { x: rect[2], y: rect[3] })
        const mk = lookup(widget, 'MK')
        const da = parseDa(text(lookup(widget, 'DA')) ?? inherited.da ?? formDa)
        const q = num(lookup(widget, 'Q')) ?? inherited.q ?? formQ
        const flags = num(lookup(widget, 'F')) ?? 0
        const out: PdfFormWidget = {
          sourceIndex: placement.pageIndex,
          annotIndex: placement.annotIndex,
          rectMm: {
            minX: Math.min(a.x, b.x),
            minY: Math.min(a.y, b.y),
            maxX: Math.max(a.x, b.x),
            maxY: Math.max(a.y, b.y),
          },
          rotation: mk instanceof lib.PDFDict ? normalizeRotation(num(lookup(mk, 'R')) ?? 0) : 0,
          fontSizePt: da.fontSizePt,
          fontName: da.fontName,
          align: q === 1 ? 'center' : q === 2 ? 'right' : 'left',
          hidden: (flags & (F_HIDDEN | F_NO_VIEW)) !== 0,
        }
        const ref = refOf(widgetEntry)
        if (ref) out.ref = ref
        const auxxId = text(lookup(widget, 'AuxxId'))
        if (auxxId) out.auxxId = auxxId
        readWidgetStyle(widget, mk, da.textColor, out)
        const state = states[widgetIndex]
        if (state !== null) out.onValue = exportValues?.[widgetIndex] ?? state
        if (kind === 'button') {
          const action = buttonAction(widget) ?? (widget === dict ? null : buttonAction(dict))
          if (action) out.action = action
        }
        widgets.push(out)
      } catch {
        /* an unreadable widget is left out */
      }
    })

    // Checkboxes of one field with different on states (Acrobat's "Yes"/"No" pairs) choose one
    // of them, as a radio group does: a tick alone could not say which box is ticked.
    if (kind === 'checkbox' && new Set(widgets.map((w) => w.onValue).filter(Boolean)).size > 1)
      kind = 'radio'
    const field: PdfFormField = {
      name,
      kind,
      readOnly: (ff & FF_READ_ONLY) !== 0,
      required: (ff & FF_REQUIRED) !== 0,
      value: null,
      defaultValue: null,
      widgets,
    }
    const fieldRef = refOf(entry)
    if (fieldRef) field.ref = fieldRef
    const actions = fieldActions(dict) ?? fieldActions(widgetEntries[0]?.dict)
    if (actions) field.actions = actions
    namesByDict.set(dict, name)
    const scripts: { [trigger: string]: string } = {}
    for (const scripted of new Set([dict, ...widgetEntries.map((widget) => widget.dict)]))
      try {
        collectScripts(scripted, scripts)
      } catch {
        /* unreadable actions are left out */
      }
    if (Object.keys(scripts).length) field.scripts = scripts
    const valueOf = (raw: PDFObject | undefined): PdfFormFieldValue => {
      switch (kind) {
        case 'text':
          return text(raw) ?? streamText(raw)
        case 'checkbox': {
          const state = nameOf(raw)
          return state === null ? null : state !== 'Off'
        }
        case 'radio': {
          const state = nameOf(raw) ?? text(raw)
          if (state === null || state === 'Off') return null
          return stateMap.get(state) ?? state
        }
        case 'dropdown':
        case 'listbox': {
          const values =
            raw instanceof lib.PDFArray
              ? Array.from({ length: raw.size() }, (_, i) => text(raw.lookup(i))).filter(
                  (v): v is string => v !== null,
                )
              : null
          const single = text(raw)
          if (kind === 'dropdown') return single ?? values?.[0] ?? null
          return values ?? (single !== null ? [single] : null)
        }
        default:
          return null
      }
    }
    field.value = valueOf(inherited.v)
    field.defaultValue = valueOf(inherited.dv)
    if (kind === 'checkbox' && field.value === null) {
      // No `/V`: the widgets' `/AS` says whether it is on.
      const on = widgetEntries.some(({ dict: widget }) => {
        const as = nameOf(lookup(widget, 'AS'))
        return as !== null && as !== 'Off'
      })
      if (widgetEntries.some(({ dict: widget }) => lookup(widget, 'AS') !== undefined))
        field.value = on
    }
    if (kind === 'text') {
      field.multiline = (ff & FF_MULTILINE) !== 0
      field.password = (ff & FF_PASSWORD) !== 0
      field.maxLength =
        inherited.maxLen !== null && inherited.maxLen >= 0 ? Math.floor(inherited.maxLen) : null
      field.comb =
        (ff & FF_COMB) !== 0 &&
        field.maxLength !== null &&
        field.maxLength > 0 &&
        !field.multiline &&
        !field.password
    }
    if (kind === 'dropdown' || kind === 'listbox') {
      field.options = choiceOptions(lookup(dict, 'Opt'))
      if (kind === 'dropdown') field.editable = (ff & FF_EDIT) !== 0
      else field.multiSelect = (ff & FF_MULTI_SELECT) !== 0
    }

    const existing = byName.get(name)
    if (existing) {
      existing.widgets.push(...field.widgets)
      if (field.scripts) existing.scripts = { ...field.scripts, ...existing.scripts }
    } else {
      byName.set(name, field)
      result.fields.push(field)
    }
  }

  const visit = (entry: PDFObject | undefined, dict: PDFDict, parent: Inherited, depth: number) => {
    if (depth > MAX_DEPTH || seen.has(dict)) return
    seen.add(dict)
    const scripted = hasScript(dict)
    if (scripted) result.hasScripts = true
    const partial = text(lookup(dict, 'T'))
    const ff = num(lookup(dict, 'Ff'))
    const inherited: Inherited = {
      name: partial === null ? parent.name : parent.name ? `${parent.name}.${partial}` : partial,
      ft: nameOf(lookup(dict, 'FT')) ?? parent.ft,
      ff: ff ?? parent.ff,
      v: dict.has(N('V')) ? lookup(dict, 'V') : parent.v,
      dv: dict.has(N('DV')) ? lookup(dict, 'DV') : parent.dv,
      da: text(lookup(dict, 'DA')) ?? parent.da,
      q: num(lookup(dict, 'Q')) ?? parent.q,
      maxLen: num(lookup(dict, 'MaxLen')) ?? parent.maxLen,
    }
    const kids = lookup(dict, 'Kids')
    const children: { entry: PDFObject | undefined; dict: PDFDict }[] = []
    if (kids instanceof lib.PDFArray)
      for (let i = 0; i < kids.size(); i++) {
        try {
          const kid = kids.lookup(i)
          if (kid instanceof lib.PDFDict) children.push({ entry: kids.get(i), dict: kid })
        } catch {
          /* an unreadable kid is left out */
        }
      }
    const isField = (kid: PDFDict) => kid.has(N('T'))
    if (children.some((kid) => isField(kid.dict))) {
      if (scripted) result.strayScripts = true
      for (const kid of children)
        if (isField(kid.dict)) visit(kid.entry, kid.dict, inherited, depth + 1)
      return
    }
    terminal(entry, dict, inherited, children.length > 0 ? children : [{ entry, dict }])
  }

  const root: Inherited = {
    name: '',
    ft: null,
    ff: 0,
    v: undefined,
    dv: undefined,
    da: null,
    q: null,
    maxLen: null,
  }
  const fields = lookup(form, 'Fields')
  if (fields instanceof lib.PDFArray)
    for (let i = 0; i < fields.size(); i++) {
      try {
        const field = fields.lookup(i)
        if (field instanceof lib.PDFDict) visit(fields.get(i), field, root, 0)
      } catch {
        /* an unreadable field is left out */
      }
    }

  result.isXfa = form.has(N('XFA')) && result.fields.length === 0
  if (co instanceof lib.PDFArray) {
    const order: string[] = []
    for (let i = 0; i < co.size(); i++) {
      try {
        const dict = co.lookup(i)
        const name = dict instanceof lib.PDFDict ? namesByDict.get(dict) : undefined
        if (name !== undefined && !order.includes(name)) order.push(name)
      } catch {
        /* an unreadable entry names no field */
      }
    }
    result.calculationOrder = order
  }
  return result

  /** An array of numbers, or null when any item is not one. */
  function numbers(value: PDFObject | undefined): number[] | null {
    if (!(value instanceof lib.PDFArray)) return null
    const out: number[] = []
    for (let i = 0; i < value.size(); i++) {
      const n = num(value.lookup(i))
      if (n === null) return null
      out.push(n)
    }
    return out
  }

  /** The widget's colors, border and caption (`/MK`, `/BS`, `/Border`, `/DA`) onto `out`. */
  function readWidgetStyle(
    widget: PDFDict,
    mk: PDFObject | undefined,
    textColor: string | null,
    out: PdfFormWidget,
  ): void {
    if (textColor) out.textColor = textColor
    if (mk instanceof lib.PDFDict) {
      const border = colorOf(lookup(mk, 'BC'))
      if (border) out.borderColor = border
      const fill = colorOf(lookup(mk, 'BG'))
      if (fill) out.fillColor = fill
      const caption = text(lookup(mk, 'CA'))
      if (caption !== null) out.caption = caption
    }
    const bs = lookup(widget, 'BS')
    let width: number | null = null
    if (bs instanceof lib.PDFDict) {
      width = num(lookup(bs, 'W'))
      const style = BORDER_STYLES[nameOf(lookup(bs, 'S')) ?? '']
      if (style) out.borderStyle = style
    }
    if (width === null) {
      const border = numbers(lookup(widget, 'Border'))
      if (border && border.length >= 3) width = border[2]
    }
    if (width !== null && width >= 0) out.borderWidthPt = width
  }

  /** A `/MK` color array (gray, RGB or CMYK, 0 to 1) as `#rrggbb`; null for none or empty. */
  function colorOf(value: PDFObject | undefined): string | null {
    const parts = numbers(value)
    return parts ? colorFromComponents(parts) : null
  }

  /** A widget's on state: the first `/AP /N` state that is not `Off`, else `/AS` if not `Off`. */
  function onState(widget: PDFDict): string | null {
    const ap = lookup(widget, 'AP')
    const normal = ap instanceof lib.PDFDict ? lookup(ap, 'N') : undefined
    if (normal instanceof lib.PDFDict)
      for (const key of normal.keys()) {
        const state = key.decodeText()
        if (state !== 'Off') return state
      }
    const as = nameOf(lookup(widget, 'AS'))
    return as !== null && as !== 'Off' ? as : null
  }

  /** The JavaScript of `/AA /F`, `/K`, `/V` and `/C` on `dict`, or undefined for none. */
  function fieldActions(dict: PDFDict | undefined): PdfFormFieldActions | undefined {
    if (!dict) return undefined
    const aa = lookup(dict, 'AA')
    if (!(aa instanceof lib.PDFDict)) return undefined
    const out: PdfFormFieldActions = {}
    const keys = [
      ['F', 'format'],
      ['K', 'keystroke'],
      ['V', 'validate'],
      ['C', 'calculate'],
    ] as const
    for (const [key, name] of keys) {
      const action = lookup(aa, key)
      if (!(action instanceof lib.PDFDict)) continue
      if (nameOf(lookup(action, 'S')) !== 'JavaScript') continue
      const js = lookup(action, 'JS')
      const script = text(js) ?? streamText(js)
      if (script) out[name] = script
    }
    return Object.keys(out).length ? out : undefined
  }

  /** `/Opt` of a choice field: strings, or `[export, label]` pairs. */
  function choiceOptions(value: PDFObject | undefined): PdfFormFieldOption[] {
    if (!(value instanceof lib.PDFArray)) return []
    const out: PdfFormFieldOption[] = []
    for (let i = 0; i < value.size(); i++) {
      const item = value.lookup(i)
      const single = text(item)
      if (single !== null) {
        out.push({ exportValue: single, label: single })
        continue
      }
      if (item instanceof lib.PDFArray && item.size() >= 2) {
        const pair = item as PDFArray
        const exportValue = text(pair.lookup(0))
        const label = text(pair.lookup(1))
        if (exportValue !== null) out.push({ exportValue, label: label ?? exportValue })
      }
    }
    return out
  }

  /** A text stream's text (a rich text `/V` written as a stream), or null. */
  function streamText(value: PDFObject | undefined): string | null {
    try {
      let bytes: Uint8Array | null = null
      if (value instanceof lib.PDFRawStream) bytes = lib.decodePDFRawStream(value).decode()
      else if (value instanceof lib.PDFStream) bytes = value.getContents()
      if (!bytes) return null
      if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
      return new TextDecoder('utf-8').decode(bytes)
    } catch {
      return null
    }
  }
}

/** `/BS /S` names. */
const BORDER_STYLES: Readonly<Record<string, PdfFormBorderStyleName>> = Object.freeze({
  S: 'solid',
  D: 'dashed',
  B: 'beveled',
  I: 'inset',
  U: 'underline',
})

const hexByte = (unit: number) =>
  Math.round(Math.min(1, Math.max(0, unit)) * 255)
    .toString(16)
    .padStart(2, '0')

/** Gray (1), RGB (3) or CMYK (4) components (0 to 1) as `#rrggbb`; null for any other count. */
export function colorFromComponents(parts: readonly number[]): string | null {
  if (parts.some((part) => !Number.isFinite(part))) return null
  let rgb: number[]
  if (parts.length === 1) rgb = [parts[0], parts[0], parts[0]]
  else if (parts.length === 3) rgb = [...parts]
  else if (parts.length === 4) {
    const [c, m, y, k] = parts
    rgb = [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)]
  } else return null
  return `#${rgb.map(hexByte).join('')}`
}

const DA_NUMBER = '[-+]?(?:\\d+\\.?\\d*|\\.\\d+)'
const DA_FONT = /\/([^\s/[\]()<>{}%]+)\s+([-+]?(?:\d+\.?\d*|\.\d+))\s+Tf\b/g
const DA_COLOR = new RegExp(
  `(?:^|\\s)((?:${DA_NUMBER}\\s+){0,3}${DA_NUMBER})\\s+(g|rg|k)(?=\\s|$)`,
  'g',
)

/**
 * The font name, size and text color of a `/DA` string (`/Helv 12 Tf 0 g`); size 0 (auto) and no
 * color when absent.
 */
export function parseDa(da: string | null): {
  fontName: string | null
  fontSizePt: number
  textColor: string | null
} {
  if (!da) return { fontName: null, fontSizePt: 0, textColor: null }
  let textColor: string | null = null
  for (const match of da.matchAll(DA_COLOR)) {
    const parts = match[1].trim().split(/\s+/).map(Number)
    const wanted = match[2] === 'g' ? 1 : match[2] === 'rg' ? 3 : 4
    if (parts.length >= wanted) textColor = colorFromComponents(parts.slice(-wanted))
  }
  const last = [...da.matchAll(DA_FONT)].at(-1)
  if (!last) return { fontName: null, fontSizePt: 0, textColor }
  const size = Number(last[2])
  return {
    fontName: last[1],
    fontSizePt: Number.isFinite(size) && size > 0 ? size : 0,
    textColor,
  }
}
