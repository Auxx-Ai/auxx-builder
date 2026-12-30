/**
 * Recent colors: a commit through the popover moves the color to the front, with no duplicates,
 * keeping at most `RECENT_COLOR_LIMIT`. Only `#rrggbb` values are recorded: theme tokens and None
 * are not.
 */
import { isHexColor } from './color'

export const RECENT_COLOR_LIMIT = 8

export function pushRecentColor(recent: readonly string[], color: string | null): string[] {
  if (color === null || !isHexColor(color)) return [...recent]
  return [color, ...recent.filter((entry) => entry !== color)].slice(0, RECENT_COLOR_LIMIT)
}
