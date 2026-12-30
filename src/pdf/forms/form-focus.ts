/**
 * The focused and hovered form field of a presentation (`FORM-e`): one store per tab's presentation
 * (`pdfFormFocusStore`), read by the field layer (`form-layer.tsx`: highlight, focus ring, editor)
 * and the Inspector (its form field section).
 *
 * - **Focus:** one widget of a field (`pageId` and its `annotIndex` on the page), and whether its
 *   editor is open (`editing`: a text field's input, a choice field's list). A checkbox or radio
 *   button is focused without an editor; Space and the arrow keys act on it.
 * - **Hover:** the widget under the pointer (the light highlight and the signature tooltip).
 */
import { useSyncExternalStore } from 'react'

/** One widget of a field on a page of the presentation. */
export interface PdfFormWidgetRef {
  /** The field's full name. */
  name: string
  pageId: string
  /** The page's source page (the widget's `sourceIndex`). */
  sourceIndex: number
  /** The widget's position in the page's `/Annots`. */
  annotIndex: number
}

export interface PdfFormFocus extends PdfFormWidgetRef {
  /** The editor is open (text input, choice list). */
  editing: boolean
  /** Opened by a touch (the on-screen keyboard). */
  touch: boolean
}

export interface PdfFormFocusState {
  focus: PdfFormFocus | null
  hover: PdfFormWidgetRef | null
}

export interface PdfFormFocusStore {
  get(): PdfFormFocusState
  subscribe(listener: () => void): () => void
  /** Focuses a widget, with its editor open or not. */
  focus(widget: PdfFormWidgetRef, options?: { editing?: boolean; touch?: boolean }): void
  /** Opens or closes the focused widget's editor. */
  setEditing(editing: boolean): void
  /** Drops the focus (and closes the editor). */
  blur(): void
  setHover(widget: PdfFormWidgetRef | null): void
}

export const EMPTY_FORM_FOCUS: PdfFormFocusState = Object.freeze({ focus: null, hover: null })

/** Two references name the same widget. */
export const sameFormWidget = (
  a: PdfFormWidgetRef | null | undefined,
  b: PdfFormWidgetRef | null | undefined,
): boolean =>
  !!a &&
  !!b &&
  a.name === b.name &&
  a.pageId === b.pageId &&
  a.sourceIndex === b.sourceIndex &&
  a.annotIndex === b.annotIndex

const refOf = (widget: PdfFormWidgetRef): PdfFormWidgetRef => ({
  name: widget.name,
  pageId: widget.pageId,
  sourceIndex: widget.sourceIndex,
  annotIndex: widget.annotIndex,
})

export function createPdfFormFocusStore(): PdfFormFocusStore {
  let state: PdfFormFocusState = EMPTY_FORM_FOCUS
  const listeners = new Set<() => void>()
  const set = (next: PdfFormFocusState) => {
    if (next.focus === state.focus && next.hover === state.hover) return
    state = next
    for (const listener of [...listeners]) listener()
  }
  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    focus(widget, options = {}) {
      const editing = !!options.editing
      const touch = !!options.touch
      const focus = state.focus
      if (sameFormWidget(focus, widget) && focus?.editing === editing && focus.touch === touch)
        return
      set({ ...state, focus: { ...refOf(widget), editing, touch } })
    },
    setEditing(editing) {
      const focus = state.focus
      if (!focus || focus.editing === editing) return
      set({ ...state, focus: { ...focus, editing, ...(editing ? {} : { touch: false }) } })
    },
    blur() {
      if (state.focus) set({ ...state, focus: null })
    },
    setHover(widget) {
      if (sameFormWidget(state.hover, widget) || (!widget && !state.hover)) return
      set({ ...state, hover: widget ? refOf(widget) : null })
    },
  }
}

const stores = new Map<string, PdfFormFocusStore>()

/** The form focus of presentation `presentationId`, created on first use. */
export function pdfFormFocusStore(presentationId: string): PdfFormFocusStore {
  let store = stores.get(presentationId)
  if (!store) {
    store = createPdfFormFocusStore()
    stores.set(presentationId, store)
  }
  return store
}

const noStore = { subscribe: () => () => {}, get: () => EMPTY_FORM_FOCUS }

/** The store's state, re-rendering on change; nothing focused without a store. */
export function usePdfFormFocus(store: PdfFormFocusStore | null | undefined): PdfFormFocusState {
  const source = store ?? noStore
  return useSyncExternalStore(source.subscribe, source.get, source.get)
}
