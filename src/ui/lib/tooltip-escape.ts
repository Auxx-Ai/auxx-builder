/**
 * Escapes that did nothing but close a tooltip. Radix prevents the Escape a tooltip closes with, as
 * a dialog's or menu's, though a tooltip opens by itself under a resting pointer: the app's own
 * Escape (clear the selection, end the tool) must still run on that key.
 */
const tooltipEscapes = new WeakSet<Event>()

/** Notes the Escape a tooltip is about to close with, unless something else took it first. */
export function noteTooltipEscape(event: Event): void {
  if (!event.defaultPrevented) tooltipEscapes.add(event)
}

/** Whether `event` is an Escape that a tooltip closed with. */
export const isTooltipEscape = (event: Event): boolean => tooltipEscapes.has(event)
