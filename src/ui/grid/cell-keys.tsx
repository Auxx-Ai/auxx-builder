/**
 * The keys a cell's editor needs that a number keypad lacks: `=` for a formula, the signs of quick
 * math, and Cancel, Next (down) and Done, in a row over the on-screen keyboard. A touch device
 * only; the focus stays in the editor while they are pressed.
 */
import './cell-keys.css'
import { ArrowDown, Check, X } from 'lucide-react'
import { type RefObject, type SyntheticEvent, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ownerWindow } from '../../app-windows/owner'
import { OWN_PRESSES } from '../lib/own-press'
import type { CellSign } from './cell-keyboard'

const stop = (e: SyntheticEvent) => e.stopPropagation()

/**
 * Puts the keys at the foot of the window: a dialog's card may hold what is fixed inside it (its
 * backdrop filter), so the offset is measured.
 */
function placeAtFoot(keys: HTMLElement) {
  keys.style.translate = 'none'
  const rect = keys.getBoundingClientRect()
  const { left, bottom } = ownerWindow(keys).getComputedStyle(keys)
  const foot = keys.ownerDocument.documentElement.clientHeight - (parseFloat(bottom) || 0)
  keys.style.translate = `${(parseFloat(left) || 0) - rect.left}px ${foot - rect.bottom}px`
}

export function CellKeys({
  editor,
  signs,
  onSign,
  onFormula,
  onCancel,
  onNext,
  onDone,
}: {
  /** The open editor, which the grid scrolls clear of the keyboard and these keys. */
  editor: RefObject<HTMLElement | null>
  /** The signs the cell takes (`cellKeyboard`). */
  signs: readonly CellSign[]
  /** Types a sign at the caret. */
  onSign(sign: string): void
  /** Starts a formula with what is typed; absent: the cell takes none, or it is one. */
  onFormula?: () => void
  onCancel(): void
  onNext?: () => void
  onDone(): void
}) {
  const keys = useRef<HTMLDivElement | null>(null)
  // In the editor's own window, and inside its dialog: a modal one takes no touch outside it.
  const [host, setHost] = useState<HTMLElement | null>(null)
  useEffect(() => {
    const cell = editor.current
    if (cell) setHost(cell.closest<HTMLElement>('[role="dialog"]') ?? cell.ownerDocument.body)
  }, [editor])
  useEffect(() => {
    if (!host) return
    const win = ownerWindow(host)
    let frame = 0
    const reveal = () => {
      win.cancelAnimationFrame(frame)
      // After `--keyboard-inset` has moved the keys (`use-visual-viewport.ts`).
      frame = win.requestAnimationFrame(() => {
        const cell = editor.current
        const row = keys.current
        if (!cell || !row) return
        placeAtFoot(row)
        const under = cell.getBoundingClientRect().bottom + 8 - row.getBoundingClientRect().top
        if (under > 0) cell.closest('[role="grid"]')?.scrollBy({ top: under })
      })
    }
    reveal()
    win.visualViewport?.addEventListener('resize', reveal)
    return () => {
      win.cancelAnimationFrame(frame)
      win.visualViewport?.removeEventListener('resize', reveal)
    }
  }, [editor, host])
  if (!host) return null
  return createPortal(
    <div
      {...OWN_PRESSES}
      ref={keys}
      className="grid-cell-keys"
      role="toolbar"
      aria-label="Cell keys"
      data-grid-cell-keys=""
      // The editor keeps the focus, and the grid under it (its React parent) sees no press.
      onPointerDown={stop}
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onClick={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
    >
      <button
        type="button"
        aria-label="Cancel"
        data-cell-key="cancel"
        className="bg-muted"
        onClick={onCancel}
      >
        <X aria-hidden />
      </button>
      <div className="grid-cell-keys-signs">
        {onFormula && (
          <button
            type="button"
            aria-label="Formula"
            data-cell-key="formula"
            className="bg-muted"
            onClick={onFormula}
          >
            =
          </button>
        )}
        {signs.map(({ text, shown, name }) => (
          <button
            key={text}
            type="button"
            aria-label={name}
            className="bg-muted"
            onClick={() => onSign(text)}
          >
            {shown}
          </button>
        ))}
      </div>
      {onNext && (
        <button
          type="button"
          aria-label="Next row"
          data-cell-key="next"
          className="bg-muted"
          onClick={onNext}
        >
          <ArrowDown aria-hidden />
        </button>
      )}
      <button
        type="button"
        aria-label="Done"
        data-cell-key="done"
        className="bg-primary text-primary-foreground"
        onClick={onDone}
      >
        <Check aria-hidden />
      </button>
    </div>,
    host,
  )
}
