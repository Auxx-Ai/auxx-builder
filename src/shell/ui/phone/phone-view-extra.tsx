import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useAppShown } from '../../app-visibility'
import { usePhoneViewExtraHost } from './phone-shell-store'

/**
 * An app's own display controls (visual style, detail level, …) in the phone's View sheet, above
 * the status items (PT2). Rendered from anywhere in the app; it draws only while the sheet is open
 * and the app is shown.
 */
export function PhoneViewExtra({ children }: { children: ReactNode }) {
  const host = usePhoneViewExtraHost()
  const shown = useAppShown()
  return host && shown ? createPortal(children, host) : null
}
