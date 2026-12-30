/**
 * The View sheet (PT2): what the desktop's status bar and the tab row's docks show, as a readable
 * grid. The bar's own element is drawn here (`status`), so its menus and live parts are the app's.
 */
import type { PointerEventHandler, ReactNode } from 'react'
import { PhoneSheet } from './phone-sheet'
import { setPhoneViewExtraHost } from './phone-shell-store'

export function ViewSheet({
  open,
  onDismiss,
  captureFocus,
  docks,
  status,
}: {
  open: boolean
  onDismiss: () => void
  captureFocus?: PointerEventHandler<HTMLElement>
  /** The ribbon's lent docks and the people in the document. */
  docks?: ReactNode
  status: ReactNode
}) {
  return (
    <PhoneSheet open={open} label="View" onDismiss={onDismiss} captureFocus={captureFocus}>
      <div className="phone-view">
        {/* The app's display controls (`PhoneViewExtra`). */}
        <div ref={setPhoneViewExtraHost} data-phone-view-extra="" className="phone-view-extra" />
        {docks && <div className="phone-view-docks">{docks}</div>}
        <div className="phone-view-status">{status}</div>
      </div>
    </PhoneSheet>
  )
}
