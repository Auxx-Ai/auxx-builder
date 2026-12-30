/**
 * The rich text field: the field `TextEditorFrame` puts over the canvas for text that saves runs
 * (`RichText`), in place of the plain `textarea`. Shared and design-free; the PDF app's text boxes
 * and callouts use it first.
 *
 * ProseMirror loads with `rich-text-editor.ts` at the first edit (a dynamic import), so it stays out
 * of every chunk loaded before (`preloadRichTextEditor` starts the load early).
 *
 * Keys: see `richTextKeymaps`. ⌘/Ctrl Enter or a click outside commits; Escape cancels. A focus
 * move into an element inside `[data-rich-text-format]` (the format bar, the Inspector's text
 * section while editing, their popovers) does not commit: those controls edit the open text
 * through the active editor's handle (`useActiveRichTextEditor`).
 *
 * Line breaks: Enter and ⇧Enter both start a paragraph. Runs hold no `\n` (the saved shape), so a
 * line break inside a paragraph is not offered (a routine choice; the plan's note on ⇧Enter).
 */
import {
  type CSSProperties,
  type FocusEvent as ReactFocusEvent,
  type HTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { isElement } from '../app-windows/dom-guards'
import type { TextFamily } from '../geometry/text-fonts'
import { richTextSurfaceFontFamily } from './rich-text-faces'
import type { RichText, RichTextDefaults } from '../model/rich-text'
import type { RichTextFormat } from './rich-text-commands'
import type {
  RichTextDisplayColors,
  RichTextEditorContent,
  RichTextEditorFeatures,
  RichTextEditorHandle,
  RichTextReferenceHost,
} from './rich-text-editor'

/** The CSS family list of the surface for a bundled family (`rich-text-faces.ts`). */
export { richTextSurfaceFontFamily }

/**
 * The field's props (`TextEditorFieldProps<RichText>` plus the whole-text defaults). `C` is the
 * edited content: the PDF's `RichText<TextFamily>`, or rich text with reference runs (a design).
 */
export interface RichTextFieldProps<C extends RichTextEditorContent = RichText<TextFamily>> {
  value: C
  autoFocus: boolean
  /** Opens with all the text selected; else the caret at its end. */
  selectAll?: boolean
  label: string
  /** From the frame: the on-screen size, width and colour; the field sets the faces. */
  style: CSSProperties
  /** The whole-text font every run's absent value falls back to. */
  defaults: RichTextDefaults<TextFamily>
  /** Saved colors as shown (a dark page); read when the field opens. Absent: as saved. */
  display?: RichTextDisplayColors
  /** The saved form (`RichTextEditorOptions.normalize`); absent: the run model's. */
  normalize?: (value: C) => C
  features?: RichTextEditorFeatures
  /** Parameter references as chips (`RichTextReferenceHost`); read when the field opens. */
  references?: RichTextReferenceHost
  onChange: (value: C) => void
  onCommit: (value: C) => void
  onCancel: () => void
  /** The editor opened (its handle) or closed (null): for a host's own controls. */
  onHandle?: (handle: RichTextEditorHandle | null) => void
}

let loading: Promise<typeof import('./rich-text-editor')> | null = null

/** Starts loading the editor (ProseMirror) if it has not; resolves with its module. */
export function preloadRichTextEditor(): Promise<typeof import('./rich-text-editor')> {
  loading ??= import('./rich-text-editor').catch((error) => {
    loading = null
    throw error
  })
  return loading
}

// The open editor's handle, for the format bar and the Inspector (RT-f).
let active: RichTextEditorHandle | null = null
const activeListeners = new Set<() => void>()
function setActive(next: RichTextEditorHandle | null) {
  active = next
  for (const listener of activeListeners) listener()
}

/** The handle of the rich text editor being typed in, or null. */
export const activeRichTextEditor = (): RichTextEditorHandle | null => active

/** The handle of the rich text editor being typed in (re-renders when one opens or closes). */
export function useActiveRichTextEditor(): RichTextEditorHandle | null {
  return useSyncExternalStore(
    (listener) => {
      activeListeners.add(listener)
      return () => activeListeners.delete(listener)
    },
    () => active,
    () => null,
  )
}

/**
 * Whether focus moving to `target` keeps the edit open: a format control, or the open menu or
 * popover of one (Radix renders them in a portal, `data-radix-popper-content-wrapper`).
 */
const keepsEditOpen = (target: EventTarget | null): boolean =>
  isElement(target) &&
  target.closest('[data-rich-text-format], [data-radix-popper-content-wrapper]') !== null

/** The resolved format at the open editor's cursor or selection, kept current; null without one. */
export function useRichTextFormat(handle: RichTextEditorHandle | null): RichTextFormat | null {
  const [format, setFormat] = useState<RichTextFormat | null>(() => handle?.format() ?? null)
  useEffect(() => {
    if (!handle) {
      setFormat(null)
      return
    }
    setFormat(handle.format())
    return handle.subscribe(setFormat)
  }, [handle])
  return handle ? format : null
}

const TEXT_ENTRY = 'input, textarea, select, [contenteditable="true"]'

/** The props that make an element a format region (`RichTextFormatScope`). */
export interface RichTextFormatScopeProps {
  'data-rich-text-format': 'true'
  onMouseDown: (event: ReactMouseEvent<HTMLElement>) => void
  onBlur: (event: ReactFocusEvent<HTMLElement>) => void
}

/**
 * The props of a region of format controls for the open rich text editor (the format bar, the
 * Inspector's Text section while editing): focus moving into it keeps the edit open; a press on one
 * of its buttons does not take the focus (the editor keeps its selection); focus leaving it for
 * somewhere that is neither the editor nor another format region commits the edit, as a click
 * outside the field does.
 */
export function richTextFormatScopeProps(
  handle: RichTextEditorHandle | null,
): RichTextFormatScopeProps {
  return {
    'data-rich-text-format': 'true',
    onMouseDown: (event) => {
      const target = event.target as Element
      if (handle && target.closest('button') && !target.closest(TEXT_ENTRY)) event.preventDefault()
    },
    onBlur: (event) => {
      const next = event.relatedTarget
      if (!handle || keepsEditOpen(next)) return
      if (isElement(next) && next.closest('[data-rich-text-field]')) return
      handle.commit()
    },
  }
}

/** A `div` that is a format region (`richTextFormatScopeProps`). */
export function RichTextFormatScope({
  handle,
  children,
  ...props
}: Omit<HTMLAttributes<HTMLDivElement>, 'onMouseDown' | 'onBlur'> & {
  handle: RichTextEditorHandle | null
}) {
  return (
    <div {...props} {...richTextFormatScopeProps(handle)}>
      {children}
    </div>
  )
}

export function RichTextField<C extends RichTextEditorContent = RichText<TextFamily>>(
  props: RichTextFieldProps<C>,
) {
  const mountRef = useRef<HTMLDivElement>(null)
  // The callbacks of the latest render (the editor is created once).
  const latest = useRef(props)
  latest.current = props
  useLayoutEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    let handle: RichTextEditorHandle | null = null
    let closed = false
    // Only a blur of the mounted field in a live overlay commits (as `PlainTextField`: React
    // StrictMode mounts the overlay twice and drops the first).
    const onBlur = (event: FocusEvent) => {
      if (closed || !handle || !mount.isConnected || mount.closest('[data-overlay-closed]')) return
      if (
        keepsEditOpen(event.relatedTarget) ||
        mount.contains(event.relatedTarget as globalThis.Node)
      )
        return
      handle.commit()
    }
    // The builder's keys stay off while typing: keys stop at the field.
    const stop = (event: Event) => event.stopPropagation()
    mount.addEventListener('focusout', onBlur)
    mount.addEventListener('keydown', stop)
    mount.addEventListener('keyup', stop)
    void preloadRichTextEditor().then((module) => {
      if (closed) return
      const now = latest.current
      const normalize = now.normalize
      handle = module.createRichTextEditor({
        mount,
        content: now.value,
        defaults: now.defaults,
        ...(now.display ? { display: now.display } : {}),
        ...(normalize ? { normalize: (value) => normalize(value as C) } : {}),
        ...(now.features ? { features: now.features } : {}),
        ...(now.references ? { references: now.references } : {}),
        label: now.label,
        autoFocus: now.autoFocus,
        selectAll: now.selectAll === true,
        onChange: (value) => latest.current.onChange(value as C),
        onCommit: (value) => latest.current.onCommit(value as C),
        onCancel: () => latest.current.onCancel(),
      })
      setActive(handle)
      latest.current.onHandle?.(handle)
    })
    return () => {
      closed = true
      mount.removeEventListener('focusout', onBlur)
      mount.removeEventListener('keydown', stop)
      mount.removeEventListener('keyup', stop)
      if (handle) {
        if (active === handle) setActive(null)
        latest.current.onHandle?.(null)
        handle.destroy()
      }
    }
  }, [])
  useEffect(() => {
    void preloadRichTextEditor()
  }, [])
  const { defaults } = props
  return (
    <div
      ref={mountRef}
      data-rich-text-field="true"
      style={{
        ...props.style,
        whiteSpace: 'pre-wrap',
        textAlign: defaults.align,
        lineHeight: defaults.lineSpacing,
        fontWeight: defaults.bold ? 700 : 400,
        fontStyle: defaults.italic ? 'italic' : 'normal',
        // The faces `rich-text-editor.ts` registers (the same WOFF files as the canvas).
        fontFamily: richTextSurfaceFontFamily(defaults.family),
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  )
}
