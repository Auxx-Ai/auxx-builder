/**
 * The badge text editor: literal text with badges in it, on the badge editor core of the formula
 * field (`badge-core.ts`). A badge is an opaque `key` the host gives meaning to (the Builder's
 * `ParameterTextEditor`: a parameter reference) and a `label`; the text around it is literal, never
 * scanned (typed or pasted brackets and braces stay text). Loaded lazily (a dynamic import,
 * `preloadTextBadgeEditor`), so ProseMirror stays out of every chunk loaded before; nothing here
 * may be imported statically by app code. Design-free.
 *
 * - **Picker.** Typing `[`, Ctrl+Space or `openPicker` opens it when the host has something to
 *   insert: the text from the `[` (or the cursor) to the cursor is the query, drawn as a chip; the
 *   focus stays here and ↑/↓/Enter/Tab go to the host (`onPickerKey`). Escape or leaving the chip
 *   closes it and leaves the text as typed.
 * - **Lines.** Enter adds a line (⌘/Ctrl+Enter is `onEnter`); a single-line editor commits on
 *   Enter and pastes line breaks as spaces.
 * - **Clipboard.** Copy writes the labels as plain text and the badges as HTML, so a copy between
 *   these editors keeps them (a key the host refuses, `validBadge`, pastes as its label); plain
 *   text pastes as literal text.
 */
import { baseKeymap } from 'prosemirror-commands'
import { history, redo, undo } from 'prosemirror-history'
import { keymap } from 'prosemirror-keymap'
import { DOMParser, Fragment, type Node, Schema, Slice } from 'prosemirror-model'
import { AllSelection, type Command, EditorState, Plugin, TextSelection } from 'prosemirror-state'
import { DecorationSet, EditorView } from 'prosemirror-view'
import {
  type BadgeHost,
  createBadgePicker,
  createBadgeViews,
  deleteBadge,
  deleteLineBreak,
  insertLineBreak,
  type PickerReport,
  placeCaretOnClick,
  stepOverBadge,
} from './badge-core'
import type { BadgePickerKey } from './badge-picker'
import type { BadgeTextSegment } from './text-badge-model'

export const textBadgeSchema = new Schema({
  nodes: {
    doc: { content: 'paragraph' },
    paragraph: {
      content: 'inline*',
      whitespace: 'pre',
      parseDOM: [{ tag: 'div' }, { tag: 'p' }],
      toDOM: () => ['div', 0],
    },
    text: { group: 'inline' },
    badge: {
      group: 'inline',
      inline: true,
      atom: true,
      selectable: true,
      draggable: false,
      attrs: { key: {}, label: { default: '' } },
      leafText: (node) => node.attrs.label as string,
      parseDOM: [
        {
          tag: 'span[data-badge-key]',
          getAttrs: (dom) => {
            const element = dom as HTMLElement
            return {
              key: element.dataset.badgeKey ?? '',
              label: element.dataset.badgeLabel ?? element.textContent ?? '',
            }
          },
        },
      ],
      toDOM: (node) => [
        'span',
        { 'data-badge-key': node.attrs.key, 'data-badge-label': node.attrs.label },
        node.attrs.label,
      ],
    },
  },
  marks: {},
})

const badgeType = textBadgeSchema.nodes.badge

/**
 * The editor's own reading of its DOM: a line break is a `\n` in the text (Enter inserts it), so a
 * `<br>` a browser leaves behind (replacing a whole selection, as select-all and typing does) is
 * no line.
 */
const domParser = new DOMParser(textBadgeSchema, [
  { tag: 'br', ignore: true },
  ...DOMParser.fromSchema(textBadgeSchema).rules,
])

/** A badge as the host draws it. */
export interface TextBadge {
  key: string
  label: string
}
export type TextBadgeView = BadgeHost<TextBadge>

export interface TextBadgeEditorOptions {
  mount: HTMLElement
  segments: readonly BadgeTextSegment[]
  label: string
  disabled?: boolean
  singleLine?: boolean
  autoFocus?: boolean
  /** With `autoFocus`: the whole text selected (to type over it) instead of the caret at the end. */
  selectAll?: boolean
  /** Whether the picker may open (the host has something to insert). */
  picker: boolean
  /** More attributes of the editable element (`data-…`). */
  attributes?: Record<string, string>
  /** Class names of the editable element. */
  className?: string
  /** Whether a pasted badge's key is one the host accepts (else it pastes as its label). */
  validBadge?(key: string): boolean
  onChange(segments: BadgeTextSegment[]): void
  /** Enter in a single-line editor, ⌘/Ctrl+Enter in any; true when handled. */
  onEnter(): boolean
  /** Escape with no picker open; true when handled. */
  onEscape(): boolean
  onFocus?(): void
  onBlur?(event: FocusEvent): void
  onPicker(report: PickerReport | null): void
  /** A key while the picker is open; true when the host used it. */
  onPickerKey(key: BadgePickerKey): boolean
  onBadges(badges: readonly TextBadgeView[]): void
}

export interface TextBadgeEditorHandle {
  segments(): BadgeTextSegment[]
  /** Replaces the content (not an undo step). */
  setSegments(segments: readonly BadgeTextSegment[]): void
  /** Replaces the picker's range (or the selection) with segments and closes the picker. */
  insert(segments: readonly BadgeTextSegment[]): void
  /** Changes the badge of a host (`TextBadgeView.id`). */
  replaceBadge(id: number, badge: TextBadge): void
  removeBadge(id: number): void
  openPicker(): void
  closePicker(): void
  update(
    options: Partial<Pick<TextBadgeEditorOptions, 'disabled' | 'label' | 'picker' | 'singleLine'>>,
  ): void
  focus(): void
  destroy(): void
}

function nodesOf(segments: readonly BadgeTextSegment[]): Node[] {
  return segments.flatMap((segment) =>
    segment.kind === 'text'
      ? segment.text
        ? [textBadgeSchema.text(segment.text)]
        : []
      : [badgeType.create({ key: segment.key, label: segment.label })],
  )
}

export function docOfSegments(segments: readonly BadgeTextSegment[]): Node {
  return textBadgeSchema.nodes.doc.create(
    null,
    textBadgeSchema.nodes.paragraph.create(null, nodesOf(segments)),
  )
}

/** The segments of a document: text runs joined, badges in order. */
export function segmentsOfDoc(doc: Node): BadgeTextSegment[] {
  const out: BadgeTextSegment[] = []
  doc.descendants((node) => {
    if (node.isText) {
      const last = out.at(-1)
      if (last?.kind === 'text') last.text += node.text
      else out.push({ kind: 'text', text: node.text! })
    } else if (node.type === badgeType)
      out.push({ kind: 'badge', key: node.attrs.key as string, label: node.attrs.label as string })
    return true
  })
  return out
}

export function createTextBadgeEditor(options: TextBadgeEditorOptions): TextBadgeEditorHandle {
  let current = { ...options }
  const picker = createBadgePicker('text-badge-picker')

  const toPicker =
    (key: BadgePickerKey): Command =>
    (state) =>
      picker.isOpen(state) && current.onPickerKey(key)
  const openPicker: Command = (state, dispatch) => current.picker && picker.open(state, dispatch)
  const enter: Command = (state, dispatch) => {
    if (picker.isOpen(state)) return current.onPickerKey('enter')
    if (current.singleLine) return current.onEnter()
    return insertLineBreak(state, dispatch)
  }
  const keys = keymap({
    ArrowDown: toPicker('down'),
    ArrowUp: toPicker('up'),
    Tab: toPicker('tab'),
    Enter: enter,
    'Shift-Enter': enter,
    'Mod-Enter': () => current.onEnter(),
    Escape: (state, dispatch) => picker.close(state, dispatch) || current.onEscape(),
    'Ctrl-Space': openPicker,
    Backspace: deleteBadge(badgeType, -1),
    Delete: deleteBadge(badgeType, 1),
    'Mod-Backspace': deleteLineBreak(badgeType, -1),
    'Alt-Backspace': deleteLineBreak(badgeType, -1),
    'Mod-Delete': deleteLineBreak(badgeType, 1),
    'Alt-Delete': deleteLineBreak(badgeType, 1),
    ArrowLeft: stepOverBadge(badgeType, -1),
    ArrowRight: stepOverBadge(badgeType, 1),
    'Mod-z': undo,
    'Mod-Shift-z': redo,
    'Mod-y': redo,
  })

  const badges = createBadgeViews<TextBadge>({
    type: badgeType,
    read: (node) => ({ key: node.attrs.key as string, label: node.attrs.label as string }),
    className: 'text-badge mx-px inline-block align-baseline',
    dataset: (node) => ({ badgeKey: node.attrs.key as string }),
    onBadges: (list) => current.onBadges(list),
  })

  const plainSlice = (text: string) => {
    const flat = current.singleLine ? text.replace(/\r\n?|\n/g, ' ') : text.replace(/\r\n?/g, '\n')
    return new Slice(Fragment.from(flat ? [textBadgeSchema.text(flat)] : []), 0, 0)
  }

  const attributes = () => ({
    role: 'textbox',
    'aria-label': current.label,
    'aria-multiline': String(!current.singleLine),
    'aria-disabled': String(!!current.disabled),
    spellcheck: 'false',
    ...current.attributes,
    class: [
      'relative min-h-[1.25rem] whitespace-pre-wrap break-words outline-none',
      // ProseMirror's separator after a badge at the end is an <img>: preflight makes it a block,
      // which puts the caret and the trailing break on a line below the field.
      '[&_img.ProseMirror-separator]:inline',
      // A selected badge shows its ring, not the text selection's highlight.
      '[&_.text-badge]:selection:bg-transparent',
      current.className ?? '',
    ].join(' '),
  })

  let lastJson = JSON.stringify(options.segments)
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
    const signature = `${report.from}:${report.to}:${report.bracket}:${report.query}`
    if (signature === lastPicker) return
    lastPicker = signature
    current.onPicker(report)
  }

  const doc = docOfSegments(options.segments)
  const view: EditorView = new EditorView(options.mount, {
    state: EditorState.create({
      doc,
      // Not ProseMirror's start: the + of a field not clicked yet adds after what is there.
      selection: TextSelection.atEnd(doc),
      plugins: [
        keys,
        keymap(baseKeymap),
        history(),
        picker.plugin,
        new Plugin({
          props: {
            decorations: (state) => {
              const chip = picker.decoration(state)
              return chip ? DecorationSet.create(state.doc, [chip]) : DecorationSet.empty
            },
          },
        }),
      ],
    }),
    attributes,
    domParser,
    editable: () => !current.disabled,
    nodeViews: { badge: (node, _view, getPos) => badges.nodeView(node, getPos) },
    clipboardTextSerializer: (slice) => {
      let text = ''
      slice.content.descendants((node) => {
        if (node.isText) text += node.text
        else if (node.type === badgeType) text += node.attrs.label as string
        return true
      })
      return text
    },
    clipboardTextParser: (text) => plainSlice(text),
    transformPasted: (slice) => {
      // Badges from another editor keep their key when the host accepts it.
      const nodes: Node[] = []
      slice.content.descendants((node) => {
        if (node.isText) nodes.push(node)
        else if (node.type === badgeType)
          nodes.push(
            current.validBadge && !current.validBadge(node.attrs.key as string)
              ? textBadgeSchema.text((node.attrs.label as string) || ' ')
              : node,
          )
        return true
      })
      return new Slice(Fragment.from(nodes), 0, 0)
    },
    handlePaste: (pasteView, event) => {
      const html = event.clipboardData?.getData('text/html') ?? ''
      if (html.includes('data-badge-key')) return false
      const text = event.clipboardData?.getData('text/plain')
      if (text === undefined) return false
      pasteView.dispatch(pasteView.state.tr.replaceSelection(plainSlice(text)).scrollIntoView())
      return true
    },
    handleDrop: () => true,
    handleClick: placeCaretOnClick,
    handleTextInput: (inputView, from, to, text) => {
      const { state: now } = inputView
      if (text === '[' && from === to && current.picker && !picker.isOpen(now)) {
        inputView.dispatch(
          now.tr.insertText('[', from, to).setMeta(picker.key, { from, bracket: true }),
        )
        return true
      }
      return false
    },
    handleDOMEvents: {
      focus: () => {
        current.onFocus?.()
        return false
      },
      blur: (blurView, event) => {
        if (picker.isOpen(blurView.state))
          blurView.dispatch(blurView.state.tr.setMeta(picker.key, 'close'))
        current.onBlur?.(event as FocusEvent)
        return false
      },
    },
    dispatchTransaction: (tr) => {
      view.updateState(view.state.apply(tr))
      if (tr.docChanged) {
        const segments = segmentsOfDoc(view.state.doc)
        const json = JSON.stringify(segments)
        if (json !== lastJson) {
          lastJson = json
          current.onChange(segments)
        }
      }
      reportPicker(view)
    },
  })
  if (options.autoFocus) {
    view.focus()
    view.dispatch(
      view.state.tr.setSelection(
        options.selectAll ? new AllSelection(view.state.doc) : TextSelection.atEnd(view.state.doc),
      ),
    )
  }

  const badgeAt = (id: number): number | null => {
    const pos = badges.position(id)
    if (pos === undefined) return null
    return view.state.doc.nodeAt(pos)?.type === badgeType ? pos : null
  }

  return {
    segments: () => segmentsOfDoc(view.state.doc),
    setSegments: (segments) => {
      const json = JSON.stringify(segments)
      if (json === JSON.stringify(segmentsOfDoc(view.state.doc))) return
      lastJson = json
      const tr = view.state.tr
        .replaceWith(0, view.state.doc.content.size, docOfSegments(segments).content)
        .setMeta('addToHistory', false)
        .setMeta(picker.key, 'close')
      view.dispatch(tr)
    },
    insert: (segments) => {
      const { state: now } = view
      const open = picker.state(now)
      const end = open ? picker.end(now, open) : null
      const from = open && end !== null ? open.from : now.selection.from
      const to = open && end !== null ? end : now.selection.to
      const tr = now.tr.replaceWith(from, to, nodesOf(segments)).setMeta(picker.key, 'close')
      view.dispatch(tr.scrollIntoView())
      view.focus()
    },
    replaceBadge: (id, badge) => {
      const pos = badgeAt(id)
      if (pos === null) return
      view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...badge }))
    },
    removeBadge: (id) => {
      const pos = badgeAt(id)
      if (pos === null) return
      view.dispatch(view.state.tr.delete(pos, pos + 1))
    },
    openPicker: () => {
      view.focus()
      openPicker(view.state, view.dispatch)
    },
    closePicker: () => {
      picker.close(view.state, view.dispatch)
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
