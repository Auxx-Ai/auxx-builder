/**
 * A dialog whose code is a chunk of its own (`deferred-component.tsx`), for a caller that keeps the
 * dialog mounted and turns `open` on and off. The code is fetched when the dialog first opens, and
 * the dialog then stays mounted, so closing still plays its animation. A failed load closes it, and
 * opening it again tries again.
 */
import { type ComponentType, useRef } from 'react'
import { deferredComponent } from './deferred-component'

export function deferredDialog<
  Props extends { open: boolean; onOpenChange: (open: boolean) => void },
>(
  load: () => Promise<ComponentType<Props>>,
): ComponentType<Props> & { load: () => Promise<ComponentType<Props>> } {
  let loaded = false
  const Dialog = deferredComponent<Props>(
    async () => {
      const component = await load()
      loaded = true
      return component
    },
    { onFailed: (props) => props.onOpenChange(false) },
  )
  function DeferredDialog(props: Props) {
    const opened = useRef(false)
    // Closed before its code came: unmounted, so the next opening asks for the code again.
    opened.current = props.open || (opened.current && loaded)
    return opened.current ? <Dialog {...props} /> : null
  }
  return Object.assign(DeferredDialog, { load: Dialog.load })
}
