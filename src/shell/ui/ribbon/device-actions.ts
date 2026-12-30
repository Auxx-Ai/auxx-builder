import type { DeviceLayout } from '../../../ui/lib/device-layout'
import type { LentRibbon } from './contracts'

/** The desktop's ribbon, its lists and the places Search names leave out `touchOnly` commands. */
export function actionsOnDevice(
  actions: LentRibbon['actions'],
  device: DeviceLayout,
): LentRibbon['actions'] {
  if (device !== 'desktop') return actions
  const left = new Set(actions.toolbar.flatMap((item) => (item.touchOnly ? [item.id] : [])))
  if (!left.size) return actions
  const kept = ({ id }: { id: string }) => !left.has(id)
  return { ...actions, toolbar: actions.toolbar.filter(kept), menu: actions.menu.filter(kept) }
}
