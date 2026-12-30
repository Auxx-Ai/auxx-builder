/**
 * The formula field's editing surface: a ProseMirror `EditorView` on `formula-schema.ts`. Loaded
 * lazily by `FormulaField` (a dynamic import), so ProseMirror stays out of every chunk loaded
 * before; nothing here may be imported statically by app code.
 *
 * - **Badges.** A reference is an atom; Backspace and Delete remove it whole, the arrow keys step
 *   over it. Its look is drawn by React into the node view's host (`onBadges`, portals), so the
 *   badges in the text and in the "Uses" strip are one component.
 * - **Normalizing.** After each change the text is scanned (`scanFormula`): a bracketed name or a
 *   lookup table's quoted name becomes a badge; a bare name does when the host knows it and the
 *   cursor has left it; a badge whose text no longer reads as that one reference (a letter typed
 *   against it, an open quote before it) goes back to text. The text is never rewritten (UI11).
 * - **Picker.** Typing `[` (outside text in quotes), Ctrl+Space or `openPicker` opens it: the text
 *   from the `[` (or the cursor) to the cursor is the query, drawn as a chip; focus stays here and
 *   ↑/↓/Enter go to the host (`onPickerKey`); `]` makes a bracketed reference of the query; Escape
 *   or leaving the chip closes it and leaves the text as typed.
 * - **Values**. Where the host says a comparison on a name with values ends before the caret
 *   (`valueBefore`), typing opens the picker there (not again where it was just closed); a click on
 *   a value written after one, or Enter inside it (`valueLiteralAt`), opens it on that value
 *   (`swap`) to replace it. Hosts without values see none of this.
 * - **Clipboard.** Copy writes the formula text; paste reads plain text into badges by the same
 *   scan. One line unless `multiline` (line breaks paste as spaces).
 * - **Colours.** Decorations for functions, unit literals, text, keywords, operators and errors,
 *   and the host's problems (`setProblems`) underlined at their offsets.
 *
 * The picker state, the badge keys and the badges' node views are the badge editor core
 * (`badge-core.ts`), shared with the badge text editor (`text-badge-editor.ts`).
 */
import { baseKeymap } from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { Fragment, Slice } from 'prosemirror-model'
import {
  type Command,
  EditorState,
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from 'prosemirror-state'
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view'
import { isElement } from '../../app-windows/dom-guards'
import { type FormulaScanToken, type FormulaSyntax, scanFormula } from '../../formula/formula'
import {
  createBadgePicker,
  createBadgeViews,
  deleteBadge,
  deleteLineBreak,
  insertLineBreak,
  placeCaretOnClick,
  stepOverBadge,
} from './badge-core'
import {
  type FormulaFieldProblem,
  type FormulaReference,
  type FormulaSegment,
  formulaSegments,
  referenceKindOf,
} from './formula-field-model'
import {
  docFromText,
  formulaSchema,
  layoutOf,
  nodesOfSegments,
  offsetAt,
  positionAt,
  referenceOf,
  textOfDoc,
} from './formula-schema'

/** The open picker: its range in the document, the query, and where to anchor the list. */
export interface FormulaPickerState {
  from: number
  to: number
  query: string
  /** Opened by typing `[` (the range starts with it). */
  bracket: boolean
  /** Opened on a value already written (the range): pick one to replace it (VF7). */
  swap?: boolean
  /** The formula text before the range (references as written). */
  before: string
  rect: { left: number; top: number; bottom: number } | null
}

/** A badge's host element and what it shows. */
export interface FormulaBadgeView extends FormulaReference {
  id: number
  dom: HTMLElement
  selected: boolean
}

export type FormulaPickerKey = 'up' | 'down' | 'enter' | 'tab'

export interface FormulaEditorOptions {
  mount: HTMLElement
  text: string
  syntax: FormulaSyntax
  /** Whether a bare name becomes a badge (the host knows it). */
  isReference(name: string): boolean
  label: string
  placeholder?: string
  disabled?: boolean
  multiline?: boolean
  /** Focus on creation, the cursor after the text. */
  autoFocus?: boolean
  onChange(text: string): void
  /** Enter (⌘/Ctrl Enter in a multi-line field); true when handled. */
  onEnter(): boolean
  /** Escape with no picker open; true when handled (the key stops here). */
  onEscape(): boolean
  onFocus(): void
  onBlur(event: FocusEvent): void
  onPicker(state: FormulaPickerState | null): void
  /** A key while the picker is open; true when the host used it. */
  onPickerKey(key: FormulaPickerKey): boolean
  onBadges(badges: readonly FormulaBadgeView[]): void
  /** Whether the text before the caret ends with a comparison whose name has values (VF7). */
  valueBefore?(before: string): boolean
  /**
   * The range of a value written after such a comparison at `offset` of the text (`inside`: strictly
   * within it), or null (VF7).
   */
  valueLiteralAt?(
    text: string,
    offset: number,
    inside: boolean,
  ): { from: number; to: number } | null
}

export interface FormulaEditorHandle {
  text(): string
  /** Replaces the text when it differs (not an undo step). */
  setText(text: string): void
  /** Replaces the picker's range (or the selection) with segments and closes the picker. */
  insert(segments: readonly FormulaSegment[]): void
  openPicker(): void
  closePicker(): void
  /** Underlines problems of `text` (only while the field still holds that text). */
  setProblems(text: string, problems: readonly FormulaFieldProblem[]): void
  /** The host's names changed: badges and colours are redrawn. */
  refresh(): void
  update(options: Partial<Pick<FormulaEditorOptions, 'disabled' | 'label' | 'placeholder'>>): void
  focus(): void
  destroy(): void
}

const referenceType = formulaSchema.nodes.reference

interface ProblemsState {
  text: string
  problems: readonly FormulaFieldProblem[]
}
const problemsKey = new PluginKey<ProblemsState | null>('formula-problems')
const normalizeKey = new PluginKey('formula-normalize')

/** Whether `offset` is inside text in quotes (or an open quote). */
function insideQuotes(tokens: readonly FormulaScanToken[], offset: number): boolean {
  return tokens.some(
    (token) =>
      (token.kind === 'text' ||
        token.kind === 'table' ||
        token.kind === 'condition' ||
        token.raw.startsWith('"')) &&
      token.from < offset &&
      (offset < token.to || (token.kind === 'error' && offset <= token.to)),
  )
}

const tokenClass: Partial<Record<FormulaScanToken['kind'], string>> = {
  function: 'text-info',
  keyword: 'text-comparison-700',
  text: 'text-good-700',
  operator: 'text-muted-foreground',
  error: 'underline decoration-destructive decoration-wavy underline-offset-2',
}

export function createFormulaEditor(options: FormulaEditorOptions): FormulaEditorHandle {
  let current = { ...options }
  const syntax = options.syntax
  const picker = createBadgePicker('formula-picker')
  const pickerKey = picker.key
  const pickerEnd = picker.end

  // --- Normalizing: references from the scan, never rewriting the text ---
  const normalize = (state: EditorState, force: boolean): Transaction | null => {
    const tr = state.tr
    // 1. A badge that no longer reads as exactly one reference goes back to text.
    let layout = layoutOf(tr.doc)
    let tokens = scanFormula(layout.text, syntax)
    const dissolve = layout.pieces.filter(
      (piece) =>
        piece.reference &&
        !tokens.some(
          (token) =>
            token.from === piece.from &&
            token.to === piece.to &&
            token.kind === piece.node.attrs.ref,
        ),
    )
    for (const piece of dissolve.reverse())
      tr.replaceWith(piece.pos, piece.pos + 1, formulaSchema.text(piece.node.attrs.raw as string))
    if (dissolve.length) {
      layout = layoutOf(tr.doc)
      tokens = scanFormula(layout.text, syntax)
    }
    // 2. A whole reference in text becomes a badge.
    const head = offsetAt(layout, tr.selection.head)
    const convert = tokens.filter((token) => {
      if (!referenceKindOf(token.kind)) return false
      const piece = layout.pieces.find((p) => p.from <= token.from && token.to <= p.to)
      if (!piece || piece.reference) return false
      if (token.kind !== 'name' || token.bracketed) return true
      if (!current.isReference(token.name!)) return false
      return force || head < token.from || head > token.to
    })
    for (const token of convert.reverse()) {
      const from = positionAt(layout, token.from)
      const to = positionAt(layout, token.to)
      tr.replaceWith(
        from,
        to,
        referenceType.create({
          ref: referenceKindOf(token.kind),
          name: token.name,
          bracketed: !!token.bracketed,
          raw: token.raw,
        }),
      )
    }
    if (!tr.docChanged) return null
    return tr.setMeta(normalizeKey, 'done')
  }

  const normalizePlugin = new Plugin({
    key: normalizeKey,
    appendTransaction: (transactions, _old, state) => {
      if (transactions.some((tr) => tr.getMeta(normalizeKey) === 'done')) return null
      const force = transactions.some((tr) => tr.getMeta(normalizeKey) === 'force')
      if (!force && !transactions.some((tr) => tr.docChanged)) return null
      if (pickerKey.getState(state)?.bracket) return null
      return normalize(state, force)
    },
  })

  const problemsPlugin = new Plugin<ProblemsState | null>({
    key: problemsKey,
    state: {
      init: () => null,
      apply: (tr, previous) => {
        const meta = tr.getMeta(problemsKey) as ProblemsState | undefined
        return meta ?? previous
      },
    },
  })

  /** Colours, problems, the picker chip and the placeholder. */
  const decorations = (state: EditorState): DecorationSet => {
    const layout = layoutOf(state.doc)
    const list: Decoration[] = []
    const inline = (from: number, to: number, attrs: Record<string, string>, problem = false) => {
      // Over text pieces as inline decorations, over badges as node decorations.
      for (const piece of layout.pieces) {
        const start = Math.max(from, piece.from)
        const end = Math.min(to, piece.to)
        if (start >= end) continue
        if (piece.reference) {
          if (problem) list.push(Decoration.node(piece.pos, piece.pos + 1, attrs))
          continue
        }
        list.push(
          Decoration.inline(
            piece.pos + (start - piece.from),
            piece.pos + (end - piece.from),
            attrs,
          ),
        )
      }
    }
    // The picker's open `[` is not an error while the name is being chosen.
    const open = pickerKey.getState(state)
    const openAt = open?.bracket ? offsetAt(layout, open.from) : -1
    for (const token of scanFormula(layout.text, syntax)) {
      if (token.kind === 'error' && token.from === openAt) continue
      const unit = token.kind === 'number' && token.unit ? 'text-accent-700' : undefined
      const className = unit ?? tokenClass[token.kind]
      if (className)
        inline(token.from, token.to, {
          class: className,
          'data-token': token.kind,
          ...(token.message && { title: token.message }),
        })
    }
    const problems = problemsKey.getState(state)
    if (problems && problems.text === layout.text)
      for (const problem of problems.problems) {
        if (problem.from === undefined) continue
        let from = problem.from
        let to = problem.to ?? from
        if (to <= from) {
          // An empty range (the formula stops too early) marks the character before it.
          from = Math.max(0, from - 1)
          to = Math.min(layout.text.length, from + 1)
        }
        inline(
          from,
          to,
          {
            class: `formula-problem underline decoration-wavy underline-offset-2 ${problem.level === 'warning' ? 'decoration-amber-600' : 'decoration-destructive'}`,
            'data-problem': problem.message,
          },
          true,
        )
      }
    const chip = picker.decoration(state)
    if (chip) list.push(chip)
    if (state.doc.content.size <= 2 && current.placeholder)
      list.push(
        Decoration.node(0, state.doc.firstChild!.nodeSize, {
          class:
            'before:pointer-events-none before:absolute before:text-muted-foreground before:content-[attr(data-placeholder)]',
          'data-placeholder': current.placeholder,
        }),
      )
    return DecorationSet.create(state.doc, list)
  }

  // --- Keys ---
  const pickerOpen = picker.isOpen
  const toPicker =
    (key: FormulaPickerKey): Command =>
    (state) =>
      pickerOpen(state) && current.onPickerKey(key)
  const openPicker = picker.open
  /** The text before `pos` (references as written). */
  const textBefore = (state: EditorState, pos: number) =>
    state.doc.textBetween(1, pos, '\n', (leaf) => leaf.attrs.raw as string)
  /** Where the value picker was last closed (the text before it): it does not reopen there. */
  let dismissed: string | null = null
  const closePicker: Command = (state, dispatch) => {
    if (!pickerOpen(state)) return false
    if (dispatch && current.valueBefore)
      dismissed = textBefore(state, picker.state(state)!.from).trimEnd()
    return picker.close(state, dispatch)
  }
  /** Opens the picker on the value literal at `pos` (`inside`: strictly within it), if one is there. */
  const openOnValue = (
    state: EditorState,
    dispatch: ((tr: Transaction) => void) | undefined,
    pos: number,
    inside: boolean,
  ): boolean => {
    if (!current.valueLiteralAt) return false
    const layout = layoutOf(state.doc)
    const range = current.valueLiteralAt(layout.text, offsetAt(layout, pos), inside)
    if (!range) return false
    const from = positionAt(layout, range.from)
    const to = positionAt(layout, range.to)
    dispatch?.(
      state.tr
        .setSelection(TextSelection.create(state.doc, to))
        .setMeta(pickerKey, { from, bracket: false, swap: true }),
    )
    return true
  }
  const enter: Command = (state, dispatch) => {
    if (pickerOpen(state)) return current.onPickerKey('enter')
    if (state.selection.empty && openOnValue(state, dispatch, state.selection.head, true))
      return true
    if (current.multiline) return insertLineBreak(state, dispatch)
    return current.onEnter()
  }
  const keys = keymap({
    ArrowDown: toPicker('down'),
    ArrowUp: toPicker('up'),
    Tab: toPicker('tab'),
    Enter: enter,
    'Shift-Enter': enter,
    'Mod-Enter': () => current.onEnter(),
    Escape: (state, dispatch) => closePicker(state, dispatch) || current.onEscape(),
    'Ctrl-Space': openPicker,
    Backspace: deleteBadge(referenceType, -1),
    Delete: deleteBadge(referenceType, 1),
    'Mod-Backspace': deleteLineBreak(referenceType, -1),
    'Alt-Backspace': deleteLineBreak(referenceType, -1),
    'Mod-Delete': deleteLineBreak(referenceType, 1),
    'Alt-Delete': deleteLineBreak(referenceType, 1),
    ArrowLeft: stepOverBadge(referenceType, -1),
    ArrowRight: stepOverBadge(referenceType, 1),
    'Mod-z': undo,
    'Mod-Shift-z': redo,
    'Mod-y': redo,
  })

  // --- Badges: node views whose look React draws ---
  const badges = createBadgeViews({
    type: referenceType,
    read: referenceOf,
    // The 18 px badge sits inside the 20 px line (baseline-aligned, it made the line 21 px).
    className: 'formula-ref mx-px inline-flex h-5 items-center align-top',
    dataset: (node) => ({
      formulaRef: node.attrs.ref as string,
      name: node.attrs.name as string,
    }),
    onBadges: (list) => current.onBadges(list),
  })

  // --- Clipboard ---
  const segmentsOf = (text: string): FormulaSegment[] =>
    formulaSegments(
      current.multiline ? text : text.replace(/\r?\n/g, ' '),
      syntax,
      current.isReference,
    )

  const doc = docFromText(options.text, syntax, options.isReference)
  const state = EditorState.create({
    doc,
    // Not ProseMirror's start: the Insert of a field not clicked yet adds after what is there.
    selection: TextSelection.atEnd(doc),
    plugins: [
      keys,
      keymap(baseKeymap),
      history(),
      picker.plugin,
      problemsPlugin,
      normalizePlugin,
      new Plugin({ props: { decorations } }),
    ],
  })

  /** Set by typed text until its transaction is applied (the value picker opens on typing only). */
  let typed = false
  /** After typing: the value picker at the caret when a comparison on a name with values ends there. */
  const openValuesAfterTyping = () => {
    const { state: now } = view
    const open = pickerKey.getState(now)
    if (!current.valueBefore || !now.selection.empty || open?.bracket) return
    const head = now.selection.head
    if (open?.from === head) return
    const before = textBefore(now, head)
    if (!current.valueBefore(before)) {
      dismissed = null
      return
    }
    if (before.trimEnd() === dismissed) return
    view.updateState(now.apply(now.tr.setMeta(pickerKey, { from: head, bracket: false })))
  }

  let lastText = options.text
  let lastPicker = ''
  const reportPicker = (view: EditorView) => {
    const report = picker.report(view)
    if (!report) {
      if (lastPicker) {
        lastPicker = ''
        current.onPicker(null)
      }
      return
    }
    const signature = `${report.from}:${report.to}:${report.bracket}:${!!report.swap}:${report.query}`
    if (signature === lastPicker) return
    lastPicker = signature
    const before = textBefore(view.state, report.from)
    current.onPicker({ ...report, before })
  }

  const attributes = () => ({
    role: 'textbox',
    'aria-label': current.label,
    'aria-multiline': String(!!current.multiline),
    'aria-disabled': String(!!current.disabled),
    spellcheck: 'false',
    autocapitalize: 'off',
    autocorrect: 'off',
    class:
      // ProseMirror's separator after a badge at the end is an <img>: preflight makes it a block,
      // which puts the caret and the trailing break on a line below the field.
      'formula-editor relative min-h-[1.25rem] whitespace-pre-wrap break-words font-mono text-xs leading-5 outline-none [&_img.ProseMirror-separator]:inline',
  })

  const view: EditorView = new EditorView(options.mount, {
    state,
    attributes,
    editable: () => !current.disabled,
    nodeViews: { reference: (node, _view, getPos) => badges.nodeView(node, getPos) },
    clipboardTextSerializer: (slice) => {
      let text = ''
      slice.content.descendants((node) => {
        if (node.isText) text += node.text
        else if (node.type === referenceType) text += node.attrs.raw as string
        return true
      })
      return text
    },
    handlePaste: (pasteView, event) => {
      const text = event.clipboardData?.getData('text/plain')
      if (text === undefined) return false
      const content = Fragment.from(nodesOfSegments(segmentsOf(text)))
      const tr = pasteView.state.tr.replaceSelection(new Slice(content, 0, 0))
      pasteView.dispatch(tr.setMeta(normalizeKey, 'force').scrollIntoView())
      return true
    },
    handleDrop: () => true,
    handleClick: (clickView, pos, event) => {
      const placed = placeCaretOnClick(clickView, pos, event)
      if (event.shiftKey) return placed
      if (isElement(event.target) && event.target.closest('[contenteditable="false"]'))
        return placed
      return openOnValue(clickView.state, clickView.dispatch, pos, false) || placed
    },
    handleTextInput: (inputView, from, to, text) => {
      const { state: now } = inputView
      typed = true
      if (text === ']') {
        const open = pickerKey.getState(now)
        const end = open && pickerEnd(now, open)
        if (open?.bracket && end !== null && end !== undefined && from === end && to === end) {
          const name = now.doc.textBetween(open.from + 1, end).trim()
          if (!name) return false
          const raw = `${now.doc.textBetween(open.from, end)}]`
          inputView.dispatch(
            now.tr
              .replaceWith(
                open.from,
                end,
                referenceType.create({
                  ref: 'name',
                  name,
                  bracketed: true,
                  raw,
                }),
              )
              .setMeta(pickerKey, 'close'),
          )
          return true
        }
      }
      // `[` right where the value picker opened: a name is wanted (`[A] = [B]`).
      const open = pickerKey.getState(now)
      const valuesOpenHere = !!open && !open.bracket && open.from === from
      if (text === '[' && from === to && (!pickerOpen(now) || valuesOpenHere)) {
        const layout = layoutOf(now.doc)
        if (insideQuotes(scanFormula(layout.text, syntax), offsetAt(layout, from))) return false
        typed = false
        inputView.dispatch(
          now.tr.insertText('[', from, to).setMeta(pickerKey, { from, bracket: true }),
        )
        return true
      }
      return false
    },
    handleDOMEvents: {
      focus: () => {
        current.onFocus()
        return false
      },
      blur: (blurView, event) => {
        if (pickerOpen(blurView.state))
          blurView.dispatch(blurView.state.tr.setMeta(pickerKey, 'close'))
        blurView.dispatch(blurView.state.tr.setMeta(normalizeKey, 'force'))
        current.onBlur(event as FocusEvent)
        return false
      },
    },
    dispatchTransaction: (tr) => {
      view.updateState(view.state.apply(tr))
      if (typed && tr.docChanged) {
        typed = false
        openValuesAfterTyping()
      }
      const text = textOfDoc(view.state.doc)
      if (text !== lastText) {
        lastText = text
        current.onChange(text)
      }
      reportPicker(view)
    },
  })
  if (options.autoFocus) {
    // As a text field edited in place: the cursor after the text.
    view.dispatch(
      view.state.tr
        .setSelection(TextSelection.atEnd(view.state.doc))
        .setMeta('addToHistory', false),
    )
    view.focus()
  }

  const replaceDoc = (text: string) => {
    const doc = docFromText(text, syntax, current.isReference)
    const tr = view.state.tr
      .replaceWith(0, view.state.doc.content.size, doc.content)
      .setMeta('addToHistory', false)
      .setMeta(pickerKey, 'close')
    lastText = text
    view.dispatch(tr)
  }

  return {
    text: () => textOfDoc(view.state.doc),
    setText: (text) => {
      if (text === textOfDoc(view.state.doc)) return
      replaceDoc(text)
    },
    insert: (segments) => {
      const { state: now } = view
      const open = pickerKey.getState(now)
      const end = open && pickerEnd(now, open)
      const from = open && end !== null && end !== undefined ? open.from : now.selection.from
      const to = open && end !== null && end !== undefined ? end : now.selection.to
      const tr = now.tr.replaceWith(from, to, nodesOfSegments(segments)).setMeta(pickerKey, 'close')
      view.dispatch(tr.scrollIntoView())
      view.focus()
    },
    openPicker: () => {
      view.focus()
      openPicker(view.state, view.dispatch)
    },
    closePicker: () => {
      closePicker(view.state, view.dispatch)
    },
    setProblems: (text, problems) => {
      view.dispatch(view.state.tr.setMeta(problemsKey, { text, problems }))
    },
    refresh: () => {
      // With focus, as after a change (the word at the cursor stays text); without, every name.
      view.dispatch(normalize(view.state, !view.hasFocus()) ?? view.state.tr)
    },
    update: (patch) => {
      current = { ...current, ...patch }
      view.setProps({ attributes, editable: () => !current.disabled })
    },
    focus: () => view.focus(),
    destroy: () => {
      view.destroy()
      badges.clear()
    },
  }
}
