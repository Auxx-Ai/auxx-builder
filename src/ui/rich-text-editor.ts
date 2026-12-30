/**
 * The rich text editing surface: a ProseMirror `EditorView` on the run model's schema
 * (`rich-text-prosemirror.ts`), drawn in the bundled `@fontsource` faces at the canvas's sizes and
 * line spacing, so it breaks lines where the canvas layout (`layoutRichText`) does. Loaded lazily
 * by `RichTextField` at the first edit: nothing here may be imported statically by app code
 * (ProseMirror stays out of the first chunk).
 *
 * Marks save overrides only; the resolved look of every text node and paragraph is drawn by
 * decorations against the whole-text defaults, so "not bold in a bold box" draws regular.
 *
 * Paste (`handlePaste`): HTML is cleaned by `htmlToRichText` (Word, Google Docs, web pages, the
 * editor's own copies) and normalized against the defaults; ⇧⌘/Ctrl V pastes the plain text with
 * the cursor's formatting, one paragraph per line.
 *
 * Owner features: `features` turns on all caps (its key, ⇧⌘/Ctrl K, and in paste) and lettered
 * lists in paste, which the PDF's saved data refuses; `normalize` replaces the run model's
 * normalization (the design's `normalizeDesignRichText`, which keeps reference runs); `references`
 * makes parameter references chips: `[` or Ctrl+Space opens the host's picker over the typed query
 * (the badge editors' picker core, `badge-core.ts`), each chip's look is the host's (`onChips`,
 * drawn into the node views' hosts), and the handle inserts, replaces and removes them.
 */
import { DOMSerializer, Fragment, type Node, Slice } from 'prosemirror-model'
import { type Command, EditorState, Plugin, TextSelection } from 'prosemirror-state'
import { Decoration, DecorationSet, EditorView, type NodeView } from 'prosemirror-view'
import { redo, undo } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { ANNOTATION_TEXT } from '../config/editor-policy'
import type { TextFamily } from '../geometry/text-fonts'
import type { ParameterTextReference } from '../model/parameter-text'
import {
  listMarkerRun,
  listMarkers,
  normalizeRichText,
  type RichListKind,
  type RichReferenceRun,
  type RichRun,
  type RichScript,
  type RichText,
  type RichTextDefaults,
} from '../model/rich-text'
import { createBadgePicker, createBadgeViews, type PickerReport } from './formula-field/badge-core'
import type { BadgePickerKey } from './formula-field/badge-picker'
import { ensureRichTextFaces, richTextSurfaceFontFamily } from './rich-text-faces'
import {
  insertSymbol,
  type RichFlagKey,
  toggleCaps,
  type RichParagraphValues,
  type RichTextFormat,
  readFormat,
  richTextKeymaps,
  setParagraphValues,
  setRunValue,
  shiftListLevel,
  toggleList,
  toggleRunFlag,
  toggleScript,
} from './rich-text-commands'
import { htmlToRichText } from './rich-text-html'
import {
  docFromRichText,
  type RichMarkKey,
  type RichParagraphAttrs,
  type RichReferenceAttrs,
  rawRichTextOfDoc,
  referenceNode,
  referenceOfRun,
  richTextSchema,
} from './rich-text-prosemirror'

/**
 * The CSS family list of a bundled family's faces on the surface (registered once), with the
 * symbol face before the generic one, so ⌀ ≤ ≥ ∠ ℄ ✓ show in the face the canvas draws them in.
 */
export const surfaceFontFamily = (family: TextFamily): string => richTextSurfaceFontFamily(family)

const SURFACE_CSS = `
.auxx-rich-text { white-space: pre-wrap; overflow-wrap: break-word; word-wrap: break-word;
  font-variant-ligatures: none; font-feature-settings: "liga" 0; font-kerning: normal; tab-size: 4;
  outline: none; cursor: text; }
.auxx-rich-text p { margin: 0; position: relative; }
.auxx-rich-text .auxx-rich-text-marker { position: absolute; left: 0; top: 0; text-align: right;
  white-space: nowrap; user-select: none; pointer-events: none; }
.auxx-rich-text .auxx-rich-text-reference { display: inline; white-space: nowrap; }
`

/** Registers the bundled faces and the surface's rules once per document. */
function ensureSurfaceStyles(doc: Document) {
  ensureRichTextFaces(doc)
  if (doc.querySelector('style[data-auxx-rich-text]')) return
  const style = doc.createElement('style')
  style.setAttribute('data-auxx-rich-text', '')
  style.textContent = SURFACE_CSS
  doc.head.appendChild(style)
}

const BULLET_MARKERS = ['•', '◦', '▪'] as const

/**
 * How the field shows saved colors when what is behind it shows them differently (a dark page).
 * Display only: this CSS goes on decorations, and the saved content keeps its marks.
 */
export interface RichTextDisplayColors {
  color(saved: string): string
  highlight(saved: string): string
}

/** The CSS of one text node's resolved look (sizes in em of the whole-text size). */
function runCss(
  run: Omit<RichRun<TextFamily>, 'text'>,
  defaults: RichTextDefaults<TextFamily>,
  display: RichTextDisplayColors | undefined,
) {
  const family = run.family ?? defaults.family
  const size = (run.sizePt ?? defaults.sizePt) / defaults.sizePt
  const underline = run.underline ?? defaults.underline
  const strike = run.strike ?? defaults.strike
  const parts = [
    `font-family: ${surfaceFontFamily(family)}`,
    `font-weight: ${(run.bold ?? defaults.bold) ? 700 : 400}`,
    `font-style: ${(run.italic ?? defaults.italic) ? 'italic' : 'normal'}`,
    `color: ${display ? display.color(run.color ?? defaults.color) : (run.color ?? defaults.color)}`,
    `text-decoration-line: ${[underline && 'underline', strike && 'line-through'].filter(Boolean).join(' ') || 'none'}`,
  ]
  if (run.caps) parts.push('text-transform: uppercase')
  if (run.highlight)
    parts.push(`background-color: ${display ? display.highlight(run.highlight) : run.highlight}`)
  if (run.script) {
    const scale = ANNOTATION_TEXT.scriptScale
    // The shift is of the run's full size; `em` here is the reduced size.
    const shift =
      run.script === 'super'
        ? ANNOTATION_TEXT.superscriptRiseEm / scale
        : -ANNOTATION_TEXT.subscriptDropEm / scale
    parts.push(`font-size: ${size * scale}em`, `vertical-align: ${shift}em`, 'line-height: 0')
  } else parts.push(`font-size: ${size}em`)
  return parts.join('; ')
}

/** The CSS of one paragraph's resolved look (em of the whole-text size). */
function paragraphCss(attrs: RichParagraphAttrs, defaults: RichTextDefaults<TextFamily>) {
  const pt = (value: number | null) => (value ?? 0) / defaults.sizePt
  const parts = [
    `text-align: ${attrs.align ?? defaults.align}`,
    `line-height: ${attrs.lineSpacing ?? defaults.lineSpacing}`,
    `margin-top: ${pt(attrs.spaceBeforePt)}em`,
    `margin-bottom: ${pt(attrs.spaceAfterPt)}em`,
  ]
  if (attrs.listKind)
    parts.push(`padding-left: ${(attrs.listLevel + 1) * ANNOTATION_TEXT.listIndentEm}em`)
  return parts.join('; ')
}

/** The drawn look: each text node's and paragraph's resolved style, list markers as widgets. */
function lookDecorations(
  doc: Node,
  defaults: RichTextDefaults<TextFamily>,
  display: RichTextDisplayColors | undefined,
): DecorationSet {
  const decorations: Decoration[] = []
  const markers = listMarkers(rawRichTextOfDoc(doc))
  let index = 0
  doc.forEach((paragraph, offset) => {
    const attrs = paragraph.attrs as RichParagraphAttrs
    decorations.push(
      Decoration.node(offset, offset + paragraph.nodeSize, {
        style: paragraphCss(attrs, defaults),
      }),
    )
    const marker = markers[index]
    if (marker !== null && attrs.listKind) {
      const first = paragraph.firstChild
      const markerSize =
        ((first?.marks.find((mark) => mark.type.name === 'sizePt')?.attrs.value as
          | number
          | undefined) ?? defaults.sizePt) / defaults.sizePt
      const text =
        attrs.listKind === 'bullet' ? BULLET_MARKERS[attrs.listLevel] : (marker as string)
      const width = (attrs.listLevel + 1) * ANNOTATION_TEXT.listIndentEm
      decorations.push(
        Decoration.widget(
          offset + 1,
          (view) => {
            const outer = view.dom.ownerDocument.createElement('span')
            outer.className = 'auxx-rich-text-marker'
            outer.setAttribute('aria-hidden', 'true')
            outer.style.width = `${width}em`
            const inner = outer.ownerDocument.createElement('span')
            inner.style.cssText = `${runCss(listMarkerRun(first ? { ...runOfMarks(first), text: '' } : undefined), defaults, display)}; font-size: ${markerSize}em; padding-right: ${ANNOTATION_TEXT.listMarkerGapEm}em; text-decoration-line: none; background: none`
            inner.textContent = text
            outer.appendChild(inner)
            return outer
          },
          {
            side: -1,
            ignoreSelection: true,
            key: `marker:${index}:${text}:${width}:${markerSize}`,
          },
        ),
      )
    }
    paragraph.forEach((text, textOffset) => {
      const from = offset + 1 + textOffset
      decorations.push(
        Decoration.inline(from, from + text.nodeSize, {
          style: runCss(runOfMarks(text), defaults, display),
        }),
      )
    })
    index += 1
  })
  return DecorationSet.create(doc, decorations)
}

function runOfMarks(node: Node): Omit<RichRun<TextFamily>, 'text'> {
  const out: Record<string, unknown> = {}
  for (const mark of node.marks) out[mark.type.name] = mark.attrs.value
  return out as Omit<RichRun<TextFamily>, 'text'>
}

/** What the editor edits: rich text whose extra run kind is a parameter reference (if any). */
export type RichTextEditorContent = RichText<TextFamily, RichReferenceRun>

/** The editor's content as a slice to insert (open on both sides: its paragraphs merge in). */
function sliceOf(content: RichTextEditorContent): Slice {
  const doc = docFromRichText(content)
  return new Slice(doc.content, 1, 1)
}

/** Plain text as paragraphs taking the cursor's marks. */
function plainSlice(text: string, state: EditorState): Slice {
  const marks = state.storedMarks ?? state.selection.$from.marks()
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) =>
      richTextSchema.node('paragraph', null, line ? [richTextSchema.text(line, marks)] : []),
    )
  return new Slice(Fragment.from(paragraphs), 1, 1)
}

/** A reference chip in the text: the host draws its look into `dom` (a node view's host). */
export interface RichTextChip {
  /** Stable while the chip is in the text. */
  id: number
  dom: HTMLElement
  selected: boolean
  reference: ParameterTextReference
  label: string
}

/**
 * What a host that offers parameter references gives the editor: the picker's list and each chip's
 * look stay the host's.
 */
export interface RichTextReferenceHost {
  /** Whether the picker may open (the host has something to insert). */
  picker(): boolean
  /** The picker opened, moved or its query changed (null: closed). */
  onPicker(report: PickerReport | null): void
  /** A key while the picker is open (↑, ↓, Enter, Tab); true when the host used it. */
  onPickerKey(key: BadgePickerKey): boolean
  /** The chips in the text, whenever one is added, changed, selected or removed. */
  onChips(chips: readonly RichTextChip[]): void
}

/** Saved-data features beyond the PDF's (`RichTextFeatures`): all caps and lettered lists. */
export interface RichTextEditorFeatures {
  /** All caps: its key (⇧⌘/Ctrl K) and from pasted HTML. */
  caps?: boolean
  /** Lettered lists from pasted HTML (else numbered). */
  letterLists?: boolean
}

/** The all-caps key (Word for Mac's; ⇧⌘A is the browser's tab search). */
export const RICH_TEXT_CAPS_KEY = 'Shift-Mod-k'

/** What the surface edits and how it reports back. */
export interface RichTextEditorOptions {
  /** The element the editable surface mounts in. */
  mount: HTMLElement
  content: RichTextEditorContent
  defaults: RichTextDefaults<TextFamily>
  /**
   * The saved form of the content (change, commit, paste); absent: `normalizeRichText` against the
   * defaults (which keeps literal runs only).
   */
  normalize?(content: RichTextEditorContent): RichTextEditorContent
  features?: RichTextEditorFeatures
  /** Parameter references as chips; absent: none offered (a pasted one stays a chip). */
  references?: RichTextReferenceHost
  /** Saved colors as shown; absent: as saved. */
  display?: RichTextDisplayColors
  label: string
  autoFocus: boolean
  /** Opens with all the text selected (default: the caret at its end). */
  selectAll?: boolean
  /** Every change, normalized. */
  onChange(content: RichTextEditorContent): void
  /** ⌘/Ctrl Enter or a click outside, normalized. */
  onCommit(content: RichTextEditorContent): void
  onCancel(): void
}

/**
 * The command API of an open editor (RT-f). Every method applies to the selection, or to the typing
 * marks at the cursor, and refocuses the surface. Controls that call it must not take the focus
 * away for good: an element inside `[data-rich-text-format]` receiving the focus does not commit
 * the edit (see `RichTextField`).
 */
export interface RichTextEditorHandle {
  /** The resolved values at the cursor or over the selection (`RICH_TEXT_MIXED` where they differ). */
  format(): RichTextFormat
  /** Calls `listener` after every change of the document or the selection. */
  subscribe(listener: (format: RichTextFormat) => void): () => void
  /** Bold, italic, underline or strikethrough on unless the whole selection has it. */
  toggle(key: RichFlagKey): void
  /** One run property; `undefined` clears it (the default, no highlight, no script). */
  setRunValue<K extends RichMarkKey>(key: K, value: RichRun<TextFamily>[K] | undefined): void
  toggleScript(script: RichScript): void
  /** All caps on unless the whole selection has it (only with the `caps` feature). */
  toggleCaps(): void
  /** Alignment, line spacing and paragraph space (`null` back to the default). */
  setParagraph(values: RichParagraphValues): void
  toggleList(kind: RichListKind): void
  shiftListLevel(delta: 1 | -1): void
  /** Types `text` with the cursor's formatting (the symbol picker). */
  insertSymbol(text: string): void
  undo(): void
  redo(): void
  /** Whether the editor offers parameter references (`references`). */
  readonly references: boolean
  /** The owner features it was opened with (all caps, lettered lists). */
  readonly features: Readonly<RichTextEditorFeatures>
  /** Opens the reference picker at the cursor (Insert parameter); nothing without references. */
  openPicker(): void
  closePicker(): void
  /** Puts `reference` in place of the picker's query, else of the selection, with the cursor's marks. */
  insertReference(reference: ParameterTextReference, label?: string): void
  /** Replaces chip `id`'s reference (its format), keeping its marks. */
  replaceReference(id: number, reference: ParameterTextReference, label?: string): void
  /** Removes chip `id`. */
  removeReference(id: number): void
  /** The content, normalized against the defaults. */
  value(): RichTextEditorContent
  /** Commits the edit, as ⌘/Ctrl Enter does (the bar's Accept). */
  commit(): void
  /** Cancels the edit, as Escape does (the bar's Cancel). */
  cancel(): void
  focus(): void
  destroy(): void
}

/** Opens the surface in `options.mount`. */
export function createRichTextEditor(options: RichTextEditorOptions): RichTextEditorHandle {
  const { mount, defaults, display, features = {}, references } = options
  ensureSurfaceStyles(mount.ownerDocument)
  const listeners = new Set<(format: RichTextFormat) => void>()
  let plainPaste = false
  let destroyed = false
  const normalize =
    options.normalize ??
    ((content: RichTextEditorContent) =>
      normalizeRichText(content as RichText<TextFamily>, defaults) as RichTextEditorContent)
  const value = () => normalize(rawRichTextOfDoc<TextFamily, RichReferenceRun>(view.state.doc))
  const host = {
    commit: () => {
      if (!destroyed) options.onCommit(value())
    },
    cancel: () => {
      if (!destroyed) options.onCancel()
    },
  }
  const picker = createBadgePicker('rich-text-reference-picker')
  const look: Plugin<DecorationSet> = new Plugin<DecorationSet>({
    state: {
      init: (_, state) => lookDecorations(state.doc, defaults, display),
      apply: (tr, previous, _old, state) =>
        tr.docChanged ? lookDecorations(state.doc, defaults, display) : previous,
    },
    props: {
      decorations: (state): DecorationSet | undefined => {
        const set = look.getState(state)
        const chip = references ? picker.decoration(state) : null
        return chip && set ? set.add(state.doc, [chip]) : set
      },
    },
  })
  const pickerOpen = (state: EditorState) => !!references && picker.isOpen(state)
  const pickerKey =
    (key: BadgePickerKey): Command =>
    (state) =>
      pickerOpen(state) && references!.onPickerKey(key)
  const openPicker: Command = (state, dispatch) =>
    !!references && references.picker() && picker.open(state, dispatch)
  // Before the text keys: while the picker is open its keys are the picker's.
  const referenceKeys = references
    ? [
        picker.plugin,
        keymap({
          'Ctrl-Space': openPicker,
          ArrowDown: pickerKey('down'),
          ArrowUp: pickerKey('up'),
          Enter: pickerKey('enter'),
          Tab: pickerKey('tab'),
          Escape: picker.close,
        }),
      ]
    : []
  const capsKeys = features.caps
    ? [keymap({ [RICH_TEXT_CAPS_KEY]: (state, dispatch) => toggleCaps(defaults)(state, dispatch) })]
    : []
  const chips = references
    ? createBadgeViews<{ reference: ParameterTextReference; label: string }>({
        type: richTextSchema.nodes.reference,
        read: (node) => ({
          reference: (node.attrs as RichReferenceAttrs).reference,
          label: (node.attrs as RichReferenceAttrs).label,
        }),
        className: 'auxx-rich-text-reference',
        dataset: (node) => ({
          richReference: JSON.stringify((node.attrs as RichReferenceAttrs).reference),
        }),
        onBadges: (badges) => {
          if (!destroyed) references.onChips(badges)
        },
      })
    : null
  const doc = docFromRichText(normalize(options.content))
  const state = EditorState.create({
    doc,
    selection: options.selectAll
      ? TextSelection.between(TextSelection.atStart(doc).$from, TextSelection.atEnd(doc).$to)
      : TextSelection.atEnd(doc),
    plugins: [...referenceKeys, ...capsKeys, ...richTextKeymaps(() => defaults, host), look],
  })
  let pickerSignature = ''
  const reportPicker = () => {
    if (!references) return
    const report = picker.report(view)
    const signature = report ? `${report.from}:${report.to}:${report.bracket}:${report.query}` : ''
    if (signature === pickerSignature) return
    pickerSignature = signature
    references.onPicker(report)
  }
  const view: EditorView = new EditorView(mount, {
    state,
    attributes: {
      class: 'auxx-rich-text',
      role: 'textbox',
      'aria-label': options.label,
      'aria-multiline': 'true',
      'data-text-editor': 'open',
      'data-rich-text-editor': 'true',
      spellcheck: 'true',
    },
    ...(chips
      ? {
          nodeViews: {
            reference: (node: Node, _view: EditorView, getPos: () => number | undefined) =>
              chips.nodeView(node, getPos) as NodeView,
          },
        }
      : {}),
    dispatchTransaction(tr) {
      if (destroyed) return
      const next = view.state.apply(tr)
      view.updateState(next)
      if (tr.docChanged) options.onChange(value())
      if (tr.docChanged || tr.selectionSet || tr.storedMarksSet) {
        const format = readFormat(next, defaults)
        for (const listener of listeners) listener(format)
      }
      reportPicker()
    },
    handleTextInput(view, from, to, text) {
      // `[` opens the picker with the typed query after it (as the badge text field).
      if (
        text !== '[' ||
        from !== to ||
        !references?.picker() ||
        picker.isOpen(view.state) ||
        view.composing
      )
        return false
      view.dispatch(
        view.state.tr.insertText('[', from, to).setMeta(picker.key, { from, bracket: true }),
      )
      return true
    },
    handleKeyDown(view, event) {
      // A selection the browser just moved (⇧ arrows) reaches the state on the next
      // `selectionchange` task; a command key pressed before it (⌘B) would act on the old
      // selection and put it back. Read the DOM selection now (ProseMirror's own flush).
      ;(view as unknown as { domObserver?: { flush?: () => void } }).domObserver?.flush?.()
      // ⇧⌘/Ctrl V: the next paste is plain text.
      plainPaste =
        (event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'v'
      return false
    },
    handlePaste(view, event) {
      const data = event.clipboardData
      if (!data) return false
      const html = data.getData('text/html')
      const text = data.getData('text/plain')
      const plain = plainPaste || !html
      plainPaste = false
      const slice = plain
        ? plainSlice(text, view.state)
        : sliceOf(
            normalize(
              htmlToRichText(html, {
                ...(features.caps ? { caps: true } : {}),
                ...(features.letterLists ? { letterLists: true } : {}),
                references: true,
              }),
            ),
          )
      view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView())
      return true
    },
    // Copies carry the editor's own values (`data-rich-mark`, `data-rich-paragraph`).
    clipboardSerializer: clipboardSerializer(),
  })
  if (options.autoFocus) view.focus()
  const apply = (command: Command) => {
    if (destroyed) return
    command(view.state, view.dispatch, view)
    view.focus()
  }
  const chipAt = (id: number): { pos: number; node: Node } | null => {
    const pos = chips?.position(id)
    const node = pos === undefined ? null : view.state.doc.nodeAt(pos)
    return pos !== undefined && node?.type === richTextSchema.nodes.reference ? { pos, node } : null
  }
  return {
    format: () => readFormat(view.state, defaults),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    toggle: (key) => apply(toggleRunFlag(key, defaults)),
    setRunValue: (key, next) => apply(setRunValue(key, next, defaults)),
    toggleScript: (script) => apply(toggleScript(script, defaults)),
    toggleCaps: () => {
      if (features.caps) apply(toggleCaps(defaults))
    },
    setParagraph: (values) => apply(setParagraphValues(values)),
    toggleList: (kind) => apply(toggleList(kind)),
    shiftListLevel: (delta) => apply(shiftListLevel(delta)),
    insertSymbol: (text) => apply(insertSymbol(text)),
    undo: () => apply(undo),
    redo: () => apply(redo),
    references: !!references,
    features,
    openPicker: () => {
      if (!references) return
      apply((state, dispatch) => {
        // A selection is replaced by what is picked: the picker opens where it starts.
        if (!state.selection.empty && dispatch) {
          const tr = state.tr.deleteSelection()
          dispatch(tr.setMeta(picker.key, { from: tr.selection.head, bracket: false }))
          return true
        }
        return openPicker(state, dispatch)
      })
    },
    closePicker: () => {
      if (references) apply(picker.close)
    },
    insertReference: (reference, label) =>
      apply((state, dispatch) => {
        const open = picker.state(state)
        const end = open ? picker.end(state, open) : null
        const from = open && end !== null ? open.from : state.selection.from
        const to = open && end !== null ? end : state.selection.to
        const marks = state.storedMarks ?? state.doc.resolve(from).marks()
        const tr = state.tr
          .replaceWith(from, to, referenceNode(reference, marks, label))
          .setMeta(picker.key, 'close')
        tr.setSelection(TextSelection.create(tr.doc, from + 1))
        dispatch?.(tr.scrollIntoView())
        return true
      }),
    replaceReference: (id, reference, label) => {
      const at = chipAt(id)
      if (!at) return
      apply((state, dispatch) => {
        dispatch?.(
          state.tr.setNodeMarkup(at.pos, undefined, {
            reference: referenceOfRun(reference),
            label: label ?? (at.node.attrs as RichReferenceAttrs).label,
          } satisfies RichReferenceAttrs),
        )
        return true
      })
    },
    removeReference: (id) => {
      const at = chipAt(id)
      if (!at) return
      apply((state, dispatch) => {
        dispatch?.(state.tr.delete(at.pos, at.pos + 1))
        return true
      })
    },
    value,
    commit: host.commit,
    cancel: host.cancel,
    focus: () => view.focus(),
    destroy() {
      destroyed = true
      listeners.clear()
      chips?.clear()
      view.destroy()
    },
  }
}

/** The schema's serializer with paragraph values kept (`htmlToRichText` reads them back). */
function clipboardSerializer(): DOMSerializer {
  const base = DOMSerializer.fromSchema(richTextSchema)
  return new DOMSerializer(
    {
      ...base.nodes,
      paragraph: (node) => {
        const attrs = node.attrs as RichParagraphAttrs
        const values: Record<string, unknown> = {}
        if (attrs.align) values.align = attrs.align
        if (attrs.listKind)
          values.list = {
            kind: attrs.listKind,
            level: attrs.listLevel,
            ...(attrs.listStart !== null ? { start: attrs.listStart } : {}),
          }
        for (const key of ['lineSpacing', 'spaceBeforePt', 'spaceAfterPt'] as const)
          if (attrs[key] !== null) values[key] = attrs[key]
        if (attrs.tabStopsMm) values.tabStopsMm = attrs.tabStopsMm
        // Pre-wrap keeps the tabs (and runs of spaces) that the paste would otherwise collapse.
        return [
          'p',
          { 'data-rich-paragraph': JSON.stringify(values), style: 'white-space: pre-wrap' },
          0,
        ]
      },
    },
    base.marks,
  )
}
