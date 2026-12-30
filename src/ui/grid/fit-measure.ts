import type { CSSProperties } from 'react'
import type { FitEntry } from './layout'
import { COLUMN_HEADER_STYLE, FIGURES_FONT, type GridRowSlot, ROW_SLOT_STYLE } from './row-style'

/**
 * The widths of `entries` drawn as the grid draws them (Fit width): each text in a hidden span
 * with its look, the header's inside the header row and the cells' inside the body (so the table
 * style's variables, its fonts, weights and tabular figures apply), all laid out in one pass.
 */
export function measureEntries(
  entries: readonly FitEntry[],
  header: HTMLElement,
  body: HTMLElement,
): number[] {
  const spans = entries.map((entry) => {
    const span = header.ownerDocument.createElement('span')
    span.textContent = entry.text
    const look = lookOfKind(entry.kind)
    Object.assign(span.style, look.style, {
      position: 'absolute',
      visibility: 'hidden',
      whiteSpace: 'pre',
      left: '0',
      top: '0',
      padding: '0',
    })
    if (look.className) span.className = look.className
    ;(look.header ? header : body).appendChild(span)
    return span
  })
  const widths = spans.map((span) => span.getBoundingClientRect().width)
  for (const span of spans) span.remove()
  return widths
}

/** The look a Fit width entry's kind names (see `fitKind`). */
function lookOfKind(kind: string): { style: CSSProperties; header: boolean; className?: string } {
  if (kind === 'header') return { style: COLUMN_HEADER_STYLE, header: true }
  if (kind === 'sort-mark')
    return { style: COLUMN_HEADER_STYLE, header: true, className: 'text-xs' }
  const [, slot, numeric] = kind.split(':')
  const slotStyle = slot && slot !== 'none' ? ROW_SLOT_STYLE[slot as GridRowSlot] : undefined
  return {
    style: { ...slotStyle, ...(numeric === 'n' ? { fontFamily: FIGURES_FONT } : {}) },
    header: false,
  }
}

/** A cell's Fit width kind: its row's style slot and whether it draws in the figures font. */
export const fitKind = (slot: GridRowSlot | null, numeric: boolean) =>
  `cell:${slot ?? 'none'}:${numeric ? 'n' : 't'}`
