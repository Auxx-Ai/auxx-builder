import { Ban, FileDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isElement } from '../../../app-windows/dom-guards'
import { listenAppWindows } from '../../../app-windows/listen'
import { ownerDocument, ownerWindow } from '../../../app-windows/owner'
import { toast } from '../../../ui/components/sonner'
import { cn } from '../../../ui/lib/utils'
import {
  assignDrop,
  carriesFiles,
  DragDepth,
  type DragGuess,
  dragMayFit,
  dropCardText,
  guessDrag,
  guessOfFiles,
  leavesWindow,
  REFUSED_LABEL,
  refusedMessage,
} from '../../file-drop/rules'
import { droppedFiles } from './dropped-entries'
import { deliverFileDrop, type FileDropPoint, type FileDropTarget, targetsAround } from './targets'

/** The overlay's text while a modal dialog is open and the pointer is over none of its targets. */
const DIALOG_LABEL = 'Close the dialog to open files'

/** What the overlay shows; null while no file drag is over an app window. */
interface DropView {
  /** The document of the window the drag is over (a popped-out tile's too): the overlay's. */
  document: Document
  label: string
  refused: boolean
  /** The target under the pointer that takes the drag: its box and its label. */
  target: { left: number; top: number; width: number; height: number; label: string } | null
}

const sameView = (a: DropView | null, b: DropView | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.document === b.document &&
    a.label === b.label &&
    a.refused === b.refused &&
    (a.target === b.target ||
      (!!a.target &&
        !!b.target &&
        a.target.label === b.target.label &&
        a.target.left === b.target.left &&
        a.target.top === b.target.top &&
        a.target.width === b.target.width &&
        a.target.height === b.target.height)))

const labelOf = (target: Pick<FileDropTarget, 'label'>, guess: DragGuess) =>
  typeof target.label === 'function' ? target.label(guess) : target.label

/** The reason the innermost target around `element` that gives one refuses `guess`. */
function refusalAround(element: Element | null, guess: DragGuess): string | null {
  for (const { target } of targetsAround(element)) {
    const reason = target.refusal?.(guess)
    if (reason) return reason
  }
  return null
}

/** The box of a target; a target with none (`display: contents`) is outlined by its parent's. */
function boxOf(element: Element): DOMRect {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const rect = at.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) return rect
  }
  return element.getBoundingClientRect()
}

/** The MIME types of a drag's file items (no names while dragging). */
const fileTypes = (transfer: DataTransfer) =>
  Array.from(transfer.items ?? [])
    .filter((item) => item.kind === 'file')
    .map((item) => item.type)

/**
 * A modal dialog (or menu) is open in `doc`: Radix turns that page's pointer events off around
 * it. Then only its own targets take files, never the app's default behind it.
 */
const modalOpen = (doc: Document) => doc.body.style.pointerEvents === 'none'

/**
 * The app's file drop layer, mounted once by the app frame: every drag of files over an app window
 * (a popped-out tile's too) is taken here in the capture phase, so the browser never opens or
 * downloads a dropped file. The registered target under the pointer (`useFileDropTarget`) that
 * takes the drag wins, the app's default (`fallback`) takes the rest, and refused files are named
 * in one toast. Internal drags (tabs, list rows) carry no files and are left alone.
 *
 * While dragging, an overlay over the window under the drag names what the drop will do; over a
 * target the target is outlined with its label. It never takes pointer events: the targets are
 * found from the element under the pointer.
 */
export function FileDropLayer({ fallback }: { fallback: FileDropTarget | null }) {
  const [view, setView] = useState<DropView | null>(null)
  const latest = useRef(fallback)
  latest.current = fallback
  const shown = useRef<DropView | null>(null)

  useEffect(() => {
    /** Each window counts its own enters and leaves. */
    const depths = new Map<Window, DragDepth>()
    const depthOf = (win: Window) => {
      let depth = depths.get(win)
      if (!depth) depths.set(win, (depth = new DragDepth()))
      return depth
    }
    /** Escape hid the overlay for the rest of this drag. */
    let dismissed = false
    const show = (next: DropView | null) => {
      if (sameView(shown.current, next)) return
      shown.current = next
      setView(next)
    }
    const fallbackIn = (doc: Document) => (modalOpen(doc) ? null : latest.current)
    /** What a drop here would do, from the drag's types. */
    const viewAt = (event: DragEvent): DropView => {
      const document = ownerDocument(event)
      const guess = guessDrag(event.dataTransfer ? fileTypes(event.dataTransfer) : [])
      const element = isElement(event.target) ? event.target : null
      const hovered = targetsAround(element).find(({ target }) => dragMayFit(target.accepts, guess))
      if (hovered) {
        const rect = boxOf(hovered.element)
        const label = labelOf(hovered.target, guess)
        return {
          document,
          label,
          refused: false,
          target: {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            label,
          },
        }
      }
      const app = fallbackIn(document)
      if (app && dragMayFit(app.accepts, guess))
        return { document, label: labelOf(app, guess), refused: false, target: null }
      const reason = refusalAround(element, guess)
      if (reason) return { document, label: reason, refused: true, target: null }
      const label = modalOpen(document) ? DIALOG_LABEL : REFUSED_LABEL
      return { document, label, refused: true, target: null }
    }

    const enter = (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer?.types)) return
      if (depthOf(ownerWindow(event)).enter()) dismissed = false
    }
    const over = (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer?.types)) return
      // Taken everywhere: a drop is only delivered where the drag-over was taken, and a file
      // dropped where nothing takes it must not reach the browser.
      event.preventDefault()
      const next = viewAt(event)
      if (event.dataTransfer) event.dataTransfer.dropEffect = next.refused ? 'none' : 'copy'
      if (!dismissed) show(next)
    }
    const leave = (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer?.types)) return
      const win = ownerWindow(event)
      const left = depthOf(win).leave(leavesWindow(event, win.innerWidth, win.innerHeight))
      // Another window's enter may come first: only this window's overlay goes.
      if (left && shown.current?.document === win.document) show(null)
    }
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer?.types)) return
      event.preventDefault()
      event.stopPropagation()
      for (const depth of depths.values()) depth.reset()
      dismissed = false
      show(null)
      const element = isElement(event.target) ? event.target : null
      const at: FileDropPoint = { clientX: event.clientX, clientY: event.clientY, target: element }
      const chain = targetsAround(element)
      const app = fallbackIn(ownerDocument(event))
      // A dropped folder is read through (its files carry their `path`); plain files at once.
      const read = droppedFiles(event.dataTransfer)
      if (Array.isArray(read)) take(read, element, at, chain, app)
      else
        void read.then(
          (files) => take(files, element, at, chain, app),
          (error: unknown) => toast.error(error instanceof Error ? error.message : String(error)),
        )
    }
    const take = (
      files: File[],
      element: Element | null,
      at: FileDropPoint,
      chain: ReturnType<typeof targetsAround>,
      app: ReturnType<typeof fallbackIn>,
    ) => {
      if (!files.length) return
      const assigned = assignDrop(
        files,
        chain.map(({ target }) => target),
        app,
      )
      const run = (target: FileDropTarget, taken: File[]) => {
        if (!taken.length) return
        try {
          deliverFileDrop(at, () => target.onDrop(taken, at))
        } catch (error) {
          toast.error(error instanceof Error ? error.message : String(error))
        }
      }
      chain.forEach(({ target }, index) => run(target, assigned.byTarget[index]))
      if (app) run(app, assigned.fallback)
      if (assigned.refused.length)
        toast.error(
          refusedMessage(assigned.refused, refusalAround(element, guessOfFiles(assigned.refused))),
        )
    }
    const keys = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !shown.current) return
      dismissed = true
      show(null)
    }
    const stops = [
      listenAppWindows('window', 'dragenter', enter, true),
      listenAppWindows('window', 'dragover', over, true),
      listenAppWindows('window', 'dragleave', leave, true),
      listenAppWindows('window', 'drop', drop, true),
      listenAppWindows('window', 'keydown', keys, true),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [])

  if (!view) return null
  return createPortal(<FileDropOverlay view={view} />, view.document.body)
}

/**
 * The overlay: a dashed selection-blue frame inset 8 px over a light veil, a card with the action,
 * and over a target the shared highlight, the library list's inset ring, with the target's label as
 * a chip at its top. Refused drags read in a neutral style.
 */
function FileDropOverlay({ view }: { view: DropView }) {
  const { refused, target } = view
  return (
    <div
      data-testid="file-drop-overlay"
      data-refused={refused || undefined}
      className="pointer-events-none fixed inset-0 z-[150] duration-[120ms] animate-in fade-in-0 motion-reduce:animate-none"
    >
      <div className="absolute inset-0 bg-black/5 dark:bg-white/5" />
      <div
        className={cn(
          'absolute inset-2 rounded-lg border-2 border-dashed',
          refused ? 'border-neutral-400' : 'border-info',
        )}
      />
      {target && (
        <div
          data-testid="file-drop-target"
          className="absolute rounded-md ring-2 ring-info ring-inset"
          style={{ left: target.left, top: target.top, width: target.width, height: target.height }}
        >
          <span className="absolute top-1 left-1/2 -translate-x-1/2 rounded-full bg-info px-2 py-0.5 text-xs font-medium whitespace-nowrap text-white shadow-sm">
            {target.label}
          </span>
        </div>
      )}
      <div
        role="status"
        data-testid="file-drop-card"
        className={cn(
          'absolute left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-xl border bg-background px-4 py-3 text-sm font-medium text-foreground shadow-lg',
          target ? 'bottom-6' : 'top-1/2 -translate-y-1/2',
          refused && 'text-muted-foreground',
        )}
      >
        {refused ? (
          <Ban className="size-4 shrink-0" />
        ) : (
          <FileDown className="size-4 shrink-0 text-info" />
        )}
        {/* A refusal reads as written ("Close the dialog to open files"). */}
        <span>{refused ? view.label : dropCardText(view.label)}</span>
      </div>
    </div>
  )
}
