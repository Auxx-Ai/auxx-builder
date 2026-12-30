import { type ComponentType, isValidElement, type ReactNode } from 'react'
import { ColourIcon } from './index'

/**
 * An action's or sidebar row's icon id (CI9): the id of a drawn colour icon (`colourIconSpec`).
 * Action definitions and sidebar maps carry this in place of a Lucide component.
 */
export type ColourIconId = string

type IconComponent = ComponentType<{
  className?: string
  strokeWidth?: number
  size?: number
}>

/**
 * Draws an action's icon at an explicit pixel size (CI4, CI6): an icon id draws its colour icon;
 * a component (a generic control's Lucide icon, CI7) draws at that size; an element as is; else
 * nothing. Every surface that shows an action's icon goes through this.
 */
export function actionIcon(icon: unknown, size: number, className?: string): ReactNode {
  if (icon == null || icon === '') return null
  if (typeof icon === 'string') return <ColourIcon id={icon} size={size} className={className} />
  if (isValidElement(icon)) return icon
  if (typeof icon === 'function' || (typeof icon === 'object' && '$$typeof' in icon)) {
    const Icon = icon as IconComponent
    return <Icon className={className} size={size} strokeWidth={1.6} />
  }
  return null
}
