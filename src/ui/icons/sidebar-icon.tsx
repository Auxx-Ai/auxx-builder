import type { ComponentType } from 'react'
import type { ColourIconId } from '../colour-icons/action-icon'
import { ColourIcon } from '../colour-icons'

/** The pixel size sidebar rows and section headers draw their icons at (CI12). */
export const SIDEBAR_ICON_PX = 16

/**
 * A sidebar row's or section header's icon (CI12): colour icon `id` in full Colour, at 16 px unless
 * the row is denser. Generic controls (chevrons, ⋯, +, search, close) stay Lucide (CI7).
 */
export function SidebarIcon({
  id,
  size = SIDEBAR_ICON_PX,
  className,
}: {
  id: ColourIconId
  size?: number
  className?: string
}) {
  return <ColourIcon id={id} size={size} className={className} />
}

type IconComponent = ComponentType<{ 'aria-hidden'?: boolean | 'true' }>

const components = new Map<ColourIconId, IconComponent>()

/**
 * Colour icon `id` as a component, for the lists that take a header's icon as a component (the
 * sidebars' edit list). One stable component per id.
 */
export function sidebarIconComponent(id: ColourIconId): IconComponent {
  let component = components.get(id)
  if (!component) {
    const Icon: IconComponent = () => <SidebarIcon id={id} />
    Icon.displayName = `SidebarIcon(${id})`
    component = Icon
    components.set(id, component)
  }
  return component
}
