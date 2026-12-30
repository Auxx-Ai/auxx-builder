/**
 * The action bar on a phone: one block at the bottom of the canvas, in the thumb's reach. One line
 * holds the name with its hint (two lines at most), the Options button and the end actions; they
 * wrap to a second line where they do not fit. Options opens everything the desktop's rows hold as
 * a wrapping, scrolling panel above that line. The panel stays mounted while closed, so a field
 * keeps its unfinished text and its command entries.
 */
import { SlidersHorizontal } from 'lucide-react'
import { type ReactNode, type RefObject, useLayoutEffect, useState } from 'react'
import { ownerWindow } from '../../app-windows/owner'
import './action-bar-phone.css'

/** The height the phone's action bar takes above the canvas's bottom edge; 0 without one. */
const HEIGHT_VARIABLE = '--phone-action-bar-height'

/** Whether Options was left open: the next tool's bar opens the same way (this session). */
let optionsLeftOpen = false

/** The bar whose height is published: another app's bar takes over from it. */
let publisher: HTMLElement | null = null

/**
 * Publishes the bar's height on the root element while `on`, for what stands above it: the scene
 * toolbar and the toasts. An app kept mounted while hidden measures 0 for its bar, which only
 * takes back a height of its own.
 */
export function usePublishedBarHeight(bar: RefObject<HTMLElement | null>, on: boolean): void {
  useLayoutEffect(() => {
    const element = bar.current
    if (!on || !element) return
    const owner = ownerWindow(element)
    const root = owner.document.documentElement
    const withdraw = () => {
      if (publisher !== element) return
      publisher = null
      root.style.removeProperty(HEIGHT_VARIABLE)
    }
    const observer = new owner.ResizeObserver(() => {
      const height = element.isConnected ? Math.ceil(element.offsetHeight) : 0
      if (!height) return withdraw()
      publisher = element
      root.style.setProperty(HEIGHT_VARIABLE, `${height}px`)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      withdraw()
    }
  }, [bar, on])
}

export function PhoneActionBarContent({
  lead,
  title,
  hint,
  options,
  actions,
}: {
  /** The way back to the tab the bar acts on, and the open sessions' names. */
  lead?: ReactNode
  title: ReactNode
  /** The prompt, or the error in its place. */
  hint?: ReactNode
  /** The desktop's commands, modes and options; absent: no Options button. */
  options?: ReactNode
  /** The selection's commands or the end actions. */
  actions?: ReactNode
}) {
  const [open, setOpen] = useState(optionsLeftOpen)
  return (
    <>
      {options && (
        <div className="phone-action-options" role="group" aria-label="Options" hidden={!open}>
          {options}
        </div>
      )}
      <div className="phone-action-main">
        {lead}
        <div className="phone-action-text">
          <strong className="editor-action-status-title">{title}</strong>
          {hint && <div className="phone-action-hint">{hint}</div>}
        </div>
        <div className="phone-action-buttons">
          {options && (
            <button
              type="button"
              className="phone-action-options-toggle"
              aria-label="Options"
              aria-expanded={open}
              onClick={() => {
                optionsLeftOpen = !open
                setOpen(!open)
              }}
            >
              <SlidersHorizontal aria-hidden />
            </button>
          )}
          {actions}
        </div>
      </div>
    </>
  )
}
