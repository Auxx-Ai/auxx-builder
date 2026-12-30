/**
 * The open views on a phone: one row of tabs over the one tile a phone shows, with every tile's
 * tabs in it, only while more than one is open. A tap shows a view; the shown one has the close
 * button. No dragging, splitting or maximizing here.
 */
import { X } from 'lucide-react'
import { type ReactNode, useLayoutEffect, useRef } from 'react'

export interface PhoneTab {
  id: string
  name: string
  icon?: ReactNode
  marker?: ReactNode
}

export function PhoneTabs({
  tabs,
  shownId,
  onShow,
  onClose,
}: {
  tabs: readonly PhoneTab[]
  shownId: string
  onShow: (id: string) => void
  onClose: (id: string) => void
}) {
  const shown = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    shown.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [shownId, tabs.length])
  return (
    <header className="phone-tabs" role="tablist" aria-label="Open views">
      {tabs.map(({ id, name, icon, marker }) => {
        const selected = id === shownId
        return (
          <div
            key={id}
            ref={selected ? shown : undefined}
            className="phone-tab"
            data-displayed={selected || undefined}
            data-presentation-id={id}
          >
            <button type="button" role="tab" aria-selected={selected} onClick={() => onShow(id)}>
              {icon && (
                <span className="workspace-tab-icon" aria-hidden="true">
                  {icon}
                </span>
              )}
              <span className="phone-tab-name">{name}</span>
              {marker}
            </button>
            {selected && (
              <button
                type="button"
                className="phone-tab-close"
                aria-label={`Close ${name} tab`}
                onClick={() => onClose(id)}
              >
                <X aria-hidden />
              </button>
            )}
          </div>
        )
      })}
    </header>
  )
}
