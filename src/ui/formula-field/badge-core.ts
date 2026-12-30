/**
 * The badge editor core (factored out in `UC-8d`): the ProseMirror parts the formula field
 * (`formula-editor.ts`) and the badge text editor (`text-badge-editor.ts`) share. Loaded only with
 * those editors (a dynamic import), so ProseMirror stays out of every chunk loaded before; nothing
 * here may be imported statically by app code. Design-free.
 *
 * - **Picker.** A plugin state `{ from, bracket }`: the range from `from` (an opened `[` when
 *   `bracket`) to the cursor is the picker's query, drawn as a chip; it closes when the cursor
 *   leaves it, a line breaks or a badge falls inside it.
 * - **Badges.** Atom nodes: Backspace and Delete remove one whole, the arrow keys step over it.
 *   Their look is drawn by React into each node view's host (`onBadges`, portals).
 * - **Lines.** A line break is a `\n` in the text, and browsers mishandle one against a badge (a
 *   non-editable node): this core deletes and inserts those itself, and places the caret on click.
 */
import type { Node, NodeType } from 'prosemirror-model'
import {
  type Command,
  type EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
} from 'prosemirror-state'
import { Decoration, type EditorView, type NodeView } from 'prosemirror-view'
import { isElement } from '../../app-windows/dom-guards'

/** The character a badge counts as when the picker reads its query. */
const LEAF = '￼'

/** Where the picker opened. */
export interface PickerPluginState {
  from: number
  /** Opened by typing `[` (the range starts with it). */
  bracket: boolean
  /**
   * Opened on a value already written (the range): the query is the value to swap, not a filter,
   * until the text changes.
   */
  swap?: boolean
}

/** The open picker as the host sees it: its range, the query, and where to anchor the list. */
export interface PickerReport {
  from: number
  to: number
  query: string
  bracket: boolean
  /** Opened on a value already written (`PickerPluginState.swap`). */
  swap?: boolean
  rect: { left: number; top: number; bottom: number } | null
}

export interface BadgePicker {
  key: PluginKey<PickerPluginState | null>
  plugin: Plugin<PickerPluginState | null>
  /** The picker's state, or null when closed. */
  state(state: EditorState): PickerPluginState | null
  /** The picker range's end, or null when the picker should close. */
  end(state: EditorState, picker?: PickerPluginState | null): number | null
  isOpen(state: EditorState): boolean
  /** Opens the picker at the cursor (no `[`). */
  open: Command
  close: Command
  /** The chip over the query, if any. */
  decoration(state: EditorState): Decoration | null
  /** The report for the host, or null when closed. */
  report(view: EditorView): PickerReport | null
}

export function createBadgePicker(name: string): BadgePicker {
  const key = new PluginKey<PickerPluginState | null>(name)
  const end = (state: EditorState, picker = key.getState(state)): number | null => {
    if (!picker) return null
    const { selection, doc } = state
    if (!selection.empty) return null
    const head = selection.head
    const start = picker.from + (picker.bracket ? 1 : 0)
    if (head < start || picker.from < 1 || head > doc.content.size - 1) return null
    if (picker.bracket && doc.textBetween(picker.from, picker.from + 1, '', LEAF) !== '[')
      return null
    const query = doc.textBetween(picker.from, head, '\n', LEAF)
    if (query.includes(LEAF) || query.includes('\n')) return null
    return head
  }
  const plugin = new Plugin<PickerPluginState | null>({
    key,
    state: {
      init: () => null,
      apply: (tr, previous, _old, state) => {
        const meta = tr.getMeta(key) as PickerPluginState | 'close' | undefined
        if (meta === 'close') return null
        const next =
          meta ??
          (previous && {
            ...previous,
            from: tr.mapping.map(previous.from, previous.bracket ? 1 : -1),
            ...(previous.swap && tr.docChanged && { swap: false }),
          })
        if (!next) return null
        return end(state, next) === null ? null : next
      },
    },
  })
  const isOpen = (state: EditorState) => !!key.getState(state)
  return {
    key,
    plugin,
    state: (state) => key.getState(state) ?? null,
    end,
    isOpen,
    open: (state, dispatch) => {
      if (!state.selection.empty) return false
      dispatch?.(state.tr.setMeta(key, { from: state.selection.head, bracket: false }))
      return true
    },
    close: (state, dispatch) => {
      if (!isOpen(state)) return false
      dispatch?.(state.tr.setMeta(key, 'close'))
      return true
    },
    decoration: (state) => {
      const picker = key.getState(state)
      const to = picker ? end(state, picker) : null
      if (!picker || to === null || to <= picker.from) return null
      return Decoration.inline(picker.from, to, {
        class: 'rounded-sm bg-accent-100 px-0.5 text-accent-800',
        'data-picker-chip': 'true',
      })
    },
    report: (view) => {
      const picker = key.getState(view.state)
      const to = picker ? end(view.state, picker) : null
      if (!picker || to === null) return null
      let rect: PickerReport['rect'] = null
      try {
        const at = view.coordsAtPos(picker.from)
        rect = { left: at.left, top: at.top, bottom: at.bottom }
      } catch {
        rect = null
      }
      return {
        from: picker.from,
        to,
        query: view.state.doc.textBetween(picker.from + (picker.bracket ? 1 : 0), to),
        bracket: picker.bracket,
        ...(picker.swap && { swap: true }),
        rect,
      }
    },
  }
}

/**
 * Backspace (-1) or Delete (1) on a line break touching a badge: browsers won't delete it (Delete
 * takes the badge with it), so with the cursor before a badge on its own line it would never go.
 */
export const deleteLineBreak =
  (type: NodeType, direction: -1 | 1): Command =>
  (state, dispatch) => {
    const { selection, doc } = state
    if (!selection.empty) return false
    const { $head, head } = selection
    const text = direction < 0 ? $head.nodeBefore : $head.nodeAfter
    if (text?.text?.at(direction < 0 ? -1 : 0) !== '\n') return false
    const from = direction < 0 ? head - 1 : head
    if (
      doc.resolve(from).nodeBefore?.type !== type &&
      doc.resolve(from + 1).nodeAfter?.type !== type
    )
      return false
    dispatch?.(state.tr.delete(from, from + 1))
    return true
  }

/** Enter in a multi-line editor: a line break at the cursor, after a selected badge (it stays). */
export const insertLineBreak: Command = (state, dispatch) => {
  const { selection, tr } = state
  if (selection instanceof NodeSelection) {
    tr.insertText('\n', selection.to)
    tr.setSelection(TextSelection.create(tr.doc, selection.to + 1))
  } else tr.insertText('\n')
  dispatch?.(tr.scrollIntoView())
  return true
}

/**
 * A click puts the caret where it landed: WebKit leaves it where it was when the click lands on the
 * empty line above a badge. A click on a badge stays ProseMirror's (it selects the badge).
 */
export const placeCaretOnClick = (view: EditorView, pos: number, event: MouseEvent): boolean => {
  if (event.shiftKey) return false
  if (isElement(event.target) && event.target.closest('[contenteditable="false"]')) return false
  const { selection, doc, tr } = view.state
  if (selection.empty && selection.head === pos) return false
  view.dispatch(tr.setSelection(TextSelection.near(doc.resolve(pos))))
  return true
}

/**
 * Backspace (-1) or Delete (1) next to a badge, or on a selected one, removes it whole; a line break
 * touching a badge goes by itself (`deleteLineBreak`).
 */
export const deleteBadge =
  (type: NodeType, direction: -1 | 1): Command =>
  (state, dispatch) => {
    const { selection } = state
    if (selection instanceof NodeSelection && selection.node.type === type) {
      dispatch?.(state.tr.deleteSelection())
      return true
    }
    if (!selection.empty) return false
    const node = direction < 0 ? selection.$head.nodeBefore : selection.$head.nodeAfter
    if (node?.type !== type) return deleteLineBreak(type, direction)(state, dispatch)
    const from = direction < 0 ? selection.head - 1 : selection.head
    dispatch?.(state.tr.delete(from, from + 1))
    return true
  }

/** The arrow keys step over a badge; a range (a badge, ⌘A) collapses to its side. */
export const stepOverBadge =
  (type: NodeType, direction: -1 | 1): Command =>
  (state, dispatch) => {
    const { selection } = state
    let target: number | null = null
    if (!selection.empty) target = direction < 0 ? selection.from : selection.to
    else {
      const node = direction < 0 ? selection.$head.nodeBefore : selection.$head.nodeAfter
      if (node?.type === type) target = selection.head + direction
    }
    if (target === null) return false
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, target)).scrollIntoView())
    return true
  }

/** A badge's host element and what it shows (`T`, read from the node). */
export type BadgeHost<T> = T & { id: number; dom: HTMLElement; selected: boolean }

/**
 * Node views whose look React draws: each badge gets a host `span` (not editable), and the list of
 * hosts goes to `onBadges` (batched in a microtask) whenever one is added, changed, selected or
 * removed.
 */
export function createBadgeViews<T extends object>(options: {
  type: NodeType
  read(node: Node): T
  className: string
  /** Data attributes of the host (the node's identity for tests and styles). */
  dataset?(node: Node): Record<string, string>
  onBadges(badges: readonly BadgeHost<T>[]): void
}) {
  const badges = new Map<number, BadgeHost<T>>()
  const positions = new Map<number, () => number | undefined>()
  let next = 1
  let queued = false
  const publish = () => {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      options.onBadges([...badges.values()].map((badge) => ({ ...badge })))
    })
  }
  const setData = (dom: HTMLElement, node: Node) => {
    for (const [key, value] of Object.entries(options.dataset?.(node) ?? {}))
      dom.dataset[key] = value
  }
  const nodeView = (node: Node, getPos: () => number | undefined): NodeView => {
    const id = next++
    const dom = document.createElement('span')
    dom.className = options.className
    dom.contentEditable = 'false'
    setData(dom, node)
    badges.set(id, { ...options.read(node), id, dom, selected: false })
    positions.set(id, getPos)
    publish()
    return {
      dom,
      update: (updated) => {
        if (updated.type !== options.type) return false
        badges.set(id, { ...badges.get(id)!, ...options.read(updated) })
        setData(dom, updated)
        publish()
        return true
      },
      selectNode: () => {
        badges.set(id, { ...badges.get(id)!, selected: true })
        publish()
      },
      deselectNode: () => {
        badges.set(id, { ...badges.get(id)!, selected: false })
        publish()
      },
      ignoreMutation: () => true,
      destroy: () => {
        badges.delete(id)
        positions.delete(id)
        publish()
      },
    }
  }
  return {
    nodeView,
    /** The document position of a badge by its id. */
    position: (id: number): number | undefined => positions.get(id)?.(),
    clear: () => {
      badges.clear()
      positions.clear()
    },
  }
}
