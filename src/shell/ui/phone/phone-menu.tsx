/**
 * Submenus that fit a phone: in place of a flyout beside its row, which runs off the screen, the
 * submenu takes the menu's own place with a Back row on top (`.phone-menu` in `phone.css` places
 * both). The desktop's submenus are the plain ones.
 */
import { ChevronLeft } from 'lucide-react'
import { type ComponentProps, createContext, useContext, useMemo, useState } from 'react'
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
} from '../../../ui/components/dropdown-menu'
import { ownerDocument } from '../../../app-windows/owner'
import { usePhone } from '../../../ui/lib/device-layout'
import { cn } from '../../../ui/lib/utils'
import './phone.css'

const PhoneSubContext = createContext<{ close(): void } | null>(null)

export function MenuSub(props: ComponentProps<typeof DropdownMenuSub>) {
  const phone = usePhone()
  const [open, setOpen] = useState(false)
  const value = useMemo(() => ({ close: () => setOpen(false) }), [])
  if (!phone) return <DropdownMenuSub {...props} />
  return (
    <PhoneSubContext.Provider value={value}>
      <DropdownMenuSub open={open} onOpenChange={setOpen}>
        {props.children}
      </DropdownMenuSub>
    </PhoneSubContext.Provider>
  )
}

export function MenuSubContent({
  backLabel,
  className,
  children,
  ...props
}: ComponentProps<typeof DropdownMenuSubContent> & {
  /** The submenu's name, on its Back row. */
  backLabel?: string
}) {
  const sub = useContext(PhoneSubContext)
  if (!sub)
    return (
      <DropdownMenuSubContent className={className} {...props}>
        {children}
      </DropdownMenuSubContent>
    )
  return (
    <DropdownMenuSubContent className={cn(className, 'phone-menu phone-submenu')} {...props}>
      <DropdownMenuItem
        className="phone-menu-back"
        aria-label={backLabel ? `Back from ${backLabel}` : 'Back'}
        onSelect={(event) => {
          event.preventDefault()
          const content = (event.target as Element).closest('[data-radix-menu-content]')
          const trigger = content?.getAttribute('aria-labelledby')
          sub.close()
          if (trigger)
            ownerDocument(content).getElementById(trigger)?.focus({ preventScroll: true })
        }}
      >
        <ChevronLeft />
        <span className="min-w-0 truncate">{backLabel ?? 'Back'}</span>
      </DropdownMenuItem>
      {children}
    </DropdownMenuSubContent>
  )
}
